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
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { toast } from 'sonner'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { PHONE_LAYOUT_QUERY } from '@/hooks/use-mobile'
import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'

import { channelsQueryKeys } from '../../lib'
import type { Channel } from '../../types'
import { ChannelsPrimaryButtons } from '../channels-primary-buttons'
import { ChannelsProvider } from '../channels-provider'
import { ChannelsTable } from '../channels-table'

const i18n = createInstance()
await i18n.init({
  lng: 'en',
  resources: { en: { translation: {} } },
  initAsync: false,
})
const clients: QueryClient[] = []
const originalAuth = useAuthStore.getState().auth

function channel(name: string): Channel {
  return {
    id: 3,
    type: 1,
    key: '',
    status: 1,
    name,
    created_time: 0,
    test_time: 0,
    response_time: 0,
    other: '',
    balance: 0,
    balance_updated_time: 0,
    models: 'gpt-4o',
    group: 'vip',
    used_quota: 0,
    other_info: '',
    remark: '',
    max_input_tokens: 0,
    channel_info: {
      is_multi_key: false,
      multi_key_size: 0,
      multi_key_polling_index: 0,
      multi_key_mode: 'random',
    },
    settings: '{}',
  }
}

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  localStorage.clear()
})

afterEach(() => {
  cleanup()
  useAuthStore.setState({ auth: originalAuth })
  localStorage.clear()
  for (const client of clients.splice(0)) client.clear()
  vi.restoreAllMocks()
})

async function renderChannelsPage(searchGate: () => Promise<void>) {
  const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/channel/search') {
      await searchGate()
      return {
        data: {
          success: true,
          data: { items: [channel('prod')], total: 1, type_counts: {} },
        },
      }
    }
    return { data: { success: true, data: ['vip'] } }
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  clients.push(client)
  const root = createRootRoute()
  const auth = createRoute({ getParentRoute: () => root, id: '_authenticated' })
  const channelsRoute = createRoute({
    getParentRoute: () => auth,
    path: 'channels/',
    component: () => (
      <ChannelsProvider>
        <ChannelsPrimaryButtons />
        <ChannelsTable />
      </ChannelsProvider>
    ),
  })
  const initialEntry =
    '/channels/?filter=prod&group=%5B%22vip%22%5D&status=%5B%22enabled%22%5D&model=gpt-4o'
  const router = createRouter({
    routeTree: root.addChildren([auth.addChildren([channelsRoute])]),
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
  })
  await router.load()
  render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nextProvider>
  )
  expect((await screen.findAllByText('prod')).length).toBeGreaterThan(0)
  return { get, client }
}

it('omits empty test dates while keeping the channel status and response', async () => {
  await renderChannelsPage(async () => {})
  await userEvent.click(screen.getByRole('button', { name: 'Table view' }))
  expect(screen.getByRole('columnheader', { name: /^Response/ })).toBeVisible()
  expect(
    screen.queryByRole('columnheader', { name: /^Last Tested/ })
  ).toBeNull()
})

it('can filter by default when only vip is configured and hides the group names on demand', async () => {
  const user = userEvent.setup()
  const { get } = await renderChannelsPage(() => Promise.resolve())
  await user.click(screen.getByRole('button', { name: 'Hide' }))
  await user.click(screen.getByRole('button', { name: /^Group/ }))
  expect(
    screen.queryByRole('option', { name: /Main group|default|vip/i })
  ).not.toBeInTheDocument()
  await user.keyboard('{Escape}')
  await user.click(screen.getByRole('button', { name: 'Show' }))
  await user.click(screen.getByRole('button', { name: /^Group/ }))
  await user.type(screen.getByPlaceholderText('Group'), 'default')
  await user.click(await screen.findByRole('option', { name: 'Main group' }))
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith(
      '/api/channel/search',
      expect.objectContaining({
        params: expect.objectContaining({ group: 'default' }),
      })
    )
  )
})

it('refetches the channel list with the current filters and marks Refresh busy while it runs', async () => {
  let gate = Promise.resolve()
  const { get } = await renderChannelsPage(() => gate)
  const searchCalls = () =>
    get.mock.calls.filter(([url]) => url === '/api/channel/search')
  const refresh = screen.getByRole('button', { name: 'Refresh' })
  expect(searchCalls()).toHaveLength(1)
  expect(refresh).toHaveAttribute('aria-busy', 'false')

  let release!: () => void
  gate = new Promise((resolve) => {
    release = resolve
  })
  refresh.focus()
  await userEvent.setup().keyboard('{Enter}')

  await waitFor(() => expect(searchCalls()).toHaveLength(2))
  expect(searchCalls()[1][1]?.params).toEqual(searchCalls()[0][1]?.params)
  expect(refresh).toHaveAttribute('aria-busy', 'true')
  release()
  await waitFor(() => expect(refresh).toHaveAttribute('aria-busy', 'false'))
})

it('keeps the selected channel actionable in both mobile views', async () => {
  useAuthStore
    .getState()
    .auth.setUser({ id: 2, username: 'operator', role: 10 })
  const original = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...original(query),
    matches: query === PHONE_LAYOUT_QUERY,
  }))
  const user = userEvent.setup()
  await renderChannelsPage(async () => {})
  await user.click(screen.getByRole('button', { name: 'More actions' }))
  await user.click(
    await screen.findByRole('menuitemcheckbox', { name: 'Batch Operations' })
  )
  await user.keyboard('{Escape}')
  await user.click(screen.getByRole('checkbox', { name: 'Select row' }))
  const setTag = { name: 'Set tag for selected channels' }
  expect(screen.getByRole('button', setTag)).toBeEnabled()
  const remove = screen.getByRole('button', {
    name: 'Delete selected channels',
  })
  expect(remove).toHaveAttribute('aria-disabled', 'true')
  await user.click(remove)
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Table view' }))
  const table = await screen.findByRole('table')
  const rowCheckbox = within(table).getByRole('checkbox', {
    name: 'Select row',
  })
  const selectAll = within(table).getByRole('checkbox', { name: 'Select all' })
  expect(selectAll.closest('th')).toHaveAttribute('data-record-field', 'select')
  expect(rowCheckbox).toBeChecked()
  await user.click(selectAll)
  expect(rowCheckbox).not.toBeChecked()
  await user.click(selectAll)
  expect(rowCheckbox).toBeChecked()
  await user.click(screen.getByRole('button', setTag))
  const dialog = await screen.findByRole('dialog')
  expect(dialog).toHaveTextContent('prod')
  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  expect(screen.getByRole('checkbox', { name: 'Select row' })).toBeChecked()
})

it.each([
  [
    'Set tag for selected channels',
    'Set Tag',
    '/api/channel/batch/tag',
    { tag: 'Blue' },
  ],
  ['Delete selected channels', 'Delete', '/api/channel/batch', {}],
] as const)(
  '%s keeps the original targets when the channel list changes',
  async (action, confirm, url, fields) => {
    useAuthStore
      .getState()
      .auth.setUser({ id: 1, username: 'admin', role: 100 })
    localStorage.setItem('channels:view-mode', 'table')
    const user = userEvent.setup()
    const { get, client } = await renderChannelsPage(async () => {})
    const success = vi.spyOn(toast, 'success')
    const post = vi
      .spyOn(api, 'post')
      .mockResolvedValue({ data: { success: true, data: 0 } })
    await user.click(screen.getByRole('switch', { name: 'Batch Operations' }))
    await user.click(screen.getByRole('checkbox', { name: 'Select row' }))
    await user.click(screen.getByRole('button', { name: action }))
    const dialog = await screen.findByRole('dialog')
    if ('tag' in fields) {
      await user.type(screen.getByLabelText('Tag'), fields.tag)
    }
    get.mockResolvedValueOnce({
      data: {
        success: true,
        data: {
          items: [{ ...channel('replacement'), id: 9 }],
          total: 1,
          type_counts: {},
        },
      },
    })
    await act(() =>
      client.refetchQueries({ queryKey: channelsQueryKeys.lists() })
    )
    await screen.findByText('replacement')
    await user.click(within(dialog).getByRole('button', { name: confirm }))
    expect(post.mock.calls[0]?.slice(0, 2)).toEqual([
      url,
      { ids: [3], ...fields },
    ])
    await waitFor(() => expect(dialog).not.toBeInTheDocument())
    if (confirm === 'Delete') {
      expect(success).toHaveBeenCalledWith('0 channel(s) deleted')
    }
  }
)

it.each([
  ['Disable selected channels', '', '/api/channel/status/batch', { status: 2 }],
  ['Enable selected channels', '', '/api/channel/status/batch', { status: 1 }],
  [
    'Set tag for selected channels',
    'Set Tag',
    '/api/channel/batch/tag',
    { tag: 'Blue' },
  ],
  ['Delete selected channels', 'Delete', '/api/channel/batch', {}],
] as const)(
  '%s refreshes once after retry without duplicate submissions',
  async (action, confirm, url, fields) => {
    useAuthStore
      .getState()
      .auth.setUser({ id: 1, username: 'admin', role: 100 })
    localStorage.setItem('channels:view-mode', 'table')
    const user = userEvent.setup()
    const { get } = await renderChannelsPage(async () => {})
    const searches = () =>
      get.mock.calls.filter(([path]) => path === '/api/channel/search')
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const post = vi
      .spyOn(api, 'post')
      .mockImplementation(async () => ({
        data: { success: true, data: 1 },
      }))
      .mockImplementationOnce(async () => {
        await gate
        return { data: { success: false, message: 'Unavailable' } }
      })
    await user.click(screen.getByRole('switch', { name: 'Batch Operations' }))
    await user.click(screen.getByRole('checkbox', { name: 'Select row' }))
    let button = screen.getByRole('button', { name: action })
    if (confirm) {
      await user.click(button)
      if ('tag' in fields) {
        await user.type(screen.getByLabelText('Tag'), fields.tag)
      }
      button = await screen.findByRole('button', { name: confirm })
    }
    await user.dblClick(button)
    expect(post).toHaveBeenCalledTimes(1)
    expect(post.mock.calls[0].slice(0, 2)).toEqual([
      url,
      { ids: [3], ...fields },
    ])
    expect(button).toBeDisabled()
    release()
    await waitFor(() => expect(button).toBeEnabled())
    expect(searches()).toHaveLength(1)
    await user.click(button)
    await waitFor(() => expect(searches()).toHaveLength(2))
    expect(post).toHaveBeenCalledTimes(2)
    expect(post.mock.calls[1]).toEqual(post.mock.calls[0])
    expect(
      screen.queryByRole('button', { name: action })
    ).not.toBeInTheDocument()
  }
)
