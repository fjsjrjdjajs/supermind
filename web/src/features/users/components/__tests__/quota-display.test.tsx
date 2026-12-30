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
  flexRender,
  getCoreRowModel,
  useReactTable,
} from '@tanstack/react-table'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { TooltipProvider } from '@/components/ui/tooltip'
import ru from '@/i18n/locales/ru.json'
import { api } from '@/lib/api'
import { formatTimestampToDate } from '@/lib/format'
import { useAuthStore } from '@/stores/auth-store'
import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import type { User } from '../../types'
import { UserQuotaDialog } from '../user-quota-dialog'
import { useUsersColumns } from '../users-columns'
import { UsersProvider } from '../users-provider'
import { UsersTable } from '../users-table'

const clients: QueryClient[] = []
const i18n = createInstance()
await i18n.init({
  lng: 'en',
  resources: { en: { translation: {} } },
  initAsync: false,
})

function QuotaTable(props: { remaining: number; used: number }) {
  const columns = useUsersColumns().filter((column) =>
    ['quota', 'used_quota'].includes(
      column.id ?? ('accessorKey' in column ? String(column.accessorKey) : '')
    )
  )
  const table = useReactTable({
    columns,
    data: [
      {
        id: 1,
        username: 'test',
        display_name: '',
        role: 1,
        status: 1,
        quota: props.remaining,
        used_quota: props.used,
        request_count: 0,
        group: 'default',
      } as User,
    ],
    getCoreRowModel: getCoreRowModel(),
  })
  return (
    <table>
      <thead>
        {table.getHeaderGroups().map((group) => (
          <tr key={group.id}>
            {group.headers.map((header) => (
              <th key={header.id} data-sortable={header.column.getCanSort()}>
                {flexRender(
                  header.column.columnDef.header,
                  header.getContext()
                )}
              </th>
            ))}
          </tr>
        ))}
      </thead>
      <tbody>
        {table.getRowModel().rows.map((row) => (
          <tr key={row.id}>
            {row.getVisibleCells().map((cell) => (
              <td key={cell.id}>
                {flexRender(cell.column.columnDef.cell, cell.getContext())}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  useSystemConfigStore
    .getState()
    .setConfig({ currency: { ...DEFAULT_CURRENCY_CONFIG } })
})
afterEach(() => {
  cleanup()
  clients.splice(0).forEach((client) => client.clear())
  useAuthStore.getState().auth.reset()
  useSystemConfigStore
    .getState()
    .setConfig({ currency: { ...DEFAULT_CURRENCY_CONFIG } })
})

it('shows balance above secondary usage text and opens quota details on click', async () => {
  render(
    <I18nextProvider i18n={i18n}>
      <QuotaTable remaining={1900} used={1100} />
    </I18nextProvider>
  )
  expect(
    screen.getByRole('columnheader', { name: 'Available Balance' })
  ).toHaveAttribute('data-sortable', 'true')
  expect(screen.getAllByRole('columnheader')).toHaveLength(1)
  const cells = screen.getAllByRole('cell')
  expect(within(cells[0]).getByText('$0.0038')).toBeInTheDocument()
  expect(cells).toHaveLength(1)
  expect(
    within(cells[0]).queryByText('Available Balance')
  ).not.toBeInTheDocument()
  expect(within(cells[0]).getByText('$0.0022')).toBeInTheDocument()
  expect(screen.getByText('$0.0038').parentElement).toHaveClass('grid-cols-1')
  expect(screen.getByText('Used amount').parentElement).toHaveAttribute(
    'data-table-text',
    'secondary'
  )
  expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
  expect(screen.queryByText('$0.006')).not.toBeInTheDocument()
  const trigger = screen.getByRole('button', {
    name: 'Available Balance $0.0038; Used amount $0.0022',
  })
  // The visible words appear, in order, in the accessible name (WCAG 2.5.3).
  expect(trigger).toHaveTextContent(/^\$0\.0038 Used amount \$0\.0022$/)
  await userEvent.click(trigger)
  const detail = await screen.findByRole('dialog', { name: 'Balance' })
  expect(within(detail).getByText('Available Balance')).toBeInTheDocument()
  expect(within(detail).getByText('Total Used')).toBeInTheDocument()
  expect(within(detail).getByText('$0.0038')).toBeInTheDocument()
  expect(within(detail).getByText('$0.0022')).toBeInTheDocument()
  expect(within(detail).queryByRole('progressbar')).not.toBeInTheDocument()
  await userEvent.keyboard('{Escape}')
  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  )
  expect(trigger).toHaveFocus()
})

it.each([0, 500000])(
  'shows usage for a zero balance only when used quota is nonzero (used=%s)',
  async (used) => {
    render(
      <I18nextProvider i18n={i18n}>
        <QuotaTable remaining={0} used={used} />
      </I18nextProvider>
    )
    if (used === 0) {
      expect(screen.getAllByRole('cell')[0]).toHaveTextContent(/^No balance$/)
      expect(screen.queryByText('Used amount')).not.toBeInTheDocument()
      await userEvent.click(screen.getByRole('button', { name: 'No balance' }))
      const detail = await screen.findByRole('dialog', { name: 'Balance' })
      expect(within(detail).getAllByText('$0')).toHaveLength(2)
      return
    }
    expect(screen.queryByText('No balance')).not.toBeInTheDocument()
    expect(
      within(screen.getAllByRole('cell')[0]).getByText('$0')
    ).toBeInTheDocument()
    expect(
      within(screen.getAllByRole('cell')[0]).getByText('$1')
    ).toBeInTheDocument()
  }
)

it('preserves negative balances in details opened with the keyboard', async () => {
  render(
    <I18nextProvider i18n={i18n}>
      <QuotaTable remaining={-500000} used={1000000} />
    </I18nextProvider>
  )
  expect(screen.getByText('-$1')).toHaveClass('text-destructive')
  expect(screen.getByText('$2')).toBeInTheDocument()
  await userEvent.tab()
  await userEvent.keyboard('{Enter}')
  const detail = await screen.findByRole('dialog')
  expect(within(detail).getByText('-$1')).toBeInTheDocument()
  expect(within(detail).getByText('$2')).toBeInTheDocument()
})

it('puts the custom symbol on every amount instead of the column header', () => {
  useSystemConfigStore.getState().setConfig({
    currency: {
      ...DEFAULT_CURRENCY_CONFIG,
      quotaDisplayType: 'CUSTOM',
      customCurrencySymbol: '🐱',
      customCurrencyExchangeRate: 1,
    },
  })
  render(
    <I18nextProvider i18n={i18n}>
      <QuotaTable remaining={1900} used={1100} />
    </I18nextProvider>
  )
  expect(
    screen.getByRole('columnheader', { name: 'Available Balance' })
  ).toBeInTheDocument()
  expect(
    within(screen.getAllByRole('cell')[0]).getByText('🐱 0.0038')
  ).toBeInTheDocument()
  expect(
    within(screen.getAllByRole('cell')[0]).getByText('🐱 0.0022')
  ).toBeInTheDocument()
})

function UsersPage() {
  return (
    <TooltipProvider>
      <UsersProvider>
        <UsersTable />
      </UsersProvider>
    </TooltipProvider>
  )
}

async function renderUsersList(emptyInvitation = false) {
  useAuthStore.getState().auth.setUser({ id: 1, username: 'admin', role: 100 })
  const usersResponse = {
    data: {
      success: true,
      data: {
        items: [
          {
            id: 2,
            username: 'long-user-name-for-table-layout',
            display_name: 'A display name',
            role: 1,
            status: 1,
            quota: 1900,
            used_quota: 1100,
            request_count: 0,
            created_at: Math.floor(Date.now() / 1000) - 86400,
            last_login_at: Math.floor(Date.now() / 1000) - 20,
            group: 'default',
            aff_count: emptyInvitation ? 0 : 2,
            aff_history_quota: emptyInvitation ? 0 : 500000,
            inviter_id: emptyInvitation ? 0 : 42,
          },
        ],
        total: 1,
      },
    },
  }
  const get = vi
    .spyOn(api, 'get')
    .mockImplementation(async (url) =>
      url === '/api/group/'
        ? { data: { success: true, data: ['default'] } }
        : usersResponse
    )
  const root = createRootRoute()
  const auth = createRoute({ getParentRoute: () => root, id: '_authenticated' })
  const users = createRoute({
    getParentRoute: () => auth,
    path: 'users/',
    component: UsersPage,
  })
  const router = createRouter({
    routeTree: root.addChildren([auth.addChildren([users])]),
    history: createMemoryHistory({ initialEntries: ['/users/'] }),
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  clients.push(client)
  await router.load()
  render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nextProvider>
  )
  await screen.findByText('long-user-name-for-table-layout')
  return get
}

it('sends balance sorting to the server and keeps invitation details on two lines', async () => {
  const get = await renderUsersList()
  expect(
    screen.getByRole('columnheader', { name: 'Group' })
  ).toBeInTheDocument()
  await userEvent.click(
    screen.getByRole('button', { name: 'Available Balance' })
  )
  await userEvent.click(screen.getByRole('menuitem', { name: 'Desc' }))
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith('/api/user/', {
      params: expect.objectContaining({ sort_by: 'quota', sort_order: 'desc' }),
    })
  )
  expect(
    screen.queryByRole('button', { name: 'Total Used' })
  ).not.toBeInTheDocument()
  expect(screen.getByText('Inviter ID: 42')).toBeInTheDocument()
  expect(screen.getByText(/Invited 2 users · Earnings:/)).toBeInTheDocument()
})

it('shows balance above usage on mobile cards in Russian', async () => {
  const originalMatchMedia = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...originalMatchMedia(query),
    matches: query.includes('max-width'),
  }))
  i18n.addResourceBundle('ru', 'translation', ru.translation)
  await i18n.changeLanguage('ru')
  try {
    await renderUsersList()
    expect(screen.getByText('Доступный баланс')).toBeInTheDocument()
    expect(screen.getByText('Использовано')).toBeInTheDocument()
    expect(screen.getByText('0,0038 $')).toBeInTheDocument()
    expect(screen.getByText('0,0022 $')).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    await userEvent.click(
      screen.getByRole('button', { name: /Доступный баланс 0,0038\s*\$/ })
    )
    const detail = await screen.findByRole('dialog', { name: 'Баланс' })
    expect(within(detail).getByText('Всего использовано')).toBeInTheDocument()
    expect(within(detail).getByText('0,0022 $')).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
  } finally {
    await i18n.changeLanguage('en')
  }
})

it('keeps full dates, compact relative times and sorting in the same time column', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 8, 8, 12))
  const get = await renderUsersList(true)
  expect(screen.getByRole('columnheader', { name: /Time/ })).toBeInTheDocument()
  expect(
    screen.queryByRole('columnheader', { name: /Last Login/ })
  ).not.toBeInTheDocument()
  const row = screen.getByRole('row', {
    name: /long-user-name-for-table-layout/,
  })
  expect(within(row).getByText('—')).toBeInTheDocument()
  const times = within(row).getAllByRole('time')
  expect(times).toHaveLength(2)
  expect(times[0]).toHaveTextContent(
    formatTimestampToDate(Math.floor(Date.now() / 1000) - 86400)
  )
  expect(times[1]).toHaveTextContent(
    formatTimestampToDate(Math.floor(Date.now() / 1000) - 20)
  )
  expect(times[1]).toHaveTextContent('Just now')
  act(() => within(row).getByText('Last Login').parentElement?.focus())
  await userEvent.tab()
  expect(times[1].querySelector('[tabindex]')).toHaveFocus()
  await waitFor(() =>
    expect(
      document.querySelector('[data-slot="tooltip-content"]')
    ).toHaveTextContent(
      formatTimestampToDate(Math.floor(Date.now() / 1000) - 20)
    )
  )
  await userEvent.keyboard('{Escape}')
  await userEvent.click(screen.getByRole('button', { name: 'Time' }))
  await userEvent.click(screen.getByRole('menuitem', { name: 'Desc' }))
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith('/api/user/', {
      params: expect.objectContaining({
        sort_by: 'created_at',
        sort_order: 'desc',
      }),
    })
  )
  expect(within(row).getByText('Created')).toBeInTheDocument()
  expect(within(row).getByText('Last Login')).toBeInTheDocument()
  expect(screen.queryByText('No Inviter')).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Columns' }))
  await userEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Time' }))
  expect(
    screen.queryByRole('columnheader', { name: /Time/ })
  ).not.toBeInTheDocument()
})

it('updates the symbol and converted amounts together when currency settings change', () => {
  render(
    <I18nextProvider i18n={i18n}>
      <QuotaTable remaining={500000} used={1000000} />
    </I18nextProvider>
  )
  act(() =>
    useSystemConfigStore.getState().setConfig({
      currency: {
        ...DEFAULT_CURRENCY_CONFIG,
        quotaDisplayType: 'CUSTOM',
        customCurrencySymbol: '¥',
        customCurrencyExchangeRate: 7,
      },
    })
  )
  expect(
    screen.getByRole('columnheader', { name: 'Available Balance' })
  ).toBeInTheDocument()
  expect(
    within(screen.getAllByRole('cell')[0]).getByText('¥ 7')
  ).toBeInTheDocument()
  expect(
    within(screen.getAllByRole('cell')[0]).getByText('¥ 14')
  ).toBeInTheDocument()
})

it('labels raw quota mode as tokens without introducing a currency symbol', async () => {
  useSystemConfigStore.getState().setConfig({
    currency: { ...DEFAULT_CURRENCY_CONFIG, quotaDisplayType: 'TOKENS' },
  })
  render(
    <I18nextProvider i18n={i18n}>
      <QuotaTable remaining={100} used={200} />
    </I18nextProvider>
  )
  expect(
    screen.getByRole('columnheader', { name: 'Available Balance (Tokens)' })
  ).toBeInTheDocument()
  expect(
    within(screen.getAllByRole('cell')[0]).getByText('100')
  ).toBeInTheDocument()
  expect(
    within(screen.getAllByRole('cell')[0]).getByText('200')
  ).toBeInTheDocument()
  await userEvent.click(
    screen.getByRole('button', {
      name: 'Available Balance 100; Used amount 200',
    })
  )
  expect(
    await screen.findByRole('dialog', { name: 'Balance (Tokens)' })
  ).toBeInTheDocument()
})

it.each([
  [500_000, '0.000002', '$10,000 +$0.000002 = $10,000.000002'],
  [2_000_000, '0.0000005', '$10,000 +$0.0000005 = $10,000.0000005'],
] as const)(
  'previews a single wallet unit with %i units per USD',
  (quotaPerUnit, amount, preview) => {
    useSystemConfigStore.getState().setConfig({
      currency: { ...DEFAULT_CURRENCY_CONFIG, quotaPerUnit },
    })
    render(
      <I18nextProvider i18n={i18n}>
        <UserQuotaDialog
          open
          userId={2}
          currentQuota={10_000 * quotaPerUnit}
          onOpenChange={vi.fn()}
          onSuccess={vi.fn()}
        />
      </I18nextProvider>
    )
    const field = screen.getByRole('spinbutton')
    fireEvent.change(field, { target: { value: amount } })
    expect(field).toBeValid()
    expect(screen.getByText(/Current Balance/)).toHaveTextContent(preview)
  }
)

it('submits one balance adjustment while repeated Enter presses are pending', async () => {
  let finish!: () => void
  const pending = new Promise<void>((resolve) => {
    finish = resolve
  })
  const post = vi.spyOn(api, 'post').mockImplementation(async () => {
    await pending
    return { data: { success: true } }
  })
  const success = vi.fn()
  render(
    <UserQuotaDialog
      open
      userId={2}
      currentQuota={100}
      onOpenChange={vi.fn()}
      onSuccess={success}
    />
  )
  const amount = screen.getByRole('spinbutton')
  fireEvent.change(amount, { target: { value: '1' } })
  fireEvent.keyDown(amount, { key: 'Enter' })
  fireEvent.keyDown(amount, { key: 'Enter' })
  expect(post).toHaveBeenCalledTimes(1)
  expect(amount).toBeDisabled()
  finish()
  await waitFor(() => expect(success).toHaveBeenCalledTimes(1))
})

it.each([
  {
    mode: 'Add',
    display: 'USD',
    boundary: '10000',
    beyond: '10000.000002',
    expected: 5_000_000_000,
  },
  {
    mode: 'Subtract',
    display: 'CUSTOM',
    boundary: '640700',
    beyond: '640700.0000001',
    expected: 5_000_000_000,
  },
  {
    mode: 'Override',
    display: 'TOKENS',
    boundary: '7000000000',
    beyond: '6999999999',
    expected: 7_000_000_000,
  },
] as const)(
  'limits the $mode change in $display without capping the resulting balance',
  async ({ mode, display, boundary, beyond, expected }) => {
    useSystemConfigStore.getState().setConfig({
      currency: {
        ...DEFAULT_CURRENCY_CONFIG,
        quotaDisplayType: display,
        customCurrencyExchangeRate: 64.07,
      },
    })
    const post = vi
      .spyOn(api, 'post')
      .mockResolvedValue({ data: { success: true } })
    render(
      <UserQuotaDialog
        open
        userId={2}
        currentQuota={12_000_000_000}
        onOpenChange={vi.fn()}
        onSuccess={vi.fn()}
      />
    )
    await userEvent.click(screen.getByRole('button', { name: mode }))
    const amount = screen.getByRole('spinbutton')
    const confirm = screen.getByRole('button', { name: 'Confirm' })
    fireEvent.change(amount, { target: { value: beyond } })
    expect(amount).toHaveAccessibleDescription(/maximum amount per operation/)
    expect(confirm).toBeDisabled()
    fireEvent.keyDown(amount, { key: 'Enter' })
    expect(post).not.toHaveBeenCalled()

    fireEvent.change(amount, { target: { value: boundary } })
    expect(amount).toBeValid()
    await userEvent.click(confirm)
    expect(post).toHaveBeenCalledWith('/api/user/manage', {
      id: 2,
      action: 'add_quota',
      mode: mode.toLowerCase(),
      value: expected,
    })
  }
)

function renderBalanceAdjustment(currentQuota: number, language = i18n) {
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true } })
  render(
    <I18nextProvider i18n={language}>
      <UserQuotaDialog
        open
        userId={2}
        currentQuota={currentQuota}
        onOpenChange={vi.fn()}
        onSuccess={vi.fn()}
      />
    </I18nextProvider>
  )
  return { amount: screen.getByRole('spinbutton'), post }
}

it('explains the required change and both target limits for an existing large balance', async () => {
  const russian = createInstance()
  await russian.init({ lng: 'ru', resources: { ru } })
  const { amount, post } = renderBalanceAdjustment(50_000_994_654, russian)
  const confirm = screen.getByRole('button', { name: 'Подтверждение' })
  const limit = /10\s000\s*\$/
  for (const name of ['Добавить', 'Вычесть']) {
    const operation = screen.getByRole('button', { name })
    await userEvent.click(operation)
    expect(operation).toHaveAttribute('aria-pressed', 'true')
    expect(amount).toHaveAccessibleDescription(limit)
    fireEvent.change(amount, { target: { value: '100000' } })
    expect(screen.getByRole('alert')).toHaveTextContent(limit)
    expect(screen.getByRole('alert')).toHaveTextContent(/90\s000\s*\$/)
    expect(confirm).toBeDisabled()
    fireEvent.keyDown(amount, { key: 'Enter' })
    expect(post).not.toHaveBeenCalled()
    fireEvent.change(amount, { target: { value: '10000' } })
    await userEvent.click(operation)
    expect(amount).toHaveValue(10000)
    expect(confirm).toBeEnabled()
  }

  await userEvent.click(screen.getByRole('button', { name: 'Задать' }))
  expect(amount).toHaveAccessibleName('Новый баланс (USD)')
  expect(amount).toHaveValue(null)
  const range = /90\s001,989308\s*\$.*110\s001,989308\s*\$/
  expect(amount).toHaveAccessibleDescription(range)
  for (const [value, reason] of [
    ['100', /списать 99\s901,989308\s*\$/],
    ['90001.989306', /списать 10\s000,000002\s*\$/],
    ['110001.98931', /добавить 10\s000,000002\s*\$/],
  ] as const) {
    fireEvent.change(amount, { target: { value } })
    expect(amount).toHaveAccessibleDescription(range)
    expect(screen.getByRole('alert')).toHaveTextContent(reason)
    expect(screen.getByRole('alert')).toHaveTextContent(limit)
    expect(confirm).toBeDisabled()
    fireEvent.keyDown(amount, { key: 'Enter' })
  }
  expect(post).not.toHaveBeenCalled()
  for (const value of ['110001.989308', '90001.989308']) {
    fireEvent.change(amount, { target: { value } })
    expect(confirm).toBeEnabled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  }
  await userEvent.click(confirm)
  expect(post).toHaveBeenCalledWith('/api/user/manage', {
    id: 2,
    action: 'add_quota',
    mode: 'override',
    value: 45_000_994_654,
  })
})

it('updates the target range when the language changes and tolerates an invalid locale', async () => {
  const language = createInstance()
  await language.init({ lng: 'ru', resources: { ru }, fallbackLng: false })
  const { amount } = renderBalanceAdjustment(5_500_000_000, language)
  await userEvent.click(screen.getByRole('button', { name: 'Задать' }))
  expect(amount).toHaveAccessibleDescription(/1\s000\s*\$.*21\s000\s*\$/)
  for (const locale of ['en', 'invalid_locale']) {
    await act(async () => {
      await language.changeLanguage(locale)
    })
    expect(amount).toHaveAccessibleDescription(/\$1,000.*\$21,000/)
  }
})

it('uses a single row for the mode selector and for actions in short viewports', () => {
  renderBalanceAdjustment(0)
  const modes = screen.getByRole('group', { name: 'Mode' })
  expect(
    within(modes).getByRole('button', { name: 'Add' }).parentElement
  ).toHaveClass('grid-cols-3')
  expect(
    screen.getByRole('button', { name: 'Confirm' }).parentElement
  ).toHaveClass('short-viewport:flex-row')
})

it('only suggests balance targets that can be entered in the display currency', async () => {
  const { amount: field } = renderBalanceAdjustment(Number.MAX_SAFE_INTEGER)
  await userEvent.click(screen.getByRole('button', { name: 'Override' }))
  // The maximum balance rounds up to an unsafe wallet unit in a USD input.
  expect(field).toHaveAccessibleDescription(
    /maximum amount per operation.*\$10,000/
  )
  fireEvent.change(field, { target: { value: '18014398509.481983' } })
  expect(field).toBeInvalid()
  fireEvent.change(field, { target: { value: '18014398509' } })
  expect(field).toBeValid()
})

it('accepts the displayed remaining wallet capacity in a custom currency', async () => {
  useSystemConfigStore.getState().setConfig({
    currency: {
      ...DEFAULT_CURRENCY_CONFIG,
      quotaDisplayType: 'CUSTOM',
      customCurrencyExchangeRate: 64.07,
    },
  })
  const { amount: field, post } = renderBalanceAdjustment(
    Number.MAX_SAFE_INTEGER - 4
  )
  expect(field).toHaveAccessibleDescription(/0\.000513/)
  fireEvent.change(field, { target: { value: '0.000641' } })
  expect(field).toBeInvalid()
  fireEvent.change(field, { target: { value: '0.000513' } })
  await userEvent.click(screen.getByRole('button', { name: 'Confirm' }))
  expect(post).toHaveBeenCalledWith(
    '/api/user/manage',
    expect.objectContaining({ mode: 'add', value: 4 })
  )
})

it.each([
  ['Add', Number.MAX_SAFE_INTEGER],
  ['Subtract', Number.MIN_SAFE_INTEGER],
] as const)(
  'blocks %s past the supported wallet balance',
  async (mode, balance) => {
    useSystemConfigStore.getState().setConfig({
      currency: { ...DEFAULT_CURRENCY_CONFIG, quotaDisplayType: 'TOKENS' },
    })
    const { amount, post } = renderBalanceAdjustment(balance)
    await userEvent.click(screen.getByRole('button', { name: mode }))
    fireEvent.change(amount, { target: { value: '1' } })
    expect(amount).toBeInvalid()
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeDisabled()
    fireEvent.keyDown(amount, { key: 'Enter' })
    expect(post).not.toHaveBeenCalled()
    const reverse = mode === 'Add' ? 'Subtract' : 'Add'
    await userEvent.click(screen.getByRole('button', { name: reverse }))
    fireEvent.change(amount, { target: { value: '1' } })
    expect(amount).toBeValid()
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeEnabled()
  }
)

it('never changes the sign or rounds a fractional token to a transfer', async () => {
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true } })
  useSystemConfigStore.getState().setConfig({
    currency: { ...DEFAULT_CURRENCY_CONFIG, quotaDisplayType: 'TOKENS' },
  })
  render(
    <UserQuotaDialog
      open
      userId={2}
      currentQuota={100}
      onOpenChange={vi.fn()}
      onSuccess={vi.fn()}
    />
  )
  const amount = screen.getByRole('spinbutton')
  const confirm = screen.getByRole('button', { name: 'Confirm' })
  for (const mode of ['Add', 'Subtract', 'Override']) {
    await userEvent.click(screen.getByRole('button', { name: mode }))
    for (const value of mode === 'Override' ? ['0.6'] : ['-1', '0', '0.6']) {
      fireEvent.change(amount, { target: { value } })
      expect(amount).toHaveAttribute('aria-invalid', 'true')
      expect(confirm).toBeDisabled()
      fireEvent.keyDown(amount, { key: 'Enter' })
    }
  }
  expect(post).not.toHaveBeenCalled()
  fireEvent.change(amount, { target: { value: '-1' } })
  await userEvent.click(confirm)
  expect(post).toHaveBeenCalledWith(
    '/api/user/manage',
    expect.objectContaining({ mode: 'override', value: -1 })
  )
})

it('requires an explicit zero to clear the balance in override mode', async () => {
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true } })
  render(
    <UserQuotaDialog
      open
      userId={2}
      currentQuota={100}
      onOpenChange={vi.fn()}
      onSuccess={vi.fn()}
    />
  )
  await userEvent.click(screen.getByRole('button', { name: 'Override' }))
  const amount = screen.getByRole('spinbutton')
  fireEvent.keyDown(amount, { key: 'Enter' })
  expect(post).not.toHaveBeenCalled()
  const confirm = screen.getByRole('button', { name: 'Confirm' })
  expect(confirm).toBeDisabled()
  fireEvent.change(amount, { target: { value: '0' } })
  await userEvent.click(confirm)
  expect(post).toHaveBeenCalledWith('/api/user/manage', {
    id: 2,
    action: 'add_quota',
    mode: 'override',
    value: 0,
  })
})
