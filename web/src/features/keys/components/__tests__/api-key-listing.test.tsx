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
import i18next, { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { Toaster, toast } from 'sonner'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import {
  DISABLED_ROW_DESKTOP,
  DISABLED_ROW_MOBILE,
} from '@/components/data-table'
import ru from '@/i18n/locales/ru.json'
import { api } from '@/lib/api'
import { createAppQueryClient } from '@/lib/query-client'
import {
  getServerErrorMessage,
  getServerErrorStatus,
} from '@/lib/server-error-message'
import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import { searchApiKeys } from '../../api'
import { apiKeySchema, type ApiKey } from '../../types'
import { ApiKeyQuotaCell } from '../api-key-quota-cell'
import { useApiKeysColumns } from '../api-keys-columns'
import { ApiKeysProvider } from '../api-keys-provider'
import { ApiKeysTable } from '../api-keys-table'

const now = 1_700_000_000_000
const key = apiKeySchema.parse({
  id: 7,
  name: 'production',
  key: 'demo********1234',
  status: 1,
  remain_quota: 40_000_000,
  used_quota: 60_000_000,
  unlimited_quota: false,
  expired_time: -1,
  created_time: 0,
  accessed_time: 0,
  group: 'default',
  model_limits_enabled: false,
})
const i18n = createInstance()
await i18n.init({
  lng: 'en',
  resources: { en: { translation: {} } },
  initAsync: false,
})
const clients: QueryClient[] = []

function QuotaTable(props: { apiKey: ApiKey }) {
  const columns = useApiKeysColumns(now).filter(
    (column) => column.id === 'quota'
  )
  const table = useReactTable({
    columns,
    data: [props.apiKey],
    getCoreRowModel: getCoreRowModel(),
  })
  return (
    <table>
      <thead>
        {table.getHeaderGroups().map((group) => (
          <tr key={group.id}>
            {group.headers.map((header) => (
              <th key={header.id}>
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

function renderQuota(
  apiKey: ApiKey = key,
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, enabled: false } },
  })
) {
  clients.push(client)
  return render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <QuotaTable apiKey={apiKey} />
      </QueryClientProvider>
    </I18nextProvider>
  )
}

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  localStorage.clear()
  useSystemConfigStore
    .getState()
    .setConfig({ currency: { ...DEFAULT_CURRENCY_CONFIG } })
  vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true, data: {} } })
})
afterEach(() => {
  cleanup()
  toast.dismiss()
  localStorage.clear()
  for (const client of clients.splice(0)) client.clear()
  useSystemConfigStore
    .getState()
    .setConfig({ currency: { ...DEFAULT_CURRENCY_CONFIG } })
})

it('keeps the keys table available when optional group ratios return HTTP 500', async () => {
  const redirect = vi.fn()
  const notify = vi.spyOn(toast, 'error')
  const client = createAppQueryClient(redirect)
  vi.mocked(api.get).mockRejectedValue({ response: { status: 500 } })
  renderQuota(key, client)
  await waitFor(() => {
    expect(client.getQueryState(['user-groups'])?.status).toBe('error')
  })
  expect(api.get).toHaveBeenCalledExactlyOnceWith('/api/user/self/groups')
  expect(redirect).not.toHaveBeenCalled()
  expect(notify).not.toHaveBeenCalled()
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '40')
})

it('shows desktop remaining and used amounts side by side without labels, with the currency only in the header', () => {
  renderQuota()
  expect(
    screen.getByRole('columnheader', { name: 'Key limit ($)' })
  ).toBeInTheDocument()
  const trigger = screen.getByRole('button', {
    name: /Remaining 80; Remaining percentage 40%; Used amount 120/,
  })
  expect(trigger).toHaveTextContent('80120')
  expect(trigger).not.toHaveTextContent(/Remaining|Used amount/)
  expect(
    trigger.querySelector('[data-slot="api-key-quota-values"]')
    // Both amounts keep their full width in the table instead of shrinking
    // to an ellipsis: the column takes the width they need.
  ).toHaveClass('grid-cols-[max-content_max-content]')
  expect(within(trigger).getByText('80')).toHaveClass('text-left')
  expect(within(trigger).getByText('120')).toHaveClass('text-right')
  expect(trigger.parentElement).toHaveClass('w-fit')
  expect(trigger).not.toHaveTextContent('$')
  expect(trigger.querySelector('svg')).toBeNull()
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '40')
})

it.each([
  ['unused', 500000, 0, 100, 'text-success'],
  ['low remaining', 150000, 350000, 30, 'text-warning-text'],
  ['critical remaining', 50000, 450000, 10, 'text-destructive'],
  ['exhausted', 0, 500000, 0, null],
  ['overdrawn', -50000, 500000, 0, null],
  ['zero total', 0, 0, 0, null],
  ['negative total', -500000, 100000, 0, null],
])(
  'renders the %s progress without invalid values or hiding negative balances',
  (_label, remaining, used, percentage, color) => {
    renderQuota({ ...key, remain_quota: remaining, used_quota: used })
    const button = screen.getByRole('button')
    const progress = screen.getByRole('progressbar')
    expect(progress).toHaveAttribute('aria-valuenow', String(percentage))
    if (color) expect(progress).toHaveClass(color)
    if (remaining < 0) {
      expect(
        within(button).getByText(remaining === -500000 ? '-1' : '-0.1')
      ).toHaveClass('text-destructive')
    }
  }
)

it('shows unlimited with cumulative usage and explains it on demand', async () => {
  renderQuota({ ...key, unlimited_quota: true })
  const button = screen.getByRole('button', { name: /No limit/ })
  expect(button).toHaveTextContent('No limit')
  expect(button).toHaveTextContent('No limit120')
  expect(button).not.toHaveTextContent(/Remaining|Used amount/)
  expect(within(button).getByText('No limit')).toHaveClass('text-left')
  expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
  await userEvent.click(button)
  const detail = await screen.findByRole('dialog')
  expect(within(detail).getByText('120')).toBeInTheDocument()
  expect(detail).toHaveTextContent(
    'This API key has no limit. Requests still need money on the balance or an active subscription.'
  )
})

it('keeps small custom-currency amounts exact and shows full values in the detail', async () => {
  useSystemConfigStore.getState().setConfig({
    currency: {
      ...DEFAULT_CURRENCY_CONFIG,
      quotaDisplayType: 'CUSTOM',
      customCurrencySymbol: '🐱',
    },
  })
  renderQuota({ ...key, remain_quota: 1900, used_quota: 1100 })
  expect(
    screen.getByRole('columnheader', { name: 'Key limit (🐱)' })
  ).toBeInTheDocument()
  const button = screen.getByRole('button')
  expect(button).toHaveTextContent('0.0038')
  expect(button).not.toHaveTextContent('🐱')
  await userEvent.click(button)
  const detail = await screen.findByRole('dialog')
  expect(within(detail).getByText('0.0022')).toBeInTheDocument()
  expect(within(detail).getByText('0.006')).toBeInTheDocument()
})

it.each([
  ['disabled', { status: 2 }],
  ['expired status', { status: 3 }],
  ['exhausted status', { status: 4 }],
  ['expired timestamp', { expired_time: now / 1000 - 1 }],
])('renders the %s progress bar in a neutral color', (_label, overrides) => {
  renderQuota({ ...key, ...overrides })
  expect(screen.getByRole('progressbar')).toHaveClass('text-subtle-foreground')
})

it('recalculates the progress when remaining quota is edited', () => {
  const { rerender } = render(
    <I18nextProvider i18n={i18n}>
      <ApiKeyQuotaCell apiKey={key} now={now} />
    </I18nextProvider>
  )
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '40')
  rerender(
    <I18nextProvider i18n={i18n}>
      <ApiKeyQuotaCell
        apiKey={{ ...key, remain_quota: 90_000_000 }}
        now={now}
      />
    </I18nextProvider>
  )
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '60')
  expect(screen.getByText('180')).toBeInTheDocument()
})

it('opens details with the keyboard and restores focus when Escape closes them', async () => {
  renderQuota()
  const user = userEvent.setup()
  const button = screen.getByRole('button')
  act(() => button.focus())
  await user.keyboard('{Enter}')
  const detail = await screen.findByRole('dialog')
  expect(within(detail).getByText('80')).toBeInTheDocument()
  expect(within(detail).getByText('120')).toBeInTheDocument()
  expect(within(detail).getByText('200')).toBeInTheDocument()
  expect(within(detail).getByText('Remaining percentage')).toBeInTheDocument()
  expect(within(detail).getByText('40%')).toBeInTheDocument()
  await user.keyboard('{Escape}')
  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  )
  expect(button).toHaveFocus()
})

it('keeps a long amount within its column while showing the full amount in details', async () => {
  renderQuota({ ...key, remain_quota: 123456789000000, used_quota: 0 })
  const button = screen.getByRole('button')
  expect(button).toHaveClass('w-full', 'min-w-0')
  expect(within(button).getByText('246,913,578')).toHaveClass('truncate')
  await userEvent.click(button)
  expect(
    within(await screen.findByRole('dialog')).getAllByText('246,913,578')
  ).toHaveLength(2)
})

function KeysPage() {
  return (
    <ApiKeysProvider>
      <ApiKeysTable />
      <Toaster />
    </ApiKeysProvider>
  )
}

async function renderKeysPage(
  status = 1,
  overrides: Partial<ApiKey> = {},
  total = 1
) {
  let currentKey = { ...key, status, ...overrides }
  vi.mocked(api.get).mockImplementation(async (url) => {
    if (url.startsWith('/api/token/')) {
      return {
        data: { success: true, data: { items: [currentKey], total } },
      }
    }
    return { data: { success: true, data: { default: { ratio: 1 } } } }
  })
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: { key: 'fake-key-for-test-only' } },
  })
  const put = vi.spyOn(api, 'put').mockImplementation(async (_url, data) => {
    const update = data as { id: number; status: number }
    currentKey = { ...currentKey, status: update.status }
    return { data: { success: true, data: currentKey } }
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  client.setQueryData(['status'], {})
  clients.push(client)
  const root = createRootRoute()
  const auth = createRoute({ getParentRoute: () => root, id: '_authenticated' })
  const beforeLoad = vi.fn<() => void | Promise<void>>()
  const keysRoute = createRoute({
    beforeLoad,
    getParentRoute: () => auth,
    path: 'keys/',
    component: KeysPage,
  })
  const router = createRouter({
    routeTree: root.addChildren([auth.addChildren([keysRoute])]),
    history: createMemoryHistory({ initialEntries: ['/keys/'] }),
  })
  await router.load()
  render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nextProvider>
  )
  await screen.findByText(currentKey.name)
  return { post, put, router, client, beforeLoad }
}

it('combines creation and last use while keeping expiry, models and IP restrictions separate', async () => {
  await renderKeysPage()
  for (const name of ['Name', 'API Key', 'Group', 'Models', 'IP Restriction']) {
    expect(screen.getByRole('columnheader', { name })).toBeInTheDocument()
  }
  expect(screen.getByRole('columnheader', { name: 'Time' })).toBeInTheDocument()
  expect(
    screen.getByRole('columnheader', { name: 'Expires' })
  ).toBeInTheDocument()
  const timeCell = screen.getByRole('cell', { name: /Created.*Last Used/ })
  expect(within(timeCell).getByText('Last Used')).toBeInTheDocument()
  const quotaHeader = screen.getByRole('columnheader', {
    name: 'Key limit ($)',
  })
  const quotaTrigger = screen.getByRole('button', {
    name: /Remaining 80; Remaining percentage 40%; Used amount 120/,
  })
  expect(quotaHeader).not.toHaveClass('pr-8')
  expect(quotaTrigger.closest('td')).not.toHaveClass('pr-8')
})

it('restores dates hidden by the old default and preserves unrelated column preferences', async () => {
  localStorage.setItem(
    'api-keys:column-visibility',
    JSON.stringify({
      created_time: false,
      accessed_time: false,
      expired_time: false,
      model_limits: false,
    })
  )
  await renderKeysPage()
  expect(screen.getByRole('columnheader', { name: 'Time' })).toBeInTheDocument()
  expect(
    screen.getByRole('columnheader', { name: 'Expires' })
  ).toBeInTheDocument()
  expect(
    screen.queryByRole('columnheader', { name: 'Models' })
  ).not.toBeInTheDocument()
})

it.each([
  [1, 'Disable', 2, 'Disabled'],
  [2, 'Enable', 1, 'Enabled'],
])(
  'keeps status %s toggling at its original row button without fetching a full key',
  async (status, action, nextStatus, nextLabel) => {
    const { post, put } = await renderKeysPage(status)
    const user = userEvent.setup()
    const button = screen.getByRole('button', { name: action })
    act(() => button.focus())
    await user.keyboard('{Enter}')
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith('/api/token/?status_only=true', {
        id: 7,
        status: nextStatus,
      })
    )
    await screen.findByText(nextLabel)
    expect(post).not.toHaveBeenCalled()
  }
)

it('never offers a masked key as its full value and waits for an explicit retry', async () => {
  const { post } = await renderKeysPage()
  const user = userEvent.setup()
  post.mockResolvedValueOnce({
    data: { success: false, message: 'Unavailable' },
  })
  await user.click(screen.getByText('sk-demo…1234'))
  const details = await screen.findByRole('dialog')
  const retry = await within(details).findByRole('button', { name: 'Retry' })
  expect(within(details).queryByRole('textbox')).not.toBeInTheDocument()
  expect(post).toHaveBeenCalledTimes(1)
  await user.click(retry)
  expect(
    await within(details).findByRole('textbox', { name: 'Full API Key' })
  ).toHaveValue('sk-fake-key-for-test-only')
  expect(post).toHaveBeenCalledTimes(2)
  expect(post).toHaveBeenLastCalledWith('/api/token/7/key')
})

it('names the icon-only copy button and copies the full key', async () => {
  const { post } = await renderKeysPage()
  const user = userEvent.setup()

  await user.click(screen.getByRole('button', { name: 'Copy API key' }))

  expect(post).toHaveBeenCalledTimes(1)
  expect(
    await screen.findByRole('button', { name: 'Copied!' })
  ).toBeInTheDocument()
  expect(await navigator.clipboard.readText()).toBe('sk-fake-key-for-test-only')
})

it('keeps expired status when the server refuses reactivation', async () => {
  const { put, post } = await renderKeysPage(3)
  put.mockResolvedValue({ data: { success: false, message: 'Token expired' } })
  await userEvent.click(screen.getByRole('button', { name: 'Enable' }))
  await screen.findByText('Token expired')
  expect(screen.getByText('Expired')).toBeInTheDocument()
  expect(screen.queryByText('Enabled')).not.toBeInTheDocument()
  expect(post).not.toHaveBeenCalled()
})

// The list can receive an enabled key that has expired or has no quota left.
const HOUR_SECONDS = 3600
const anHourAgo = () => Math.floor(Date.now() / 1000) - HOUR_SECONDS

it.each([
  {
    condition: 'past its expiry',
    overrides: { expired_time: anHourAgo() },
    label: 'Expired',
  },
  {
    condition: 'with no quota left',
    overrides: { remain_quota: 0 },
    label: 'Exhausted',
  },
])(
  'shows a key stored as enabled but $condition as $label, dimmed, and still lets it be disabled',
  async ({ overrides, label }) => {
    await renderKeysPage(1, overrides)

    const row = screen.getByRole('row', { name: /production/ })
    expect(within(row).getByText(label)).toBeInTheDocument()
    expect(within(row).queryByText('Enabled')).not.toBeInTheDocument()
    expect(row).toHaveClass(...DISABLED_ROW_DESKTOP.split(' '))
    expect(within(row).getByRole('button', { name: 'Disable' })).toBeVisible()
  }
)

it('shows a key that expires while the page is open as expired at the next clock tick', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  try {
    await renderKeysPage(1, {
      expired_time: Math.floor(Date.now() / 1000) + 10,
    })
    const row = screen.getByRole('row', { name: /production/ })
    expect(within(row).getByText('Enabled')).toBeInTheDocument()

    // The page reads the clock every 30 seconds.
    act(() => vi.advanceTimersByTime(30_000))

    expect(within(row).getByText('Expired')).toBeInTheDocument()
    expect(row).toHaveClass(...DISABLED_ROW_DESKTOP.split(' '))
  } finally {
    vi.useRealTimers()
  }
})

it('keeps keyboard focus and the row menu while key timestamps refresh', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  try {
    const user = userEvent.setup()
    const { post } = await renderKeysPage()
    const row = within(screen.getByRole('row', { name: /production/ }))
    const tick = () => act(() => vi.advanceTimersByTime(30_000))

    const select = row.getByRole('checkbox', { name: 'Select row' })
    act(() => select.focus())
    tick()
    expect(row.getByRole('checkbox', { name: 'Select row' })).toHaveFocus()

    const copy = row.getByRole('button', { name: 'Copy API key' })
    act(() => copy.focus())
    tick()
    expect(row.getByRole('button', { name: 'Copy API key' })).toHaveFocus()

    const limit = row.getByRole('button', { name: /Remaining percentage/ })
    await user.click(limit)
    expect(await screen.findByRole('dialog')).toBeVisible()
    tick()
    expect(screen.getByRole('dialog')).toHaveTextContent('Total limit')
    await user.keyboard('{Escape}')
    await waitFor(() => expect(limit).toHaveFocus())

    await user.click(row.getByRole('button', { name: 'Open menu' }))
    expect(await screen.findByRole('menu')).toBeVisible()
    tick()
    expect(screen.getByRole('menuitem', { name: 'Copy Key' })).toBeVisible()
    expect(post).not.toHaveBeenCalled()
    await user.keyboard('{Escape}')
    await waitFor(() =>
      expect(row.getByRole('button', { name: 'Open menu' })).toHaveFocus()
    )
  } finally {
    vi.useRealTimers()
  }
})

it('keeps an unlimited key with no quota left enabled', async () => {
  await renderKeysPage(1, { unlimited_quota: true, remain_quota: 0 })

  const row = screen.getByRole('row', { name: /production/ })
  expect(within(row).getByText('Enabled')).toBeInTheDocument()
  expect(row).not.toHaveClass(...DISABLED_ROW_DESKTOP.split(' '))
})

it('asks the server for the keys of the chosen status, so keys on later pages are found', async () => {
  await renderKeysPage(1, { expired_time: anHourAgo() })
  // The server matches the status as a request would find the key now: this
  // key is stored as enabled but past its expiry.
  vi.mocked(api.get).mockImplementation(async (url) => {
    const status = new URL(url, 'http://localhost').searchParams.get('status')
    const items = status === '1' ? [] : [{ ...key, expired_time: anHourAgo() }]
    return { data: { success: true, data: { items, total: items.length } } }
  })
  const user = userEvent.setup()

  await user.click(screen.getByRole('button', { name: /^Status/ }))
  await user.click(await screen.findByRole('option', { name: 'Enabled' }))
  await waitFor(() =>
    expect(
      screen.queryByRole('row', { name: /production/ })
    ).not.toBeInTheDocument()
  )
  expect(api.get).toHaveBeenLastCalledWith('/api/token/?p=1&size=20&status=1')
  expect(screen.getByRole('option', { name: 'Enabled' })).toHaveAttribute(
    'aria-checked',
    'true'
  )

  await user.click(screen.getByRole('option', { name: 'Expired' }))
  expect(
    await screen.findByRole('row', { name: /production/ })
  ).toBeInTheDocument()
  expect(api.get).toHaveBeenLastCalledWith('/api/token/?p=1&size=20&status=3')
  expect(screen.getByRole('option', { name: 'Expired' })).toHaveAttribute(
    'aria-checked',
    'true'
  )
  expect(screen.getByRole('option', { name: 'Enabled' })).toHaveAttribute(
    'aria-checked',
    'false'
  )
})

it('deletes only the keys confirmed at open, even after a refresh and retry', async () => {
  const { client, post } = await renderKeysPage()
  const staging = { ...key, id: 8, name: 'staging' }
  const user = userEvent.setup()
  const showOnly = async (item: ApiKey) => {
    vi.mocked(api.get).mockResolvedValue({
      data: { success: true, data: { items: [item], total: 1 } },
    })
    await act(() => client.refetchQueries({ queryKey: ['keys'] }))
    await screen.findByText(item.name)
  }

  await user.click(screen.getByRole('checkbox', { name: 'Select row' }))
  await showOnly(staging)
  await user.click(screen.getByRole('checkbox', { name: 'Select row' }))
  await user.click(
    screen.getByRole('button', { name: 'Delete selected API keys' })
  )
  const dialog = await screen.findByRole('alertdialog')
  await showOnly(key)
  const remove = within(dialog).getByRole('button', { name: 'Delete' })
  const success = vi.spyOn(toast, 'success')
  post
    .mockResolvedValueOnce({ data: { success: false, message: 'Unavailable' } })
    .mockResolvedValueOnce({ data: { success: true, data: 0 } })
  await user.click(remove)
  expect(post).toHaveBeenLastCalledWith('/api/token/batch', { ids: [8] })
  expect(dialog).toHaveTextContent('staging')
  expect(dialog).not.toHaveTextContent(staging.key)
  await user.click(remove)
  await waitFor(() => expect(dialog).not.toBeInTheDocument())
  expect(post).toHaveBeenCalledTimes(2)
  expect(post.mock.calls[1]).toEqual(post.mock.calls[0])
  expect(success).toHaveBeenCalledWith('Successfully deleted 0 API key(s)')
  expect(screen.getByRole('checkbox', { name: 'Select row' })).toBeChecked()
})

it('keeps a selection on the key that was picked when the status filter shows other keys', async () => {
  await renderKeysPage()
  const staging = { ...key, id: 8, name: 'staging', status: 2 }
  vi.mocked(api.get).mockImplementation(async (url) => {
    const status = new URL(url, 'http://localhost').searchParams.get('status')
    const items = status === '2' ? [staging] : [key]
    return { data: { success: true, data: { items, total: 1 } } }
  })
  const user = userEvent.setup()
  const production = screen.getByRole('row', { name: /production/ })
  await user.click(
    within(production).getByRole('checkbox', { name: 'Select row' })
  )

  await user.click(screen.getByRole('button', { name: /^Status/ }))
  await user.click(await screen.findByRole('option', { name: 'Disabled' }))

  const stagingRow = await screen.findByRole('row', { name: /staging/ })
  expect(
    within(stagingRow).getByRole('checkbox', { name: 'Select row' })
  ).not.toBeChecked()
})

it.each([true, false])(
  'fetches a full key only on explicit copy and honors permission success=%s',
  async (success) => {
    const user = userEvent.setup()
    const { post } = await renderKeysPage()
    post.mockResolvedValue(
      success
        ? { data: { success: true, data: { key: 'fake-key-for-test-only' } } }
        : { data: { success: false, message: 'Verification required' } }
    )
    const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    await user.click(screen.getByRole('button', { name: 'Open menu' }))
    expect(post).not.toHaveBeenCalled()
    await user.click(screen.getByRole('menuitem', { name: 'Copy Key' }))
    await waitFor(() => expect(post).toHaveBeenCalledWith('/api/token/7/key'))
    if (success) {
      await waitFor(() =>
        expect(copy).toHaveBeenCalledWith('sk-fake-key-for-test-only')
      )
    } else {
      await screen.findByText('Verification required')
      expect(copy).not.toHaveBeenCalled()
    }
  }
)

it('selects keys on a phone without revealing secrets or submitting on cancel', async (ctx) => {
  vi.stubGlobal('innerWidth', 320)
  ctx.onTestFinished(() => {
    vi.unstubAllGlobals()
  })
  const { post } = await renderKeysPage()
  const user = userEvent.setup()
  await user.click(screen.getByRole('checkbox', { name: 'Select all' }))
  expect(screen.getByRole('checkbox', { name: 'Select row' })).toBeChecked()
  expect(
    screen.getByRole('button', { name: 'Copy selected keys' })
  ).toBeVisible()
  await user.click(
    screen.getByRole('button', { name: 'Delete selected API keys' })
  )
  const dialog = await screen.findByRole('alertdialog')
  expect(dialog).toHaveTextContent(key.name)
  expect(dialog).not.toHaveTextContent(key.key)
  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  await user.click(screen.getByRole('button', { name: 'Clear selection' }))
  expect(
    screen.queryByRole('button', { name: 'Copy selected keys' })
  ).toBeNull()
  expect(post).not.toHaveBeenCalled()
})

it('keeps full mobile information without group or quota section headings', async () => {
  const matchMedia = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...matchMedia(query),
    matches: query.includes('max-width'),
  }))
  i18n.addResourceBundle('ru', 'translation', ru.translation)
  await i18n.changeLanguage('ru')
  try {
    await renderKeysPage()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: ru.translation.Columns })
    ).not.toBeInTheDocument()
    expect(screen.queryByText('Квота ($)')).not.toBeInTheDocument()
    expect(screen.getByText('($)')).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /Остаток 80;/ })
    ).toBeInTheDocument()
    expect(screen.getByText('80')).toBeInTheDocument()
    expect(screen.getByText('120')).toBeInTheDocument()
    expect(screen.getByText(ru.translation['Created'])).toBeInTheDocument()
    expect(screen.getByText(ru.translation['Last Used'])).toBeInTheDocument()
    expect(screen.getByText(ru.translation['Expires'])).toBeInTheDocument()
    expect(
      screen.queryByText(ru.translation['Group'], { exact: true })
    ).not.toBeInTheDocument()
    expect(screen.getByText(ru.translation['Main group'])).toBeInTheDocument()
    expect(screen.getByText('1x')).toBeInTheDocument()
    expect(screen.getByText(ru.translation['Models'])).toBeInTheDocument()
    expect(
      screen.getByText(ru.translation['IP Restriction'])
    ).toBeInTheDocument()
  } finally {
    await i18n.changeLanguage('en')
  }
})

it('shows a key stored as enabled but with no quota left as exhausted on its phone card, dimmed', async () => {
  const matchMedia = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...matchMedia(query),
    matches: query.includes('max-width'),
  }))
  await renderKeysPage(1, { remain_quota: 0 })

  const card = screen.getByText('production').closest('div.rounded-xl')
  if (!(card instanceof HTMLElement)) throw new Error('no card for the key')
  expect(within(card).getByText('Exhausted')).toBeInTheDocument()
  expect(card).toHaveClass(...DISABLED_ROW_MOBILE.split(' '))
  expect(within(card).getByRole('button', { name: 'Disable' })).toBeVisible()
})

it('keeps mobile quota readable and opens complete model and IP restrictions by tapping', async () => {
  const matchMedia = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...matchMedia(query),
    matches: query.includes('max-width'),
  }))
  await renderKeysPage(1, {
    name: 'production-with-a-long-key-name',
    used_quota: 2245080000,
    unlimited_quota: true,
    model_limits_enabled: true,
    model_limits: 'model-alpha,model-beta-with-a-long-name',
    allow_ips: '192.0.2.1\n2001:db8::1',
  })
  const quota = screen.getByRole('button', {
    name: /No limit; Used amount 4,490.16/,
  })
  expect(quota).toHaveTextContent('Remaining($)No limitUsed amount4,490.16')
  expect(quota.parentElement).toHaveClass('w-full')
  expect(quota.parentElement).not.toHaveClass('max-w-45')
  expect(quota.querySelector('[data-slot="api-key-quota-values"]')).toHaveClass(
    'grid-cols-[auto_minmax(0,1fr)]'
  )
  expect(within(quota).getByText('No limit')).toHaveClass(
    'text-right',
    'text-sm',
    'font-normal'
  )
  expect(within(quota).getByText('4,490.16')).toHaveClass(
    'tabular-nums',
    'text-sm',
    'font-normal',
    'text-right'
  )
  await userEvent.click(screen.getByRole('button', { name: /Models: 2 model/ }))
  let details = await screen.findByRole('dialog')
  expect(within(details).getByText('model-alpha')).toBeVisible()
  expect(within(details).getByText('model-beta-with-a-long-name')).toBeVisible()
  await userEvent.keyboard('{Escape}')
  await userEvent.click(
    screen.getByRole('button', { name: /IP Restriction: 2 IP/ })
  )
  details = await screen.findByRole('dialog')
  expect(within(details).getByText('192.0.2.1')).toBeVisible()
  expect(within(details).getByText('2001:db8::1')).toBeVisible()
})

it('shows a retryable error instead of an empty list when keys cannot be loaded', async () => {
  let failing = true
  vi.mocked(api.get).mockImplementation(async (url) => {
    if (url.startsWith('/api/token/')) {
      if (failing) throw new Error('Network Error')
      return { data: { success: true, data: { items: [key], total: 1 } } }
    }
    return { data: { success: true, data: { default: { ratio: 1 } } } }
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  client.setQueryData(['status'], {})
  clients.push(client)
  const root = createRootRoute()
  const auth = createRoute({ getParentRoute: () => root, id: '_authenticated' })
  const keysRoute = createRoute({
    getParentRoute: () => auth,
    path: 'keys/',
    component: KeysPage,
  })
  const router = createRouter({
    routeTree: root.addChildren([auth.addChildren([keysRoute])]),
    history: createMemoryHistory({ initialEntries: ['/keys/'] }),
  })
  await router.load()
  render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nextProvider>
  )

  const retry = await screen.findByRole(
    'button',
    { name: 'Retry' },
    { timeout: 5000 }
  )
  expect(screen.queryByText('No API Keys Found')).not.toBeInTheDocument()
  failing = false
  await userEvent.click(retry)
  expect(await screen.findByText(key.name)).toBeVisible()
})

it('cancels a pending API key search when Reset clears the status', async () => {
  const { router } = await renderKeysPage()
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: /^Status/ }))
  await user.click(await screen.findByRole('option', { name: 'Enabled' }))
  await user.keyboard('{Escape}')
  const reset = await screen.findByRole('button', { name: 'Reset' })
  const field = screen.getByRole('textbox', { name: 'Search by API key' })
  vi.useFakeTimers()
  try {
    fireEvent.change(field, { target: { value: 'example' } })
    fireEvent.click(reset)
    await act(() => vi.advanceTimersByTimeAsync(1000))
    expect(field).toHaveValue('')
    expect(router.state.location.search).not.toHaveProperty('token')
    expect(api.get).not.toHaveBeenCalledWith(expect.stringContaining('example'))
    expect(api.post).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})

async function openSecondPage() {
  const state = await renderKeysPage(1, {}, 21)
  vi.mocked(api.get).mockImplementation(async (url) => {
    const params = new URL(url, 'http://localhost').searchParams
    const filtered = params.has('keyword') || params.has('token')
    const pageTwo = params.get('p') === '2'
    const unfilteredName = pageTwo ? 'other' : key.name
    const name = filtered ? 'alpha' : unfilteredName
    const items = filtered && pageTwo ? [] : [{ ...key, name }]
    return {
      data: { success: true, data: { items, total: filtered ? 1 : 21 } },
    }
  })
  state.post.mockResolvedValue({
    data: {
      success: true,
      data: { items: [{ ...key, name: 'alpha' }], total: 1 },
    },
  })
  await act(async () => state.router.history.push('/keys/?page=2'))
  await screen.findByText('other')
  return state
}

it.each(['Search by name', 'Search by API key'])(
  'requests only page one when changing %s on a later page',
  async (name) => {
    const { beforeLoad, post, router, client } = await openSecondPage()
    // Keep the old URL active while the router loads the new search.
    let finishNavigation!: () => void
    const pending = new Promise<void>((resolve) => {
      finishNavigation = resolve
    })
    beforeLoad.mockClear().mockReturnValueOnce(pending)
    vi.mocked(api.get).mockClear()
    const input = screen.getByRole('textbox', { name })
    fireEvent.change(input, { target: { value: 'alpha' } })
    await waitFor(() => expect(beforeLoad).toHaveBeenCalled())
    finishNavigation()
    await screen.findByText('alpha', {}, { timeout: 3000 })
    const searches = [
      ...vi.mocked(api.get).mock.calls,
      ...post.mock.calls,
    ].filter(([url]) => url.startsWith('/api/token/search?'))
    expect(searches).toHaveLength(1)
    expect(
      new URL(searches[0][0], 'http://localhost').searchParams.get('p')
    ).toBe('1')
    if (name === 'Search by API key') {
      expect(post.mock.calls[0][1]).toEqual({ token: 'alpha' })
      expect(searches[0][0]).not.toContain('alpha')
      expect(JSON.stringify(router.history.location)).not.toContain('alpha')
      expect(
        JSON.stringify(
          client
            .getQueryCache()
            .getAll()
            .map((q) => q.queryKey)
        )
      ).not.toContain('alpha')
      fireEvent.click(screen.getByRole('button', { name: 'Reset' }))
      await waitFor(() => expect(input).toHaveValue(''))
      await act(async () => router.history.back())
      await screen.findByText('other')
      expect(input).toHaveValue('')
      expect(post).toHaveBeenCalledTimes(1)
    } else {
      expect(post).not.toHaveBeenCalled()
    }
  }
)

it('restores the previous page after a narrower search even when that page must be fetched again', async () => {
  const { router, client } = await openSecondPage()
  const input = screen.getByRole('textbox', { name: 'Search by name' })
  fireEvent.change(input, { target: { value: 'alpha' } })
  await screen.findByText('alpha', {}, { timeout: 3000 })
  client.removeQueries({ queryKey: ['keys'], type: 'inactive' })
  await act(async () => router.history.back())
  expect(await screen.findByText('other')).toBeInTheDocument()
  expect(input).toHaveValue('')
  expect(router.state.location.search).toMatchObject({ page: 2 })
  await act(async () => router.history.forward())
  expect(await screen.findByText('alpha')).toBeInTheDocument()
  expect(input).toHaveValue('alpha')
})

it('keeps a status change that is still navigating when a key search commits', async () => {
  const { beforeLoad, router, post } = await renderKeysPage()
  post.mockResolvedValue({
    data: { success: true, data: { items: [key], total: 1 } },
  })
  const input = screen.getByRole('textbox', { name: 'Search by API key' })
  const user = userEvent.setup()
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  beforeLoad.mockClear().mockReturnValueOnce(pending)
  await user.click(screen.getByRole('button', { name: /^Status/ }))
  await user.click(await screen.findByRole('option', { name: 'Enabled' }))
  await user.keyboard('{Escape}')
  await waitFor(() => expect(beforeLoad).toHaveBeenCalled())
  try {
    fireEvent.change(input, { target: { value: 'example' } })
    await waitFor(() => expect(beforeLoad).toHaveBeenCalledTimes(2))
  } finally {
    release()
  }
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
  expect(router.state.location.search).toMatchObject({ status: ['1'] })
  expect(router.state.location.href).not.toContain('example')
  expect(post.mock.calls[0].slice(0, 2)).toEqual([
    '/api/token/search?p=1&size=20&status=1',
    { token: 'example' },
  ])
})

it('keeps the last masked key visible until a private status search finishes', async () => {
  const { post } = await renderKeysPage()
  const user = userEvent.setup()
  const match = { ...key, name: 'private match' }
  post.mockResolvedValueOnce({
    data: { success: true, data: { items: [match], total: 1 } },
  })
  fireEvent.change(screen.getByRole('textbox', { name: 'Search by API key' }), {
    target: { value: 'private-filter' },
  })
  await screen.findByText(match.name, {}, { timeout: 3000 })

  let finish!: () => void
  const pending = new Promise<void>((resolve) => {
    finish = resolve
  })
  post.mockImplementationOnce(async () => {
    await pending
    return { data: { success: true, data: { items: [], total: 0 } } }
  })
  try {
    await user.click(screen.getByRole('button', { name: /^Status/ }))
    await user.click(await screen.findByRole('option', { name: 'Disabled' }))
    await user.keyboard('{Escape}')
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2))
    expect(post.mock.calls[1][0]).toBe('/api/token/search?p=1&size=20&status=2')
    expect(screen.getByText(match.name)).toBeVisible()
  } finally {
    finish()
  }
  await waitFor(() =>
    expect(screen.queryByText(match.name)).not.toBeInTheDocument()
  )
})

it('keeps the wait time but discards the private search request on HTTP 429', async () => {
  const translate = vi.spyOn(i18next, 't').mockImplementation(i18n.t.bind(i18n))
  try {
    vi.spyOn(api, 'post').mockRejectedValue({
      response: { status: 429, headers: { 'retry-after': '17' } },
      config: { data: { token: 'private-filter' } },
    })
    const error: unknown = await searchApiKeys({
      token: 'private-filter',
    }).catch((cause: unknown) => cause)
    expect(getServerErrorStatus(error)).toBe(429)
    expect(getServerErrorMessage(error)).toContain('17')
    expect(JSON.stringify(error)).not.toContain('private-filter')
    expect(error).not.toHaveProperty('cause')
  } finally {
    translate.mockRestore()
  }
})

it('distinguishes a one-unit remaining limit from its two-unit total', async () => {
  renderQuota({ ...key, remain_quota: 1, used_quota: 1 })
  await userEvent.click(
    screen.getByRole('button', { name: /Remaining 0.000002/ })
  )
  const detail = await screen.findByRole('dialog')
  expect(within(detail).getAllByText('0.000002')).toHaveLength(2)
  expect(within(detail).getByText('0.000004')).toBeVisible()
})
