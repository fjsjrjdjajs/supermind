/*
Copyright (C) 2023-2026 SuperMind

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

*/
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'

import { PHONE_LAYOUT_QUERY } from '@/hooks/use-mobile'
import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { LOG_TYPE_ENUM } from '../../constants'
import { usageLogSchema } from '../../data/schema'
import { UsageLogsProvider } from '../usage-logs-provider'
import { UsageLogsTable } from '../usage-logs-table'

const record = usageLogSchema.parse({
  id: 1,
  user_id: 1,
  username: 'tester',
  created_at: 1788840000,
  type: LOG_TYPE_ENUM.CONSUME,
  content: '',
  channel: 3,
  channel_name: 'primary',
  token_name: 'default',
  model_name: 'gpt-5',
  prompt_tokens: 120,
  completion_tokens: 30,
  use_time: 2,
  quota: 5000,
  other: '{}',
})

// Renders the common usage logs and returns the log list requests it made.
async function renderLogs(role: number, entry = record) {
  useAuthStore.getState().auth.setUser({ id: 1, username: 'tester', role })
  const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
    let data: unknown = { quota: 0, rpm: 0, tpm: 0 }
    if (url.startsWith('/api/log?') || url.startsWith('/api/log/self?')) {
      data = { items: [entry], total: 1 }
    } else if (url === '/api/subscription/admin/plans') {
      data = []
    } else if (url === '/api/subscription/self') {
      data = { subscriptions: [] }
    } else if (url === '/api/group/') {
      data = []
    } else if (url === '/api/user/self/groups') {
      data = {}
    }
    return { data: { success: true, data } }
  })
  const root = createRootRoute()
  const auth = createRoute({ getParentRoute: () => root, id: '_authenticated' })
  const logs = createRoute({
    getParentRoute: () => auth,
    path: '/usage-logs/$section',
    component: () => <UsageLogsTable logCategory='common' />,
    validateSearch: (search: Record<string, unknown>) => search,
  })
  const router = createRouter({
    routeTree: root.addChildren([auth.addChildren([logs])]),
    history: createMemoryHistory({ initialEntries: ['/usage-logs/common'] }),
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <UsageLogsProvider>
        <RouterProvider router={router} />
      </UsageLogsProvider>
    </QueryClientProvider>
  )
  await screen.findAllByText('$0.01')
  await waitFor(() => expect(client.isFetching()).toBe(0))
  return get.mock.calls
    .map(([url]) => url)
    .filter(
      (url) => url.startsWith('/api/log?') || url.startsWith('/api/log/self?')
    )
}

function pageSizeOf(url: string): string | null {
  return new URLSearchParams(url.split('?')[1]).get('page_size')
}

// The test setup answers every width query as a desktop; a phone matches the
// logs' 640 px breakpoint. vitest.config restores the spy after each test.
function emulatePhoneWidth() {
  const desktop = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...desktop(query),
    matches: query === PHONE_LAYOUT_QUERY || desktop(query).matches,
  }))
}

afterEach(() => {
  cleanup()
  useAuthStore.setState(useAuthStore.getInitialState(), true)
  useSystemConfigStore.setState(useSystemConfigStore.getInitialState(), true)
  localStorage.clear()
})

test.each([
  {
    reader: 'a client',
    role: ROLE.USER,
    headers: ['Time', 'Model', 'Cost', 'Timing', 'Source', 'Details'],
  },
  {
    reader: 'an admin',
    role: ROLE.ADMIN,
    headers: ['Time', 'Model', 'Cost', 'Timing', 'Channel', 'User', 'Details'],
  },
])(
  'puts the cost, with its tokens, right after the model for $reader, before who sent the request and where it went',
  async ({ role, headers }) => {
    await renderLogs(role)

    expect(
      screen
        .getAllByRole('columnheader')
        .map((header) => header.textContent?.trim())
    ).toEqual(headers)
  }
)

test.each([
  { screen: 'desktop', phone: false, picked: 'none', expected: '50' },
  { screen: 'desktop', phone: false, picked: '100', expected: '100' },
  { screen: 'phone', phone: true, picked: 'none', expected: '20' },
])(
  'asks for $expected rows on a $screen when the page size picked before is $picked',
  async ({ phone, picked, expected }) => {
    if (phone) emulatePhoneWidth()
    if (picked !== 'none') localStorage.setItem('page-size', picked)

    const requests = await renderLogs(ROLE.USER)

    expect(requests.length).toBeGreaterThan(0)
    expect(requests.map(pageSizeOf)).toEqual(requests.map(() => expected))
  }
)

test('keeps unassigned requests free of placeholder models and channel IDs', async () => {
  await renderLogs(ROLE.ADMIN, {
    ...record,
    type: LOG_TYPE_ENUM.ERROR,
    channel: 0,
    channel_name: '',
    model_name: '',
  })
  const cells = within(screen.getAllByRole('row')[1]).getAllByRole('cell')
  expect(cells[1].querySelector('[data-slot=status-badge]')).toBeNull()
  expect(cells[4]).not.toHaveTextContent('#0')
  expect(cells[4].querySelector('[tabindex="0"]')).toBeNull()
})

test('shows a readable source and copies its exact filter value only when visible', async () => {
  const user = userEvent.setup()
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
  await renderLogs(ROLE.ADMIN, {
    ...record,
    token_name: 'playground-default',
    token_id: 0,
    other: JSON.stringify({
      admin_info: { channel_affinity: { rule_name: 'test-rule' } },
    }),
  })
  expect(screen.queryByText('playground-default')).toBeNull()
  expect(screen.getByTitle('Click to view full details')).toBeEnabled()
  expect(screen.getByRole('button', { name: 'Channel Affinity' })).toBeVisible()
  const source = screen.getByRole('button', {
    name: /Built-in chat.*playground-default.*Exact API key name/,
  })
  source.focus()
  await user.keyboard('{Enter}')
  expect(copy).toHaveBeenCalledWith('playground-default')
  await user.click(screen.getByRole('button', { name: 'Hide' }))
  expect(screen.queryByText('Built-in chat')).toBeNull()
  expect(
    screen.queryByRole('button', {
      name: /playground-default|Exact API key name/,
    })
  ).toBeNull()
  expect(screen.queryByTitle(/playground-default/)).toBeNull()
  await waitFor(() =>
    expect(screen.queryByText(/playground-default/)).toBeNull()
  )
  expect(screen.queryByTitle('Click to view full details')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Channel Affinity' })).toBeNull()
  const row = within(screen.getAllByRole('row')[1])
  expect(row.queryByText('tester')).toBeNull()
  expect(row.queryByText('primary')).toBeNull()
  expect(row.queryByText('#3')).toBeNull()
  expect(row.queryByText('$0.01')).toBeNull()
  for (const masked of row.getAllByText('••••')) {
    await user.click(masked)
  }
  expect(copy).toHaveBeenCalledTimes(1)
  expect(screen.queryByRole('dialog')).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Show' }))
  expect(row.getByText('$0.01')).toBeVisible()
  await user.click(screen.getByTitle('Click to view full details'))
  expect(await screen.findByRole('dialog')).toHaveTextContent('Built-in chat')
})

test.each([
  { other: { cache_tokens: 147 }, summary: 'Cache Read 147' },
  {
    other: { cache_creation_tokens_5m: 202, cache_creation_tokens_1h: 309 },
    summary: 'Cache Write 511',
  },
  {
    other: { cache_tokens: 147, cache_creation_tokens: 511 },
    summary: 'Cache ↓ 147 ↑ 511',
  },
])(
  'labels the cache usage under the cost as $summary',
  async ({ other, summary }) => {
    await renderLogs(ROLE.ADMIN, { ...record, other: JSON.stringify(other) })
    const cost = screen.getByText('$0.01').closest('td')
    expect(cost).toHaveTextContent(summary)
  }
)

test('keeps the merged details: tokens under the cost and the API key under the admin user', async () => {
  await renderLogs(ROLE.ADMIN)

  const row = screen.getAllByRole('row')[1]
  const cells = within(row).getAllByRole('cell')
  const headers = screen
    .getAllByRole('columnheader')
    .map((header) => header.textContent?.trim())
  const cost = cells[headers.indexOf('Cost')]
  const user = cells[headers.indexOf('User')]

  expect(within(cost).getByText('$0.01')).toBeVisible()
  expect(within(cost).getByText('120')).toBeVisible()
  expect(within(cost).getByText('/ 30')).toBeVisible()
  expect(within(user).getByText('tester')).toBeVisible()
  expect(within(user).getByText('default')).toBeVisible()
})
