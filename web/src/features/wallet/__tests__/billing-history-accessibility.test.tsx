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
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { I18nextProvider, initReactI18next } from 'react-i18next'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { BillingHistoryDialog } from '@/features/wallet/components/dialogs/billing-history-dialog'
import { formatOrderPayment } from '@/features/wallet/lib/billing'
import { toIntlLocale } from '@/i18n/languages'
import en from '@/i18n/locales/en.json'
import ru from '@/i18n/locales/ru.json'
import { api } from '@/lib/api'
import { formatUSD } from '@/lib/currency'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'
import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

const PAGE_SIZE = 10
const TOTAL_RECORDS = 25

const i18n = createInstance()

beforeEach(async () => {
  await i18n.use(initReactI18next).init({
    lng: 'en',
    fallbackLng: false,
    nsSeparator: false,
    resources: { en, ru },
    interpolation: { escapeValue: false },
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  useAuthStore.getState().auth.setUser(null)
})

function billingPage(page: number, total = TOTAL_RECORDS) {
  const first = (page - 1) * PAGE_SIZE
  const count = Math.min(PAGE_SIZE, total - first)
  return {
    data: {
      success: true,
      data: {
        total,
        items: Array.from({ length: count }, (_, index) => ({
          id: first + index,
          status: 'success',
          amount: 10,
          money: 10,
          trade_no: `order-${first + index}`,
          payment_method: 'stripe',
          create_time: 1,
        })),
      },
    },
  }
}

function dialog(open: boolean) {
  return (
    <I18nextProvider i18n={i18n}>
      <BillingHistoryDialog open={open} onOpenChange={vi.fn()} />
    </I18nextProvider>
  )
}

function renderDialog() {
  return render(dialog(true))
}

it('reads only when opened and distinguishes a failed history lookup from an empty history', async () => {
  const request = vi
    .spyOn(api, 'get')
    .mockResolvedValueOnce({
      data: { success: false, message: 'Temporary failure' },
    })
    .mockResolvedValueOnce(billingPage(1))
    .mockResolvedValueOnce(billingPage(1, 0))
  const { rerender } = render(dialog(false))
  expect(request).not.toHaveBeenCalled()
  rerender(dialog(true))
  expect(
    await screen.findByText('Failed to load billing history')
  ).toBeVisible()
  expect(screen.queryByText('No billing records found')).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
  expect(await screen.findByText('order-0')).toBeVisible()
  rerender(dialog(false))
  rerender(dialog(true))
  expect(await screen.findByText('No billing records found')).toBeVisible()
  expect(request).toHaveBeenCalledTimes(3)
  for (const [url] of request.mock.calls) {
    expect(new URL(url, 'http://localhost').searchParams.get('p')).toBe('1')
  }
})

it('lets an administrator check only their own pending Platega payment', async () => {
  useAuthStore
    .getState()
    .auth.setUser({ id: 8, username: 'operator', role: ROLE.ADMIN })
  const pending = billingPage(1, 2)
  pending.data.data.items.forEach((row, i) => {
    Object.assign(row, {
      status: 'pending',
      user_id: 7 + i,
      payment_method: 'platega',
      payment_provider: 'platega',
    })
  })
  vi.spyOn(api, 'get').mockResolvedValue(pending)
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: { status: 'pending' } },
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      {dialog(true)}
    </QueryClientProvider>
  )
  const verify = await screen.findByRole('button', { name: 'Check payment' })
  expect(
    screen.getByText('User ID: 7').closest('[data-slot=status-badge]')
  ).toHaveClass('col-span-full')
  expect(screen.queryByRole('button', { name: 'Complete Order' })).toBeNull()
  await userEvent.click(verify)
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/api/user/platega/check', {
      trade_no: 'order-1',
    })
  )
  expect(post).toHaveBeenCalledTimes(1)
})

it('refreshes visible Platega history automatically and stops on close or settlement', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  try {
    const client = new QueryClient()
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    const visibility = vi.spyOn(document, 'visibilityState', 'get')
    const pending = billingPage(1, 1)
    Object.assign(pending.data.data.items[0], {
      status: 'pending',
      payment_provider: 'platega',
      payment_method: 'platega',
    })
    const disputed = structuredClone(pending)
    disputed.data.data.items[0].status = 'disputed'
    const settled = structuredClone(pending)
    settled.data.data.items[0].status = 'success'
    const history = vi.spyOn(api, 'get').mockResolvedValue(pending)
    const payment = vi.spyOn(api, 'post')
    const { rerender } = render(dialog(true), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    })
    await screen.findByText('Pending')
    const url = history.mock.calls[0][0]
    expect(url).toMatch(/^\/api\/user\/topup\/self\?/)
    visibility.mockReturnValue('hidden')
    await act(() => vi.advanceTimersByTimeAsync(30_000))
    expect(history).toHaveBeenCalledTimes(1)
    visibility.mockReturnValue('visible')
    await act(() => vi.advanceTimersByTimeAsync(30_000))
    expect(history).toHaveBeenCalledTimes(2)
    expect(invalidate).not.toHaveBeenCalled()
    history.mockResolvedValueOnce({ data: { success: false } })
    await act(() => vi.advanceTimersByTimeAsync(30_000))
    expect(screen.getByText('Pending')).toBeVisible()
    expect(screen.queryByText('Failed to load billing history')).toBeNull()
    history.mockResolvedValue(disputed)
    await act(() => vi.advanceTimersByTimeAsync(30_000))
    const badge = screen.getByText('Payment under review')
    expect(badge.closest('[aria-describedby]')).toHaveAccessibleDescription(
      'We’re checking this payment automatically. Please don’t pay again.'
    )
    expect(invalidate).toHaveBeenCalledExactlyOnceWith({
      queryKey: ['user', 'self'],
    })
    rerender(dialog(false))
    await act(() => vi.advanceTimersByTimeAsync(60_000))
    expect(history).toHaveBeenCalledTimes(4)
    rerender(dialog(true))
    await screen.findByText('Payment under review')
    history.mockResolvedValue(settled)
    await act(() => vi.advanceTimersByTimeAsync(30_000))
    expect(screen.getByText('Success')).toBeVisible()
    expect(screen.queryByText(/checking this payment automatically/)).toBeNull()
    expect(invalidate).toHaveBeenCalledTimes(2)
    await act(() => vi.advanceTimersByTimeAsync(60_000))
    expect(history.mock.calls.map(([path]) => path)).toEqual(Array(6).fill(url))
    expect(payment).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})

it('refreshes the wallet once when a Platega payment settled while history was closed', async () => {
  const client = new QueryClient()
  const invalidate = vi.spyOn(client, 'invalidateQueries')
  const pending = billingPage(1, 1)
  Object.assign(pending.data.data.items[0], {
    status: 'pending',
    payment_method: 'platega',
    payment_provider: 'platega',
  })
  const settled = structuredClone(pending)
  settled.data.data.items[0].status = 'success'
  const history = vi
    .spyOn(api, 'get')
    .mockResolvedValueOnce(pending)
    .mockResolvedValue(settled)
  const { rerender } = render(dialog(true), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  })
  await screen.findByText('Pending')
  expect(invalidate).not.toHaveBeenCalled()
  rerender(dialog(false))
  rerender(dialog(true))
  await screen.findByText('Success')
  expect(invalidate).toHaveBeenCalledExactlyOnceWith({
    queryKey: ['user', 'self'],
  })
  rerender(dialog(false))
  rerender(dialog(true))
  await waitFor(() => expect(history).toHaveBeenCalledTimes(3))
  expect(invalidate).toHaveBeenCalledTimes(1)
})

it('refreshes the selected admin page and search without changing the operator’s balance cache for another buyer', async () => {
  useAuthStore.getState().auth.setUser({
    id: 8,
    username: 'operator',
    role: ROLE.ADMIN,
  })
  const client = new QueryClient()
  const invalidate = vi.spyOn(client, 'invalidateQueries')
  const second = billingPage(2, 11)
  Object.assign(second.data.data.items[0], {
    user_id: 7,
    status: 'pending',
    payment_method: 'platega',
    payment_provider: 'platega',
  })
  const history = vi
    .spyOn(api, 'get')
    .mockImplementation(async (url: string) =>
      new URL(url, 'http://localhost').searchParams.get('p') === '2'
        ? second
        : billingPage(1, 11)
    )
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  try {
    render(
      <QueryClientProvider client={client}>{dialog(true)}</QueryClientProvider>
    )
    await screen.findByText('order-0')
    await userEvent.type(screen.getByRole('textbox'), 'order')
    await waitFor(() =>
      expect(history).toHaveBeenLastCalledWith(
        expect.stringContaining('keyword=order')
      )
    )
    await userEvent.click(
      screen.getByRole('button', { name: 'Go to next page' })
    )
    await screen.findByText('order-10')
    const settled = structuredClone(second)
    settled.data.data.items[0].status = 'success'
    history.mockResolvedValueOnce(settled)
    await act(() => vi.advanceTimersByTimeAsync(30_000))
    expect(screen.getByText('Success')).toBeVisible()
    expect(history.mock.calls.slice(-2)).toEqual([
      ['/api/user/topup?p=2&page_size=10&keyword=order'],
      ['/api/user/topup?p=2&page_size=10&keyword=order'],
    ])
    expect(invalidate).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})

it('does not expose administrator orders while personal history is loading', async () => {
  const user = { id: 1, username: 'history' }
  useAuthStore.getState().auth.setUser({ ...user, role: ROLE.ADMIN })
  let resolveSelf!: (data: ReturnType<typeof billingPage>) => void
  const request = vi
    .spyOn(api, 'get')
    .mockResolvedValueOnce(billingPage(1))
    .mockReturnValueOnce(
      new Promise((resolve) => {
        resolveSelf = resolve
      })
    )
  const { rerender } = renderDialog()
  expect(await screen.findByText('order-0')).toBeVisible()
  rerender(dialog(false))
  act(() => useAuthStore.getState().auth.setUser({ ...user, role: ROLE.USER }))
  rerender(dialog(true))
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      expect.stringMatching(/^\/api\/user\/topup\/self\?/)
    )
  )
  expect(screen.queryByText('order-0')).toBeNull()
  resolveSelf(billingPage(1, 0))
  expect(await screen.findByText('No billing records found')).toBeVisible()
})

it('names the billing history filters and buttons', async () => {
  vi.spyOn(api, 'get').mockResolvedValue(billingPage(1))
  renderDialog()
  await screen.findByText('order-0')

  const dialog = screen.getByRole('dialog')
  expect(
    within(dialog).getByRole('textbox', { name: 'Search by order number' })
  ).toBeInTheDocument()
  expect(
    within(dialog).getByRole('combobox', { name: 'Rows per page' })
  ).toBeInTheDocument()
  for (const button of within(dialog).getAllByRole('button')) {
    expect(button).toHaveAccessibleName()
  }
  expect(
    within(dialog).getAllByRole('button', { name: /^Copy order number: / })
  ).toHaveLength(PAGE_SIZE)
  expect(
    within(dialog).getByRole('button', { name: 'Copy order number: order-3' })
  ).toBeInTheDocument()
  const pages = within(dialog).getByRole('navigation', { name: 'Page' })
  expect(
    within(pages).getByRole('button', { name: 'Go to previous page' })
  ).toHaveAttribute('aria-disabled', 'true')
  expect(
    within(pages).getByRole('button', { name: 'Go to next page' })
  ).toHaveAttribute('aria-disabled', 'false')
})

it('names the billing history buttons in Russian', async () => {
  await i18n.changeLanguage('ru')
  vi.spyOn(api, 'get').mockResolvedValue(billingPage(1))
  renderDialog()
  await screen.findByText('order-0')

  const dialog = screen.getByRole('dialog')
  expect(
    within(dialog).getAllByRole('button', {
      name: /^Копировать номер заказа: order-\d+$/,
    })
  ).toHaveLength(PAGE_SIZE)
  expect(
    within(dialog).getByRole('button', {
      name: 'Перейти на следующую страницу',
    })
  ).toBeInTheDocument()
  const pageSize = within(dialog).getByRole('combobox')
  expect(pageSize).toHaveTextContent('10 на странице')
  await userEvent.click(pageSize)
  for (const size of [10, 20, 50, 100]) {
    expect(
      screen.getByRole('option', { name: `${size} на странице` })
    ).toBeVisible()
  }
})

it('returns to the last available page when older orders expire while the dialog is closed', async () => {
  const request = vi
    .spyOn(api, 'get')
    .mockResolvedValueOnce(billingPage(1, 11))
    .mockResolvedValueOnce(billingPage(2, 11))
    .mockResolvedValueOnce(billingPage(2, 10))
    .mockResolvedValueOnce(billingPage(1, 10))
  const { rerender } = render(dialog(true))
  await userEvent.click(
    await screen.findByRole('button', { name: 'Go to next page' })
  )
  await screen.findByText('order-10')
  rerender(dialog(false))
  rerender(dialog(true))
  expect(await screen.findByText('order-0')).toBeVisible()
  expect(screen.queryByText('No billing records found')).toBeNull()
  expect(
    request.mock.calls.map(([url]) =>
      new URL(url, 'http://localhost').searchParams.get('p')
    )
  ).toEqual(['1', '2', '2', '1'])
})

it('keeps keyboard focus on the page button while the next page loads', async () => {
  let resolveSecondPage: (value: ReturnType<typeof billingPage>) => void = () =>
    undefined
  vi.spyOn(api, 'get')
    .mockResolvedValueOnce(billingPage(1))
    .mockReturnValueOnce(
      new Promise((resolve) => {
        resolveSecondPage = resolve
      })
    )
  const user = userEvent.setup()
  renderDialog()
  await screen.findByText('order-0')

  const next = screen.getByRole('button', { name: 'Go to next page' })
  await user.click(next)

  expect(api.get).toHaveBeenCalledTimes(2)
  expect(next).toBeInTheDocument()
  expect(next).toHaveFocus()

  const counter = within(
    screen.getByRole('navigation', { name: 'Page' })
  ).getByText('/').parentElement
  expect(counter).toHaveAttribute('aria-live', 'polite')
  expect(counter).toHaveTextContent('2/3')

  resolveSecondPage(billingPage(2))
  await screen.findByText('order-10')
  expect(next).toHaveFocus()
  expect(
    screen.getByRole('button', { name: 'Go to previous page' })
  ).toHaveAttribute('aria-disabled', 'false')
})

it('keeps focus on the next-page button when it reaches the last page', async () => {
  vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
    const page = Number(new URLSearchParams(url.split('?')[1]).get('p'))
    return billingPage(page)
  })
  const user = userEvent.setup()
  renderDialog()
  await screen.findByText('order-0')

  const next = screen.getByRole('button', { name: 'Go to next page' })
  await user.click(next)
  await screen.findByText('order-10')
  await user.keyboard('{Enter}')
  await screen.findByText('order-20')

  expect(next).toHaveFocus()
  expect(next).toHaveAttribute('aria-disabled', 'true')
  await user.keyboard('{Enter}')
  await user.click(next)
  expect(api.get).toHaveBeenCalledTimes(3)
  expect(screen.getByText('order-20')).toBeInTheDocument()
})

it('ignores the previous-page button on the first page', async () => {
  vi.spyOn(api, 'get').mockResolvedValue(billingPage(1))
  const user = userEvent.setup()
  renderDialog()
  await screen.findByText('order-0')

  const previous = screen.getByRole('button', { name: 'Go to previous page' })
  await user.click(previous)
  previous.focus()
  await user.keyboard('{Enter}')
  await user.keyboard(' ')

  expect(api.get).toHaveBeenCalledTimes(1)
  expect(previous).toHaveFocus()
})

it('keeps both page buttons out of the tab order when there is one page', async () => {
  const onePage = billingPage(1)
  onePage.data.data.total = 3
  onePage.data.data.items = onePage.data.data.items.slice(0, 3)
  vi.spyOn(api, 'get').mockResolvedValue(onePage)
  renderDialog()
  await screen.findByText('order-0')

  for (const name of ['Go to previous page', 'Go to next page']) {
    expect(screen.getByRole('button', { name })).toBeDisabled()
  }
})

it('keeps the records on screen while another page size loads', async () => {
  let resolveLargerPage: (value: ReturnType<typeof billingPage>) => void = () =>
    undefined
  vi.spyOn(api, 'get')
    .mockResolvedValueOnce(billingPage(1))
    .mockReturnValueOnce(
      new Promise((resolve) => {
        resolveLargerPage = resolve
      })
    )
  const user = userEvent.setup()
  renderDialog()
  await screen.findByText('order-0')

  await user.click(screen.getByRole('combobox'))
  await user.click(screen.getByRole('option', { name: '20 / page' }))

  expect(api.get).toHaveBeenCalledTimes(2)
  const list = screen.getByText('order-0').closest('[aria-busy]')
  expect(list).toHaveAttribute('aria-busy', 'true')
  expect(
    screen.getAllByRole('button', { name: /^Copy order number: / })
  ).toHaveLength(PAGE_SIZE)

  resolveLargerPage(billingPage(1))
  await screen.findByText('order-0')
  expect(list).toHaveAttribute('aria-busy', 'false')
})

it('keeps the empty state instead of the skeleton while another page size loads', async () => {
  const empty = billingPage(1)
  empty.data.data.total = 0
  empty.data.data.items = []
  vi.spyOn(api, 'get')
    .mockResolvedValueOnce(empty)
    .mockReturnValueOnce(new Promise(() => undefined))
  const user = userEvent.setup()
  const { baseElement } = renderDialog()
  await screen.findByText('No billing records found')

  await user.click(screen.getByRole('combobox'))
  await user.click(screen.getByRole('option', { name: '20 / page' }))

  expect(api.get).toHaveBeenCalledTimes(2)
  expect(screen.getByText('No billing records found')).toBeVisible()
  expect(
    baseElement.querySelector('[data-slot=skeleton]')
  ).not.toBeInTheDocument()
})

it('shows no skeleton while the first page loads', () => {
  vi.spyOn(api, 'get').mockReturnValue(new Promise(() => undefined))
  const { baseElement } = renderDialog()

  expect(screen.getByRole('dialog')).toBeVisible()
  expect(
    baseElement.querySelector('[data-slot=skeleton]')
  ).not.toBeInTheDocument()
})

it('clears an unmatched order search and restores the original records', async () => {
  const empty = billingPage(1)
  empty.data.data.items = []
  empty.data.data.total = 0
  vi.spyOn(api, 'get').mockImplementation(async (url: string) =>
    url.includes('keyword=') ? empty : billingPage(1)
  )
  const user = userEvent.setup()
  renderDialog()
  await screen.findByText('order-0')
  await user.type(screen.getByRole('textbox'), 'missing')
  expect(await screen.findByText('No matching orders')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Clear search' }))
  expect(await screen.findByText('order-0')).toBeVisible()
  expect(screen.getByRole('textbox')).toHaveValue('')
})

it.each([
  ['en', '$2.5', 'USD 2.5'],
  ['ru', '2,5 $', '2,5 USD'],
  ['invalid locale', '$2.5', 'USD 2.5'],
])(
  'formats the plan price and captured order currency in %s',
  (lng, price, payment) => {
    const locale = toIntlLocale(lng)
    expect(formatUSD(2.5, locale).replaceAll('\u00a0', ' ')).toBe(price)
    expect(
      formatOrderPayment(2.5, 'USD', locale)?.replaceAll('\u00a0', ' ')
    ).toBe(payment)
    expect(
      formatOrderPayment(2.345, 'KWD', 'en')?.replaceAll('\u00a0', ' ')
    ).toBe('KWD 2.345')
    for (const currency of [
      undefined,
      '',
      'not currency',
      'QQQ',
      'XXX',
      'XTS',
    ]) {
      expect(formatOrderPayment(2.5, currency, locale)).toBeNull()
    }
  }
)

it('keeps the complete Pancake order number available to copy and labels legacy payments', async () => {
  const page = billingPage(1)
  const trade = 'WAFFO_PANCAKE-198-1798164457543-abcdef'
  Object.assign(page.data.data.items[0], {
    trade_no: trade,
    payment_method: 'waffo_pancake',
  })
  vi.spyOn(api, 'get').mockResolvedValue(page)
  const user = userEvent.setup()
  renderDialog()
  const number = await screen.findByText(trade)
  expect(number).toBeVisible()
  expect(number).toHaveClass('break-all')
  expect(number.parentElement).toHaveClass('col-span-full')
  expect(screen.getByText('Waffo Pancake')).toBeVisible()
  expect(screen.getAllByText('Currency not recorded')).toHaveLength(PAGE_SIZE)
  await user.click(
    screen.getByRole('button', { name: `Copy order number: ${trade}` })
  )
  expect(await navigator.clipboard.readText()).toBe(trade)
})

it.each([
  ['creem', 2_500_000, '$5'],
  ['creem', 500_001, '$1.000002'],
  ['creem', 0, '$0'],
  ['stripe', 5, '$5'],
  ['waffo', 5, '$5'],
] as const)(
  'distinguishes a %s balance credit of %d from the captured payment',
  async (provider, amount, credit) => {
    const config = useSystemConfigStore.getState()
    const previous = config.config
    config.setConfig({
      currency: {
        ...DEFAULT_CURRENCY_CONFIG,
        quotaDisplayType: 'USD',
        quotaPerUnit: 500_000,
      },
    })
    try {
      const page = billingPage(1, 1)
      Object.assign(page.data.data.items[0], {
        amount,
        money: 15,
        payment_currency: 'USD',
        payment_method: provider,
        payment_provider: provider,
      })
      vi.spyOn(api, 'get').mockResolvedValue(page)
      renderDialog()
      await screen.findByText('order-0')
      expect(screen.getByText(credit)).toBeVisible()
      expect(
        screen.getByText('Balance credit').nextElementSibling
      ).toHaveTextContent(credit)
      expect(screen.getByText('Payment').nextElementSibling).toHaveTextContent(
        'USD 15'
      )
    } finally {
      config.setConfig(previous)
    }
  }
)

it.each([
  ['failed', 'Topup Amount'],
  ['pending', 'Topup Amount'],
  ['refunded', 'Original credit'],
  ['partially_refunded', 'Original credit'],
])(
  'labels the original order amount for a %s payment',
  async (status, caption) => {
    const page = billingPage(1, 1)
    Object.assign(page.data.data.items[0], {
      status,
      amount: 2_500_000,
      payment_provider: 'platega',
      payment_method: 'platega',
    })
    vi.spyOn(api, 'get').mockResolvedValue(page)
    render(
      <QueryClientProvider client={new QueryClient()}>
        {dialog(true)}
      </QueryClientProvider>
    )
    await screen.findByText('order-0')
    expect(screen.getByText(caption).nextElementSibling).toHaveTextContent('$5')
    expect(screen.queryByText('Balance credit')).toBeNull()
  }
)

it.each(['en', 'ru'])(
  'keeps every %s page size label on one line in the menu and selected value',
  async (lng) => {
    await i18n.changeLanguage(lng)
    vi.spyOn(api, 'get').mockResolvedValue(billingPage(1))
    const user = userEvent.setup()
    renderDialog()
    const trigger = screen.getByRole('combobox', {
      name: i18n.t('Rows per page'),
    })
    await user.click(trigger)
    const menu = screen.getByRole('listbox')
    expect(menu.closest('[data-slot="select-content"]')).toHaveClass(
      'min-w-max'
    )
    for (const size of [10, 20, 50, 100]) {
      const label = i18n.t(`${size} / page`)
      const option = within(menu).getByRole('option', { name: label })
      expect(within(option).getByText(label)).toHaveClass('whitespace-nowrap')
    }
    const label = i18n.t('100 / page')
    await user.click(within(menu).getByRole('option', { name: label }))
    expect(within(trigger).getByText(label)).toHaveClass('min-w-max')
  }
)
