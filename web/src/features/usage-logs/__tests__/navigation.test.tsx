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
  createRootRouteWithContext,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { parseConsoleSearch } from '@/lib/search-params'
import { STATUS_QUERY_KEY } from '@/lib/status-query'
import { Route as LogsRoute } from '@/routes/_authenticated/usage-logs/$section'
import { useAuthStore } from '@/stores/auth-store'

import { UsageLogs } from '../index'

let client: QueryClient

async function renderLogs(
  path: string,
  modules: Record<string, boolean>,
  role: number = ROLE.USER
) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(STATUS_QUERY_KEY, {
    SidebarModulesAdmin: { console: modules },
  })
  useAuthStore.getState().auth.setUser({ id: 2, username: 'test', role })
  const requests: string[] = []
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (
      url === '/api/group/' ||
      url.startsWith('/api/subscription/admin/plans')
    ) {
      return { data: { success: true, data: [] } }
    }
    if (url.startsWith('/api/mj') || url.startsWith('/api/task')) {
      requests.push(url)
    }
    return { data: { success: true, data: { items: [], total: 0 } } }
  })
  const root = createRootRouteWithContext<{ queryClient: QueryClient }>()()
  const auth = createRoute({ getParentRoute: () => root, id: '_authenticated' })
  const logs = createRoute({
    getParentRoute: () => auth,
    path: '/usage-logs/$section',
    component: UsageLogs,
    beforeLoad: LogsRoute.options.beforeLoad as (input: {
      context: { queryClient: QueryClient }
      params: { section: string }
      search: { type?: string[] }
    }) => Promise<void>,
    validateSearch: LogsRoute.options.validateSearch,
  })
  const dashboard = createRoute({
    getParentRoute: () => auth,
    path: '/dashboard',
    component: () => <div>Dashboard</div>,
  })
  const router = createRouter({
    parseSearch: parseConsoleSearch,
    routeTree: root.addChildren([auth.addChildren([logs, dashboard])]),
    context: { queryClient: client },
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  await router.load()
  return { router, requests }
}

afterEach(() => {
  cleanup()
  client.clear()
  vi.restoreAllMocks()
  useAuthStore.getState().auth.setUser(null)
})

test('keeps large numeric task identifiers exactly as pasted', async () => {
  const { requests } = await renderLogs(
    '/usage-logs/task?filter=9007199254740993',
    {}
  )
  expect(await screen.findByRole('textbox', { name: 'Task ID' })).toHaveValue(
    '9007199254740993'
  )
  await waitFor(() => expect(requests[0]).toContain('task_id=9007199254740993'))
})

test.each(['[9007199254740993]', '{"id": 9007199254740993}'])(
  'an upstream ID that looks like JSON stays verbatim in a pasted link (%s)',
  async (id) => {
    await renderLogs(
      `/usage-logs/common?upstreamRequestId=${encodeURIComponent(id)}`,
      {},
      ROLE.ADMIN
    )
    await userEvent.click(await screen.findByRole('button', { name: /Expand/ }))
    expect(screen.getByPlaceholderText('Upstream Request ID')).toHaveValue(id)
    await waitFor(() => {
      const request = vi
        .mocked(api.get)
        .mock.calls.find(([url]) => url.startsWith('/api/log?'))
      const url = new URL(request?.[0] ?? '', 'http://localhost')
      expect(url.searchParams.get('upstream_request_id')).toBe(id)
    })
  }
)

test('links to channels and users keep multiple group selections', () => {
  const group = ['default', '012', 'true']
  const query = new URLSearchParams({ group: JSON.stringify(group) })
  expect(parseConsoleSearch(query.toString()).group).toEqual(group)
})

test.each([
  ['12', '12'],
  ['%2212%22', '12'],
  ['0', null],
  ['%220%22', null],
])(
  'a channel link (%s) scopes both the list and statistics, with legacy zero meaning all channels',
  async (channel, expected) => {
    await renderLogs(
      `/usage-logs/common?channel=${channel}&model=qa-lake`,
      {},
      ROLE.ADMIN
    )
    await userEvent.click(await screen.findByRole('button', { name: /Expand/ }))
    expect(screen.getByPlaceholderText('Channel ID')).toHaveValue(
      expected ?? ''
    )
    await waitFor(() => {
      const calls = vi
        .mocked(api.get)
        .mock.calls.map(([url]) => new URL(url, 'http://localhost'))
        .filter(({ pathname }) => pathname.startsWith('/api/log'))
      expect(new Set(calls.map(({ pathname }) => pathname))).toEqual(
        new Set(['/api/log', '/api/log/stat'])
      )
      for (const { searchParams } of calls) {
        expect(searchParams.get('channel')).toBe(expected)
        expect(searchParams.get('model_name')).toBe('qa-lake')
      }
    })
  }
)

test.each(['task', 'drawing'])(
  'a %s link keeps the literal channel_id 0',
  async (section) => {
    const { requests } = await renderLogs(
      `/usage-logs/${section}?channel=0`,
      { task: true, midjourney: true },
      ROLE.ADMIN
    )
    await waitFor(() => expect(requests[0]).toContain('channel_id=0'))
  }
)

test.each(['task', 'drawing'])(
  'an invalid %s channel waits for correction and reset restores all channels',
  async (section) => {
    const { requests } = await renderLogs(
      `/usage-logs/${section}?channel=wrong`,
      { task: true, midjourney: true },
      ROLE.ADMIN
    )
    const field = await screen.findByRole('textbox', { name: 'Channel ID' })
    const search = screen.getByRole('button', { name: 'Search' })
    await waitFor(() => expect(field).toBeInvalid())
    expect(field).toHaveAccessibleDescription(
      'Enter a whole number, 0 or greater.'
    )
    expect(field.closest('[data-slot="log-filter-row"]')).toHaveClass(
      'has-aria-invalid:items-start'
    )
    expect(requests).toEqual([])
    expect(search).toBeDisabled()
    const user = userEvent.setup()
    await user.clear(field)
    await user.type(field, '9007199254740993{Enter}')
    await waitFor(() =>
      expect(requests.at(-1)).toContain('channel_id=9007199254740993')
    )
    const count = requests.length
    await user.type(field, 'x{Enter}')
    expect(search).toBeDisabled()
    expect(requests).toHaveLength(count)
    await user.click(screen.getByRole('button', { name: 'Reset' }))
    await waitFor(() => expect(field).toHaveValue(''))
    await waitFor(() => expect(requests.at(-1)).not.toContain('channel_id='))
  }
)

test.each([
  '1.5',
  '12x',
  '[]',
  '0.0',
  '1e2',
  '%20',
  '1&channel=2',
  '0&channel=9',
])(
  'an invalid channel link (%s) cannot silently show all records',
  async (channel) => {
    await renderLogs(`/usage-logs/common?channel=${channel}`, {}, ROLE.ADMIN)
    expect(await screen.findByText('Invalid channel ID')).toBeVisible()
    expect(screen.getByText('Enter a positive integer')).toBeVisible()
    await userEvent.click(await screen.findByRole('button', { name: /Expand/ }))
    expect(screen.getByPlaceholderText('Channel ID')).toBeInvalid()
    expect(
      vi.mocked(api.get).mock.calls.some(([url]) => url.startsWith('/api/log'))
    ).toBe(false)
  }
)

test.each([
  {
    task: false,
    midjourney: true,
    from: 'task',
    to: 'drawing',
    heading: 'Drawing Logs',
    apiPath: '/api/mj/self',
  },
  {
    task: true,
    midjourney: false,
    from: 'drawing',
    to: 'task',
    heading: 'Task Logs',
    apiPath: '/api/task/self',
  },
])(
  'a link to a hidden $from log opens only $to and drops unrelated filters',
  async ({ task, midjourney, from, to, heading, apiPath }) => {
    const { router, requests } = await renderLogs(
      `/usage-logs/${from}?page=3&filter=stale&channel=6&type=2`,
      { task, midjourney }
    )
    expect(await screen.findByText('No Logs Found')).toBeVisible()
    expect(router.state.location.href).toBe(`/usage-logs/${to}`)
    expect(
      screen.getByRole('heading', { name: heading, level: 1 })
    ).toBeVisible()
    expect(screen.queryByRole('tablist')).toBeNull()
    const filter = screen.getByRole('textbox', { name: 'Task ID' })
    expect(filter).toHaveAttribute('placeholder', 'Task ID')
    expect(filter).toHaveAttribute(
      'title',
      to === 'drawing' ? 'Filter by MjProxy task ID' : 'Filter by task ID'
    )
    expect(requests.map((url) => url.split('?')[0])).toEqual([apiPath])
    expect(requests[0]).not.toContain('stale')
  }
)

test.each([
  { enabled: true, task: false, midjourney: false },
  { enabled: false, task: true, midjourney: true },
])('a hidden pair does not load a task list (%j)', async (modules) => {
  const { requests } = await renderLogs('/usage-logs/task', modules)
  expect(await screen.findByText('Dashboard')).toBeVisible()
  expect(requests).toEqual([])
})

test('an updated sidebar configuration replaces the active log without forwarding its task ID', async () => {
  const { router, requests } = await renderLogs(
    '/usage-logs/task?filter=task-only',
    {}
  )
  expect(
    await screen.findByText(/Only asynchronous generation tasks/)
  ).toBeVisible()
  act(() => {
    client.setQueryData(STATUS_QUERY_KEY, {
      SidebarModulesAdmin: { console: { task: false } },
    })
  })
  expect(await screen.findByText(/Midjourney.*MjProxy/)).toBeVisible()
  expect(router.state.location.href).toBe('/usage-logs/drawing')
  expect(requests.map((url) => url.split('?')[0])).toEqual([
    '/api/task/self',
    '/api/mj/self',
  ])
  expect(requests[1]).not.toContain('task-only')
})

test('both tabs keep their own empty explanation and respect the admin scope when switching', async () => {
  const { requests } = await renderLogs('/usage-logs/drawing', {}, ROLE.ADMIN)
  expect(await screen.findByText(/Midjourney.*MjProxy/)).toBeVisible()
  expect(screen.getByRole('textbox', { name: 'Channel ID' })).toBeVisible()
  expect(
    screen.getByRole('tab', { name: 'Drawing Logs', selected: true })
  ).toBeVisible()
  await userEvent.click(screen.getByRole('tab', { name: 'Only Mine' }))
  await waitFor(() =>
    expect(requests.some((url) => url.startsWith('/api/mj/self?'))).toBe(true)
  )
  await userEvent.click(screen.getByRole('tab', { name: 'Task Logs' }))
  expect(
    await screen.findByText(/Only asynchronous generation tasks/)
  ).toBeVisible()
  expect(
    screen.getByRole('tab', { name: 'Only Mine', selected: true })
  ).toBeVisible()
  expect(requests.map((url) => url.split('?')[0])).toEqual([
    '/api/mj',
    '/api/mj/self',
    '/api/task/self',
  ])
})
