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
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { TooltipProvider } from '@/components/ui/tooltip'
import { PHONE_LAYOUT_QUERY } from '@/hooks/use-mobile'
import { api } from '@/lib/api'
import { Route as UsersRoute } from '@/routes/_authenticated/users/index'
import { useAuthStore } from '@/stores/auth-store'

import { Users } from '../..'

const clients: QueryClient[] = []
const premiumSearchUrl =
  '/api/user/search?keyword=&group=premium&p=1&page_size=20'

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  localStorage.clear()
  useAuthStore.getState().auth.setUser({ id: 1, username: 'admin', role: 100 })
})

afterEach(() => {
  for (const client of clients.splice(0)) client.clear()
  localStorage.clear()
  useAuthStore.getState().auth.reset()
})

async function renderUsers(
  initialEntry = '/users/',
  groups = ['default', 'premium'],
  total = 1,
  names = { username: 'premium-user', display_name: '' }
) {
  const account = {
    id: 2,
    ...names,
    role: 1,
    status: 1,
    quota: 0,
    used_quota: 0,
    request_count: 0,
    group: 'premium',
    created_at: 1704067200,
    last_login_at: 1735689600,
    active_subscriptions: [
      { id: 10, plan_id: 3, title: 'Team monthly' },
      { id: 11, plan_id: 4, title: '' },
    ],
  }
  const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/group/') {
      return { data: { success: true, data: groups } }
    }
    if (url === '/api/user/2') {
      return { data: { success: true, data: account } }
    }
    if (url === '/api/authz/catalog') {
      return { data: { success: true, data: { resources: [], roles: [] } } }
    }
    if (url.startsWith('/api/subscription/admin/')) {
      return { data: { success: true, data: [] } }
    }
    return { data: { success: true, data: { items: [account], total } } }
  })
  const root = createRootRoute()
  const auth = createRoute({ getParentRoute: () => root, id: '_authenticated' })
  const users = createRoute({
    getParentRoute: () => auth,
    path: 'users/',
    validateSearch: UsersRoute.options.validateSearch,
    component: () => (
      <TooltipProvider>
        <Users />
      </TooltipProvider>
    ),
  })
  const router = createRouter({
    routeTree: root.addChildren([auth.addChildren([users])]),
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  clients.push(client)
  await router.load()
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  await screen.findByText(names.username)
  return { get, router, account }
}

// The filter chip opens a dialog.
function getGroupFilterTrigger() {
  const trigger = screen
    .getAllByRole('button', { name: /^User Group/ })
    .find((button) => button.getAttribute('aria-haspopup') === 'dialog')
  expect(trigger).toBeDefined()
  return trigger as HTMLElement
}

it('keeps selection on the same account when a different user moves to the first row', async () => {
  const user = userEvent.setup()
  const { get, account } = await renderUsers()
  const selected = () =>
    within(screen.getByRole('row', { name: /premium-user/ })).getByRole(
      'checkbox'
    )
  await user.click(selected())
  expect(selected()).toBeChecked()
  const items = [{ ...account, id: 1, username: 'other-user' }, account]
  get.mockResolvedValueOnce({
    data: { success: true, data: { items, total: 2 } },
  })
  await user.click(screen.getByRole('button', { name: 'ID' }))
  await user.click(await screen.findByRole('menuitem', { name: 'Asc' }))
  const other = await screen.findByRole('row', { name: /other-user/ })
  expect(within(other).getByRole('checkbox')).not.toBeChecked()
  expect(selected()).toBeChecked()
})

it('searches only the selected user group and lists all users again after the filter is cleared', async () => {
  const user = userEvent.setup()
  const { get, router } = await renderUsers()
  expect(get).toHaveBeenCalledWith('/api/user/', {
    params: { p: 1, page_size: 20 },
  })

  await user.click(getGroupFilterTrigger())
  await user.click(await screen.findByRole('option', { name: /^premium/ }))

  await waitFor(() => expect(get).toHaveBeenLastCalledWith(premiumSearchUrl))
  expect(router.state.location.search).toMatchObject({ group: ['premium'] })
  expect(getGroupFilterTrigger()).toHaveTextContent('premium')

  await user.click(screen.getByRole('option', { name: 'Clear filters' }))

  await waitFor(() =>
    expect(get).toHaveBeenLastCalledWith('/api/user/', {
      params: { p: 1, page_size: 20 },
    })
  )
  expect(router.state.location.search).not.toHaveProperty('group')
})

it('filters by default even if only custom groups are configured', async () => {
  const user = userEvent.setup()
  const { get } = await renderUsers('/users/', [
    'premium',
    'auto',
    'Main group',
  ])
  await user.click(getGroupFilterTrigger())
  expect(
    await screen.findByRole('option', { name: 'Main group (custom)' })
  ).toBeVisible()
  expect(screen.queryByRole('option', { name: 'auto' })).not.toBeInTheDocument()
  await user.type(screen.getByPlaceholderText('User Group'), 'default')
  await user.click(await screen.findByRole('option', { name: 'Main group' }))
  await waitFor(() =>
    expect(get).toHaveBeenLastCalledWith(
      '/api/user/search?keyword=&group=default&p=1&page_size=20'
    )
  )
})

it('can return a user to default without offering Auto as an account group', async () => {
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const user = userEvent.setup()
  await renderUsers('/users/', ['premium', 'auto'])
  await user.click(screen.getByRole('button', { name: 'Edit' }))
  await user.click(await screen.findByRole('combobox', { name: 'Group' }))
  expect(await screen.findByRole('option', { name: 'premium' })).toBeVisible()
  expect(screen.queryByRole('option', { name: 'auto' })).not.toBeInTheDocument()
  await user.click(screen.getByRole('option', { name: 'Main group' }))
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(put).toHaveBeenCalledOnce())
  expect(put.mock.calls[0][1]).toMatchObject({
    group: 'default',
    original_profile: { group: 'premium' },
  })
})

it('retains a retired group during a profile edit without making it assignable', async () => {
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const user = userEvent.setup()
  await renderUsers('/users/', ['default', 'default'])
  await user.click(screen.getByRole('button', { name: 'Edit' }))
  const field = await screen.findByDisplayValue('premium (Unavailable)')
  await user.click(field)
  expect(
    await screen.findByRole('option', { name: 'premium (Unavailable)' })
  ).toHaveAttribute('aria-disabled', 'true')
  expect(screen.getByRole('option', { name: 'Main group' })).toBeVisible()
  await user.keyboard('{Escape}')
  await user.type(
    screen.getByPlaceholderText('Admin notes (only visible to admins)'),
    'Updated'
  )
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(put).toHaveBeenCalledOnce())
  expect(put.mock.calls[0][1]).toMatchObject({
    group: 'premium',
    remark: 'Updated',
  })
})

it('restores the search field and the user query on Back and Forward', async () => {
  const { get, router } = await renderUsers()
  const input = screen.getByPlaceholderText(
    'Search by username, name, or email'
  )
  const filtered = '/api/user/search?keyword=premium&group=&p=1&page_size=20'
  fireEvent.compositionStart(input)
  fireEvent.change(input, { target: { value: 'premium' } })
  expect(get).not.toHaveBeenCalledWith(filtered)
  fireEvent.compositionEnd(input)
  await waitFor(() => expect(get).toHaveBeenLastCalledWith(filtered))
  await waitFor(() =>
    expect(router.state.location.search).toMatchObject({ filter: 'premium' })
  )
  get.mockClear()
  router.history.back()
  await waitFor(() => expect(input).toHaveValue(''))
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith('/api/user/', {
      params: { p: 1, page_size: 20 },
    })
  )
  router.history.forward()
  await waitFor(() => expect(input).toHaveValue('premium'))
  await waitFor(() => expect(get).toHaveBeenLastCalledWith(filtered))
})

it('restores the user group filter from the page URL on load', async () => {
  const { get } = await renderUsers('/users/?group=%5B%22premium%22%5D')

  expect(get).toHaveBeenCalledWith(premiumSearchUrl)
  expect(get).not.toHaveBeenCalledWith('/api/user/', expect.anything())
  expect(getGroupFilterTrigger()).toHaveTextContent('premium')
})

it('combines an active subscription filter with the existing group filter on the server', async () => {
  const { get } = await renderUsers('/users/?group=%5B%22premium%22%5D')
  await userEvent.click(
    screen.getByRole('button', { name: 'Active subscriptions' })
  )
  await userEvent.click(
    await screen.findByRole('option', { name: 'With active subscriptions' })
  )
  await waitFor(() =>
    expect(get).toHaveBeenLastCalledWith(
      '/api/user/search?keyword=&group=premium&active_subscription=true&p=1&page_size=20'
    )
  )
})

it.each(['desktop', 'mobile'])(
  'shows active plans and opens management for the selected user on %s',
  async (layout) => {
    const matchMedia = window.matchMedia.bind(window)
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      ...matchMedia(query),
      matches: layout === 'mobile' && query === PHONE_LAYOUT_QUERY,
    }))
    const { get } = await renderUsers()
    expect(screen.getByText('Team monthly')).toBeVisible()
    expect(screen.getByText('#4')).toBeVisible()
    const subscriptions = '/api/subscription/admin/users/2/subscriptions'
    const subscriptionReads = () =>
      get.mock.calls.filter(([url]) => url === subscriptions)
    expect(subscriptionReads()).toHaveLength(0)
    await userEvent.click(
      screen.getByRole('button', { name: 'Manage Subscriptions' })
    )
    expect(
      await screen.findByRole('dialog', {
        name: 'User Subscription Management',
      })
    ).toBeVisible()
    expect(subscriptionReads()).toHaveLength(1)
  }
)

it('restores page and sorting together from the URL and reports changes to screen readers', async () => {
  const { get, router } = await renderUsers(
    '/users/?page=2&sort_by=username&sort_order=asc',
    undefined,
    60
  )
  const request = get.mock.calls.find(([url]) => url === '/api/user/')
  expect(request?.[1]).toEqual({
    params: { p: 2, page_size: 20, sort_by: 'username', sort_order: 'asc' },
  })
  const header = screen.getByRole('columnheader', { name: 'Username' })
  expect(header).toHaveAttribute('aria-sort', 'ascending')
  await userEvent.click(within(header).getByRole('button'))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Desc' }))
  await waitFor(() => expect(header).toHaveAttribute('aria-sort', 'descending'))
  expect(router.state.location.search).toMatchObject({
    sort_by: 'username',
    sort_order: 'desc',
  })
  expect(router.state.location.search).not.toHaveProperty('page', 2)
})

it('keeps group and time reachable beside row actions in a narrow desktop pane', async () => {
  const user = userEvent.setup()
  let resize = () => {}
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly callback: () => void) {}
      observe(target: Element) {
        if (target.matches('[data-slot=data-table-page]')) {
          resize = this.callback
        }
      }
      disconnect() {}
      unobserve() {}
    }
  )
  try {
    const { router } = await renderUsers()
    const frame = screen
      .getByRole('table')
      .closest('[data-slot=data-table-page]')
    let width = 470
    Object.defineProperty(frame, 'clientWidth', { get: () => width })
    act(resize)
    for (const name of ['Group', 'Time']) {
      expect(screen.queryByRole('columnheader', { name })).toBeNull()
    }
    const row = screen.getByRole('row', { name: /premium-user/ })
    await user.click(within(row).getByRole('checkbox'))
    await user.click(
      within(row).getByRole('button', { name: /Details for row/ })
    )
    const details = screen.getByRole('row', { name: /Group premium/ })
    expect(
      within(details)
        .getAllByRole('time')
        .map((time) => time.getAttribute('datetime'))
    ).toEqual(['2024-01-01T00:00:00.000Z', '2025-01-01T00:00:00.000Z'])
    const sortButton = screen.getByRole('button', { name: /^Sort:/ })
    expect(sortButton).toHaveClass('h-8', 'w-9')
    await user.click(sortButton)
    await user.click(screen.getByRole('menuitemradio', { name: 'Group' }))
    await waitFor(() =>
      expect(router.state.location.search.sort_by).toBe('group')
    )
    await user.keyboard('{Escape}')
    width = 546
    act(resize)
    expect(screen.queryByRole('columnheader', { name: 'Time' })).toBeNull()
    expect(screen.getByRole('button', { name: /^Sort: Group/ })).toBeVisible()
    expect(screen.getByRole('columnheader', { name: 'Group' })).toHaveAttribute(
      'aria-sort',
      'descending'
    )
    await user.click(screen.getByRole('button', { name: 'Columns' }))
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Group' }))
    await user.keyboard('{Escape}')

    width = 1250
    act(resize)
    expect(screen.queryByRole('button', { name: /^Sort:/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'Time' })).toBeVisible()
    expect(screen.queryByRole('columnheader', { name: 'Group' })).toBeNull()
    expect(within(row).getByRole('checkbox')).toBeChecked()
  } finally {
    vi.unstubAllGlobals()
  }
})

it('preserves a new user draft when dismissal is cancelled and clears it after discard', async () => {
  await renderUsers()
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'Create User' }))
  await user.type(
    await screen.findByRole('textbox', { name: 'Username' }),
    'draft-user'
  )
  await user.keyboard('{Escape}')
  const confirm = await screen.findByRole('alertdialog')
  await user.click(within(confirm).getByRole('button', { name: 'Stay' }))
  expect(screen.getByDisplayValue('draft-user')).toBeVisible()
  await user.keyboard('{Escape}')
  await user.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', {
      name: 'Discard changes',
    })
  )
  await waitFor(() =>
    expect(screen.queryByDisplayValue('draft-user')).toBeNull()
  )
  await user.click(screen.getByRole('button', { name: 'Create User' }))
  expect(await screen.findByRole('textbox', { name: 'Username' })).toHaveValue(
    ''
  )
})

it('wraps both account names in a phone card', async () => {
  const media = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...media(query),
    matches: query === PHONE_LAYOUT_QUERY,
  }))
  const names = {
    username: 'platform_operations',
    display_name: 'Северный отдел ИИ',
  }
  await renderUsers('/users/', undefined, 1, names)
  for (const name of Object.values(names)) {
    expect(screen.getByText(name)).toHaveClass('wrap-anywhere')
    expect(screen.getByText(name)).not.toHaveClass('truncate')
  }
})

it('changes server ordering on a phone while retaining the search and restoring the previous page on Back', async () => {
  const media = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...media(query),
    matches: query === PHONE_LAYOUT_QUERY,
  }))
  const user = userEvent.setup()
  const { get, router } = await renderUsers(
    '/users/?page=2&filter=premium&group=%5B%22premium%22%5D&sort_by=username&sort_order=asc',
    undefined,
    60
  )
  const sort = screen.getByRole('button', { name: /^Sort/ })
  await user.click(sort)
  expect(
    screen.getByRole('menuitemradio', { name: 'Username' })
  ).toHaveAttribute('aria-checked', 'true')
  expect(
    screen.getByRole('menuitemradio', { name: 'Ascending' })
  ).toHaveAttribute('aria-checked', 'true')
  await user.click(screen.getByRole('menuitemradio', { name: 'Last Login' }))
  expect(
    await screen.findByRole('menuitemradio', { name: 'Last Login' })
  ).toHaveAttribute('aria-checked', 'true')
  await waitFor(() =>
    expect(get).toHaveBeenLastCalledWith(
      '/api/user/search?keyword=premium&group=premium&p=1&page_size=10&sort_by=last_login_at&sort_order=asc'
    )
  )
  await user.click(screen.getByRole('menuitemradio', { name: 'Descending' }))
  await waitFor(() =>
    expect(get).toHaveBeenLastCalledWith(
      '/api/user/search?keyword=premium&group=premium&p=1&page_size=10&sort_by=last_login_at&sort_order=desc'
    )
  )
  expect(router.state.location.search).toMatchObject({
    filter: 'premium',
    group: ['premium'],
    sort_by: 'last_login_at',
    sort_order: 'desc',
  })
  router.history.back()
  await waitFor(() =>
    expect(router.state.location.search).toMatchObject({ sort_order: 'asc' })
  )
  router.history.back()
  await waitFor(() =>
    expect(router.state.location.search).toMatchObject({
      page: 2,
      sort_by: 'username',
      sort_order: 'asc',
    })
  )
  expect(sort).toHaveAccessibleName(/Username.*Ascending/)
})
