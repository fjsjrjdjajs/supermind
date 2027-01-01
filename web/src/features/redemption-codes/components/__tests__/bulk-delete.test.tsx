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
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Toaster, toast } from 'sonner'
import { afterEach, expect, test, vi } from 'vitest'

import { useDataTable } from '@/components/data-table'
import { TooltipProvider } from '@/components/ui/tooltip'
import { api } from '@/lib/api'

import { getRedemptions } from '../../api'
import type { Redemption } from '../../types'
import { DataTableBulkActions } from '../data-table-bulk-actions'
import { RedemptionsPrimaryButtons } from '../redemptions-primary-buttons'
import { RedemptionsProvider, useRedemptions } from '../redemptions-provider'
import { RedemptionsTable } from '../redemptions-table'

const codes: Redemption[] = [11, 22, 33].map((id) => ({
  id,
  user_id: 1,
  name: `code-${id}`,
  key: `key-${id}`,
  status: 1,
  quota: 100,
  created_time: 1,
  redeemed_time: 0,
  expired_time: 0,
  used_user_id: 0,
}))
const columns = [{ accessorKey: 'name' }]
const clients: QueryClient[] = []

function RedemptionList() {
  const { refreshTrigger } = useRedemptions()
  const { data } = useQuery({
    queryKey: ['redemptions', refreshTrigger],
    queryFn: () => getRedemptions(),
  })
  const { table } = useDataTable({
    data: data?.data?.items ?? [],
    columns,
    enableRowSelection: true,
    getRowId: (row) => String(row.id),
  })
  return (
    <>
      {table.getRowModel().rows.map((row) => (
        <label key={row.id}>
          <input
            type='checkbox'
            checked={row.getIsSelected()}
            onChange={row.getToggleSelectedHandler()}
          />
          {row.original.name}
        </label>
      ))}
      <DataTableBulkActions table={table} />
    </>
  )
}

async function setup() {
  let remaining = [...codes]
  vi.spyOn(api, 'get').mockImplementation(async () => ({
    data: {
      success: true,
      data: { items: remaining, total: remaining.length },
    },
  }))
  const remove = vi
    .spyOn(api, 'post')
    .mockImplementation(async (_url, body) => {
      const { ids } = body as { ids: number[] }
      const count = remaining.filter((code) => ids.includes(code.id)).length
      remaining = remaining.filter((code) => !ids.includes(code.id))
      return { data: { success: true, data: count } }
    })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  clients.push(client)
  render(
    <QueryClientProvider client={client}>
      <RedemptionsProvider>
        <RedemptionList />
      </RedemptionsProvider>
      <Toaster />
    </QueryClientProvider>
  )
  await screen.findByRole('checkbox', { name: 'code-11' })
  return { user: userEvent.setup(), remove }
}

afterEach(() => {
  toast.dismiss()
  for (const client of clients) client.clear()
  clients.length = 0
})

test('invalid-code cleanup stays disabled until the server finds a match and refreshes after deletion', async () => {
  const user = userEvent.setup()
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  clients.push(client)
  let hasInvalid = false
  const check = vi.spyOn(api, 'get').mockImplementation(async () => ({
    data: {
      success: true,
      data: { has_invalid: hasInvalid, next_expiry_in: 0 },
    },
  }))
  const remove = vi.spyOn(api, 'delete').mockImplementation(async () => {
    hasInvalid = false
    return { data: { success: true, data: 0 } }
  })
  const success = vi.spyOn(toast, 'success')
  // Returning to the page can restore the old result from before cleanup.
  client.setQueryData(['redemptions', 'invalid', 0], {
    has_invalid: true,
    next_expiry_in: 0,
  })
  render(
    <QueryClientProvider client={client}>
      <RedemptionsProvider>
        <RedemptionsPrimaryButtons />
      </RedemptionsProvider>
    </QueryClientProvider>
  )
  const button = screen.getByRole('button', { name: 'Delete Invalid' })
  expect(button.parentElement).toHaveClass('@max-[40rem]/content:*:flex-1')
  expect(button).toBeDisabled()
  await waitFor(() => expect(client.isFetching()).toBe(0))
  expect(check).toHaveBeenCalledWith(
    '/api/redemption/invalid',
    expect.anything()
  )
  expect(screen.getByRole('button', { name: 'Create Code' })).toBeEnabled()
  await user.click(button)
  expect(screen.queryByRole('alertdialog')).toBeNull()
  expect(remove).not.toHaveBeenCalled()

  hasInvalid = true
  await client.refetchQueries()
  await waitFor(() => expect(button).toBeEnabled())
  await user.click(button)
  const dialog = await screen.findByRole('alertdialog')
  await user.click(
    within(dialog).getByRole('button', { name: 'Delete Invalid' })
  )
  await waitFor(() => expect(button).toBeDisabled())
  expect(remove).toHaveBeenCalledTimes(1)
  expect(success).not.toHaveBeenCalled()
})

async function renderCodePage(client: QueryClient, entry: string) {
  const root = createRootRoute()
  const auth = createRoute({
    getParentRoute: () => root,
    id: '_authenticated',
  })
  const page = createRoute({
    getParentRoute: () => auth,
    path: 'redemption-codes/',
    component: RedemptionsTable,
  })
  const router = createRouter({
    routeTree: root.addChildren([auth.addChildren([page])]),
    history: createMemoryHistory({
      initialEntries: [entry],
    }),
  })
  await router.load()
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <RedemptionsProvider>
          <RedemptionsPrimaryButtons />
          <RouterProvider router={router} />
        </RedemptionsProvider>
      </TooltipProvider>
    </QueryClientProvider>
  )
  return router
}

test('phone cards keep code details and target only the checked codes', async (ctx) => {
  vi.stubGlobal('innerWidth', 320)
  ctx.onTestFinished(() => {
    vi.unstubAllGlobals()
  })
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  const user = userEvent.setup()
  const items = codes.map((code, index) => ({
    ...code,
    key: `abcdefgh-keep-the-middle-private-${code.id}`,
    used_user_id: index === 1 ? 93 : 0,
    redeemed_time: index === 1 ? 100 : 0,
    status: index === 1 ? 3 : 1,
  }))
  vi.spyOn(api, 'get').mockImplementation(async (url) => ({
    data: {
      success: true,
      data:
        url === '/api/redemption/invalid'
          ? { has_invalid: true, next_expiry_in: 0 }
          : { items, total: items.length },
    },
  }))
  const post = vi
    .spyOn(api, 'post')
    .mockRejectedValue(new Error('unexpected write'))
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  clients.push(client)
  await renderCodePage(client, '/redemption-codes/')
  await screen.findByText('code-22')
  // The number and name share the heading, without a separate field for either.
  expect(screen.queryAllByText('No.')).toHaveLength(0)
  expect(screen.queryAllByText('Name')).toHaveLength(0)
  const columnsButton = screen.getByRole('button', { name: 'Columns' })
  await user.click(columnsButton)
  await user.click(screen.getByRole('menuitemcheckbox', { name: 'Name' }))
  await user.keyboard('{Escape}')
  expect(screen.queryByText('code-22')).toBeNull()
  const number = screen.getByRole('button', { name: 'Show ID for row 2' })
  number.focus()
  await user.keyboard(' ')
  const popover = within(await screen.findByRole('dialog', { name: 'ID' }))
  expect(popover.getByText('22')).toBeVisible()
  await user.click(popover.getByRole('button', { name: 'Copy ID' }))
  expect(await navigator.clipboard.readText()).toBe('22')
  await user.keyboard('{Escape}')
  await user.click(columnsButton)
  await user.click(screen.getByRole('menuitemcheckbox', { name: 'Name' }))
  await user.click(screen.getByRole('menuitemcheckbox', { name: 'No.' }))
  await user.keyboard('{Escape}')
  expect(screen.getByText('code-22')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Show ID for row 2' })).toBeNull()
  const filters = screen.getByRole('button', {
    name: 'Filters',
    expanded: false,
  })
  await user.click(filters)
  expect(
    screen.getByRole('textbox', { name: 'Search by name or ID' })
  ).toBeVisible()
  expect(screen.getByRole('button', { name: 'Status' })).toBeEnabled()
  await user.click(filters)
  expect(screen.queryByText(/keep-the-middle-private/)).toBeNull()
  expect(screen.getAllByText('Expires')).toHaveLength(3)
  await user.click(screen.getAllByRole('button', { name: 'Details' })[1])
  expect(screen.getByText('User 93')).toBeVisible()
  expect(screen.getByText('Created')).toBeVisible()
  for (const n of [1, 3]) {
    await user.click(screen.getByRole('checkbox', { name: `Select row ${n}` }))
  }
  await user.click(screen.getByRole('button', { name: 'Copy selected codes' }))
  await waitFor(async () =>
    expect(await navigator.clipboard.readText()).toBe(
      [items[0], items[2]].map((item) => `${item.name}\t${item.key}`).join('\n')
    )
  )
  await user.click(
    screen.getByRole('button', { name: 'Delete selected redemption codes' })
  )
  const dialog = await screen.findByRole('alertdialog', {
    name: 'Delete 2 redemption codes?',
  })
  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  expect(post).not.toHaveBeenCalled()
  expect(
    screen.getByRole('checkbox', { name: 'Select row 2' })
  ).not.toBeChecked()
})

test('a status refresh keeps focus on a surviving code and closes the menu of a removed code', async () => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  const user = userEvent.setup()
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  clients.push(client)
  let name = 'code-11'
  let hasInvalid = true
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    const items = name ? [{ ...codes[0], name, status: 3 }] : []
    return {
      data: {
        success: true,
        data:
          url === '/api/redemption/invalid'
            ? { has_invalid: hasInvalid, next_expiry_in: 0 }
            : { items, total: items.length },
      },
    }
  })
  await renderCodePage(client, '/redemption-codes/?filter=code-11')
  const button = screen.getByRole('button', { name: 'Delete Invalid' })
  await screen.findByText('code-11')
  expect(screen.queryByRole('columnheader', { name: 'Redeemed By' })).toBeNull()
  await waitFor(() => expect(button).toBeEnabled())

  const copy = { name: 'Copy redemption code' }
  screen.getByRole('button', copy).focus()
  name = 'code-11 renamed'
  await client.refetchQueries({ queryKey: ['redemptions', 'invalid'] })
  expect(await screen.findByText(name)).toBeVisible()
  expect(screen.getByRole('button', copy)).toHaveFocus()

  await user.click(screen.getByRole('button', { name: 'Open menu' }))
  expect(await screen.findByRole('menu')).toBeVisible()

  // A different code was redeemed between checks, so cleanup remains available.
  name = ''
  await client.refetchQueries({ queryKey: ['redemptions', 'invalid'] })
  expect(button).toBeEnabled()
  await screen.findByText('No Redemption Codes Found')
  expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  expect(screen.queryByText('code-11 renamed')).not.toBeInTheDocument()
  expect(screen.queryByText('code-11')).toBeNull()
  expect(screen.getByDisplayValue('code-11')).toBeVisible()
  expect(screen.getByText('Try adjusting your search')).toBeVisible()

  hasInvalid = false
  await client.refetchQueries({ queryKey: ['redemptions', 'invalid'] })
  await waitFor(() => expect(button).toBeDisabled())
})

test('shows deletion only for selected codes and cancellation sends no requests', async () => {
  const { user, remove } = await setup()
  expect(
    screen.queryByRole('button', { name: 'Delete selected redemption codes' })
  ).not.toBeInTheDocument()
  await user.click(screen.getByRole('checkbox', { name: 'code-11' }))
  const button = screen.getByRole('button', {
    name: 'Delete selected redemption codes',
  })
  button.focus()
  await user.keyboard('{Enter}')
  const dialog = await screen.findByRole('alertdialog')
  expect(dialog).toHaveAccessibleName('Delete 1 redemption codes?')
  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  await waitFor(() =>
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  )
  expect(remove).not.toHaveBeenCalled()
  expect(screen.getByRole('checkbox', { name: 'code-11' })).toBeChecked()
})

test('confirmation deletes only selected codes, disables repeat submissions and refreshes the list', async () => {
  const { user, remove } = await setup()
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  const originalDelete = remove.getMockImplementation()
  if (!originalDelete) throw new Error('Missing batch delete mock')
  remove.mockImplementationOnce(async (url, body) => {
    await pending
    return originalDelete(url, body)
  })
  await user.click(screen.getByRole('checkbox', { name: 'code-11' }))
  await user.click(screen.getByRole('checkbox', { name: 'code-22' }))
  await user.click(
    screen.getByRole('button', { name: 'Delete selected redemption codes' })
  )
  const dialog = await screen.findByRole('alertdialog')
  expect(dialog).toHaveAccessibleName('Delete 2 redemption codes?')
  expect(remove).not.toHaveBeenCalled()
  await user.click(within(dialog).getByRole('button', { name: 'Delete' }))
  expect(
    within(dialog).getByRole('button', { name: 'Deleting...' })
  ).toBeDisabled()
  expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeDisabled()
  release()
  await waitFor(() =>
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  )
  await waitFor(() =>
    expect(
      screen.queryByRole('checkbox', { name: 'code-11' })
    ).not.toBeInTheDocument()
  )
  expect(remove.mock.calls).toEqual([
    ['/api/redemption/batch', { ids: [11, 22] }],
  ])
  expect(screen.getByRole('checkbox', { name: 'code-33' })).not.toBeChecked()
  expect(screen.queryByRole('toolbar')).not.toBeInTheDocument()
  expect(document.body).toHaveTextContent(
    'Successfully deleted 2 redemption codes'
  )
})

test.each(['server', 'network'])(
  '%s failure keeps selected codes and retries with one batch request',
  async (failure) => {
    const { user, remove } = await setup()
    if (failure === 'server') {
      remove.mockResolvedValueOnce({ data: { success: false } })
    } else {
      remove.mockRejectedValueOnce(new Error('Network unavailable'))
    }
    await user.click(screen.getByRole('checkbox', { name: 'code-11' }))
    await user.click(screen.getByRole('checkbox', { name: 'code-22' }))
    await user.click(
      screen.getByRole('button', { name: 'Delete selected redemption codes' })
    )
    const dialog = await screen.findByRole('alertdialog')
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))
    await waitFor(() =>
      expect(document.body).toHaveTextContent(
        failure === 'server'
          ? 'Failed to delete 2 redemption codes'
          : 'Network unavailable'
      )
    )
    expect(dialog).toHaveAccessibleName('Delete 2 redemption codes?')
    expect(screen.getByLabelText('code-11')).toBeChecked()
    expect(screen.getByLabelText('code-22')).toBeChecked()
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))
    await waitFor(() =>
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    )
    expect(remove.mock.calls).toEqual([
      ['/api/redemption/batch', { ids: [11, 22] }],
      ['/api/redemption/batch', { ids: [11, 22] }],
    ])
    expect(screen.queryByRole('toolbar')).not.toBeInTheDocument()
  }
)

test.for([
  { width: 320, role: 'checkbox', action: 'Select row' },
  { width: 790, role: 'button', action: 'Details for row' },
])(
  'row numbers follow the displayed server page at $width px',
  async ({ width, role, action }, ctx) => {
    vi.stubGlobal('innerWidth', width)
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(width)
    ctx.onTestFinished(() => {
      vi.unstubAllGlobals()
    })
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    let finish!: () => void
    const pending = new Promise<void>((resolve) => {
      finish = resolve
    })
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/redemption/invalid') {
        return { data: { success: true, data: { has_invalid: false } } }
      }
      const next =
        new URL(url, 'http://localhost').searchParams.get('p') === '2'
      if (next) await pending
      return {
        data: {
          success: true,
          data: { items: [codes[next ? 1 : 0]], total: 25 },
        },
      }
    })
    const client = new QueryClient()
    clients.push(client)
    const router = await renderCodePage(
      client,
      '/redemption-codes/?pageSize=10'
    )
    const user = userEvent.setup()
    await screen.findByText('code-11')
    await act(async () => {
      router.history.push('/redemption-codes/?page=2&pageSize=10')
    })
    await waitFor(() =>
      expect(api.get).toHaveBeenCalledWith('/api/redemption/?p=2&page_size=10')
    )
    expect(
      screen.getByRole('button', { name: 'Show ID for row 1' })
    ).toBeVisible()
    expect(screen.getByRole(role, { name: `${action} 1` })).toBeVisible()
    finish()
    await screen.findByText('code-22')
    expect(screen.getByRole(role, { name: `${action} 11` })).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Show ID for row 11' }))
    expect(
      within(await screen.findByRole('dialog', { name: 'ID' })).getByText('22')
    ).toBeVisible()
  }
)
