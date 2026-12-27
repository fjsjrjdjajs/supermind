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
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, expect, test, vi } from 'vitest'

import * as alertDialog from '@/components/ui/alert-dialog'
import { useSelfQuery } from '@/hooks/use-self-query'
import { api } from '@/lib/api'
import { formatQuota } from '@/lib/format'
import { STATUS_QUERY_KEY } from '@/lib/status-query'
import { useAuthStore } from '@/stores/auth-store'

import { Wallet } from '..'
import { PaymentConfirmDialog } from '../components/dialogs/payment-confirm-dialog'
import { formatCurrency } from '../lib'

const BALANCE = 1000
const RETRY_DELAY_MS = 60_000
const REDEEMED = 500
const BALANCE_AFTER_REDEMPTION = BALANCE + REDEEMED
const MIN_TOPUP = 5
const PRICE = 36.5

const PLAN = {
  plan: {
    id: 1,
    title: 'Standard',
    price_amount: 1,
    duration_value: 1,
    duration_unit: 'month',
  },
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

// Every endpoint answers at once unless the test passes a promise for it.
function renderWallet(
  overrides: Record<string, unknown> = {},
  retry: false | number = false,
  besideWallet: ReactNode = null
) {
  const responses: Record<string, unknown> = {
    '/api/status': { show_wallet_referrals: true, price: 1 },
    '/api/user/self': { quota: BALANCE, used_quota: 0, request_count: 0 },
    '/api/user/aff': 'invite',
    '/api/user/topup/info': { min_topup: 1 },
    '/api/subscription/plans': [PLAN],
    '/api/subscription/self': {},
    ...overrides,
  }
  vi.spyOn(api, 'get').mockImplementation(async (url) => ({
    data: { success: true, data: await responses[url] },
  }))
  // The top-up form prices its default amount as soon as it has the config.
  vi.spyOn(api, 'post').mockResolvedValue({ data: { success: true, data: 1 } })
  queryClient = new QueryClient({
    // A retry waits far past the test, so a failed read stays retrying.
    defaultOptions: { queries: { retry, retryDelay: RETRY_DELAY_MS } },
  })
  render(
    <QueryClientProvider client={queryClient}>
      <Wallet />
      {besideWallet}
    </QueryClientProvider>
  )
}

function statsList() {
  return screen.getByText('Current Balance').closest('dl')
}

let queryClient: QueryClient | undefined

afterEach(async () => {
  await queryClient?.cancelQueries()
  queryClient?.clear()
  vi.restoreAllMocks()
  useAuthStore.getState().auth.setUser(null)
})

// Reads the balance the way the account button at the foot of the sidebar does.
function SidebarBalance() {
  const selfQuery = useSelfQuery({ staleTime: 30 * 1000 })
  return <output aria-label='Sidebar balance'>{selfQuery.data?.quota}</output>
}

function balanceReads() {
  return vi
    .mocked(api.get)
    .mock.calls.filter(([url]) => url === '/api/user/self').length
}

test('the cards wait for every first answer and then appear together', async () => {
  const plans = deferred<unknown>()
  renderWallet({ '/api/subscription/plans': plans.promise })

  // Every read starts at once, the referral code included.
  await vi.waitFor(() => expect(api.get).toHaveBeenCalledWith('/api/user/aff'))
  expect(api.get).toHaveBeenCalledWith('/api/user/self', expect.anything())
  expect(api.get).toHaveBeenCalledWith(
    '/api/user/topup/info',
    expect.anything()
  )
  expect(api.get).toHaveBeenCalledWith('/api/subscription/self')
  // Answered reads do not show their card while the plans are pending: the
  // plans decide whether the funding column keeps half the width.
  expect(statsList()).toHaveAttribute('aria-busy', 'true')
  expect(screen.queryByText('Add Funds')).not.toBeInTheDocument()
  expect(screen.queryByText('Referral Program')).not.toBeInTheDocument()

  await act(async () => plans.resolve([PLAN]))

  expect(
    await screen.findByRole('heading', { name: 'Add Funds' })
  ).toBeVisible()
  expect(
    screen.getByRole('heading', { name: 'Referral Program' })
  ).toBeVisible()
  expect(
    screen.getByRole('heading', { name: 'Subscription Plans' })
  ).toBeVisible()
  expect(statsList()).not.toHaveAttribute('aria-busy')
  expect(screen.getByText(formatQuota(BALANCE))).toBeVisible()
})

test('without plans the funding column is the only one from its first render', async () => {
  const plans = deferred<unknown>()
  renderWallet({ '/api/subscription/plans': plans.promise })
  await vi.waitFor(() => expect(api.get).toHaveBeenCalledWith('/api/user/aff'))
  // No column is drawn beside a placeholder that would then disappear.
  expect(document.querySelector('#wallet-add-funds')).toBeNull()

  await act(async () => plans.resolve([]))

  const funds = (await screen.findByText('Add Funds')).closest(
    '#wallet-add-funds'
  )?.parentElement
  expect(funds?.parentElement?.children).toHaveLength(1)
  expect(screen.queryByText('Subscription Plans')).not.toBeInTheDocument()
})

test('reads that fail do not hold the cards back while they retry', async () => {
  const plans = deferred<unknown>()
  const code = deferred<unknown>()
  renderWallet(
    { '/api/subscription/plans': plans.promise, '/api/user/aff': code.promise },
    1
  )
  await vi.waitFor(() => expect(api.get).toHaveBeenCalledWith('/api/user/aff'))

  await act(async () => {
    plans.reject(new Error('offline'))
    code.reject(new Error('offline'))
  })

  expect(
    await screen.findByRole('heading', { name: 'Add Funds' })
  ).toBeVisible()
  // The referral card shows its content, not a placeholder, while it retries.
  expect(
    screen.getByRole('heading', { name: 'Referral Program' })
  ).toBeVisible()
  expect(screen.getByRole('textbox', { name: 'Referral link' })).toHaveValue('')
  expect(screen.queryByText('Subscription Plans')).not.toBeInTheDocument()
})

test('referrals turned on after the cards are shown do not hide them again', async () => {
  const code = deferred<unknown>()
  renderWallet({
    '/api/status': { show_wallet_referrals: false },
    '/api/user/aff': code.promise,
  })
  await screen.findByRole('heading', { name: 'Add Funds' })
  expect(api.get).not.toHaveBeenCalledWith('/api/user/aff')

  await act(async () => {
    queryClient?.setQueryData(STATUS_QUERY_KEY, {
      show_wallet_referrals: true,
    })
  })

  await vi.waitFor(() => expect(api.get).toHaveBeenCalledWith('/api/user/aff'))
  expect(screen.getByRole('heading', { name: 'Add Funds' })).toBeVisible()
  expect(statsList()).not.toHaveAttribute('aria-busy')
  await act(async () => code.resolve('invite'))
  expect(
    await screen.findByDisplayValue(
      `${window.location.origin}/sign-up?aff=invite`
    )
  ).toBeVisible()
})

test('a delayed redemption keeps the balance visible and preserves the next code', async () => {
  renderWallet()
  await screen.findByRole('heading', { name: 'Add Funds' })
  // From here on every balance read waits until the test answers it.
  const balanceReads: Array<ReturnType<typeof deferred<unknown>>> = []
  const answerAtOnce = vi.mocked(api.get).getMockImplementation()
  vi.mocked(api.get).mockImplementation(async (url, config) => {
    if (url !== '/api/user/self') return answerAtOnce?.(url, config)
    const read = deferred<unknown>()
    balanceReads.push(read)
    return { data: { success: true, data: await read.promise } }
  })
  const redemption = deferred<number>()
  const post = vi
    .spyOn(api, 'post')
    .mockClear()
    .mockImplementation(async () => ({
      data: { success: true, data: await redemption.promise },
    }))
  let showedLoading = false
  const observer = new MutationObserver(() => {
    showedLoading ||= !!document.querySelector('[aria-busy="true"]')
  })
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
  })

  const code = screen.getByPlaceholderText('Enter your redemption code')
  await userEvent.type(code, 'CODE')
  await userEvent.keyboard('{Enter}{Enter}')
  expect(screen.getByRole('button', { name: 'Redeem' })).toBeDisabled()
  await userEvent.clear(code)
  await userEvent.type(code, 'NEXT')
  expect(post).toHaveBeenCalledExactlyOnceWith('/api/user/topup', {
    key: 'CODE',
  })
  await act(async () => redemption.resolve(REDEEMED))
  await vi.waitFor(() => expect(balanceReads).toHaveLength(1))
  expect(screen.getByText(formatQuota(BALANCE))).toBeVisible()

  // One read refreshes the numbers in place.
  await act(async () =>
    balanceReads[0].resolve({
      quota: BALANCE_AFTER_REDEMPTION,
      used_quota: 0,
      request_count: 0,
    })
  )
  expect(
    await screen.findByText(formatQuota(BALANCE_AFTER_REDEMPTION))
  ).toBeVisible()
  observer.disconnect()
  expect(showedLoading).toBe(false)
  expect(code).toHaveValue('NEXT')
})

test('the funding card opens at the minimum amount, never at 0', async () => {
  const topup = deferred<unknown>()
  const price = deferred<unknown>()
  renderWallet({ '/api/user/topup/info': topup.promise })
  vi.mocked(api.post).mockImplementation(async () => ({
    data: { success: true, data: await price.promise },
  }))
  await vi.waitFor(() => expect(api.get).toHaveBeenCalledWith('/api/user/aff'))
  // A first render at 0 shows up as nodes that the next render takes away.
  const removed: Array<{ parent: Node; text: string }> = []
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.removedNodes) {
        removed.push({ parent: record.target, text: node.textContent ?? '' })
      }
    }
  })
  observer.observe(document.body, { subtree: true, childList: true })

  await act(async () =>
    topup.resolve({
      enable_online_topup: true,
      min_topup: MIN_TOPUP,
      pay_methods: [{ name: 'Alipay', type: 'alipay' }],
    })
  )
  await screen.findByRole('heading', { name: 'Add Funds' })
  observer.disconnect()

  expect(screen.getByLabelText('Custom Amount')).toHaveValue(MIN_TOPUP)
  expect(screen.getByRole('button', { name: 'Alipay' })).toBeEnabled()
  // At 0 every method showed as disabled below its minimum, which made the
  // card taller, and the price read 0 until its loader replaced it.
  expect(removed.filter(({ text }) => text.includes('Alipay'))).toEqual([])
  const priceBox = screen.getByText('Amount to pay:').parentElement
  expect(removed.filter(({ parent }) => parent === priceBox)).toEqual([])

  await act(async () => price.resolve(String(PRICE)))
  expect(await screen.findByText(formatCurrency(PRICE))).toBeVisible()
})

test('the wallet and the sidebar share one balance read, before and after a redemption', async () => {
  useAuthStore.getState().auth.setUser({ id: 1, username: 'u', role: 1 })
  renderWallet({}, false, <SidebarBalance />)
  await screen.findByRole('heading', { name: 'Add Funds' })
  expect(screen.getByLabelText('Sidebar balance')).toHaveTextContent(
    String(BALANCE)
  )
  expect(balanceReads()).toBe(1)

  const answerAtOnce = vi.mocked(api.get).getMockImplementation()
  vi.mocked(api.get).mockImplementation(async (url, config) =>
    url === '/api/user/self'
      ? {
          data: {
            success: true,
            data: {
              quota: BALANCE_AFTER_REDEMPTION,
              used_quota: 0,
              request_count: 0,
            },
          },
        }
      : answerAtOnce?.(url, config)
  )
  vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: REDEEMED },
  })
  const code = screen.getByPlaceholderText('Enter your redemption code')
  await userEvent.type(code, 'CODE')
  await userEvent.click(screen.getByRole('button', { name: 'Redeem' }))

  await vi.waitFor(() =>
    expect(screen.getByLabelText('Sidebar balance')).toHaveTextContent(
      String(BALANCE_AFTER_REDEMPTION)
    )
  )
  expect(code).toHaveValue('')
  expect(screen.getByText(formatQuota(BALANCE_AFTER_REDEMPTION))).toBeVisible()
  expect(balanceReads()).toBe(2)
})

test('only valid whole top-ups can request a quote or open confirmation', async () => {
  renderWallet({
    '/api/user/topup/info': {
      enable_online_topup: true,
      enable_waffo_topup: true,
      enable_creem_topup: true,
      min_topup: 1,
      pay_methods: [{ name: 'Alipay', type: 'alipay' }],
      waffo_pay_methods: [{ name: 'Waffo card' }],
      amount_options: [10_000, 10_001],
      creem_products: [
        { name: 'Included', productId: 'ok', quota: 5_000_000_000, price: 2 },
        { name: 'Oversized', productId: 'bad', quota: 5_000_000_001, price: 1 },
      ],
    },
  })
  const amount = await screen.findByLabelText('Custom Amount')
  expect(screen.getByText('Included')).toBeVisible()
  expect(screen.queryByText('Oversized')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: /^10,000 / })).toBeVisible()
  expect(screen.queryByRole('button', { name: /^10,001 / })).toBeNull()
  const post = vi.mocked(api.post)
  post.mockClear()
  for (const value of ['-2', '1.5', '1e6', '10001']) {
    fireEvent.change(amount, { target: { value } })
    expect(amount).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('button', { name: /^Alipay/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: /^Waffo card/ })).toBeDisabled()
  }
  expect(amount).toHaveAccessibleDescription(/maximum amount per operation/i)
  expect(post).not.toHaveBeenCalled()
  fireEvent.change(amount, { target: { value: '10000' } })
  await userEvent.click(screen.getByRole('button', { name: 'Alipay' }))
  expect(await screen.findByRole('alertdialog')).toBeVisible()
  expect(post).toHaveBeenCalledWith(
    '/api/user/amount',
    { amount: 10_000 },
    expect.anything()
  )
})

test.each([
  ['TOKENS', 500_000, 5_000_000_000, /5,000,000,000/],
  ['CUSTOM', 1, 10_000, /¥\s*30,000/],
] as const)(
  'quotes and confirms the credited units in %s',
  async (quotaDisplayType, minimum, limit, credit) => {
    renderWallet({
      '/api/status': {
        quota_display_type: quotaDisplayType,
        price: 1,
        quota_per_unit: 500_000,
        usd_exchange_rate: 7.3,
        custom_currency_exchange_rate: 3,
        custom_currency_symbol: '¥',
      },
      '/api/user/topup/info': {
        enable_online_topup: true,
        min_topup: 1,
        pay_methods: [{ name: 'Alipay', type: 'alipay' }],
        amount_options: [limit],
      },
    })
    const amount = await screen.findByLabelText(/Custom Amount/)
    expect(amount).toHaveValue(minimum)
    expect(screen.getByText(/Pay .*10,000/)).toBeVisible()
    fireEvent.change(amount, { target: { value: String(limit + 1) } })
    expect(amount).toHaveAccessibleDescription(
      quotaDisplayType === 'TOKENS' ? /5,000,000,000/ : /10,000\s*USD/
    )
    fireEvent.change(amount, { target: { value: String(limit) } })
    await userEvent.click(screen.getByRole('button', { name: 'Alipay' }))
    const dialog = within(await screen.findByRole('alertdialog'))
    expect(dialog.getByText(credit)).toBeVisible()
    expect(api.post).toHaveBeenLastCalledWith(
      '/api/user/amount',
      { amount: limit },
      expect.anything()
    )
  }
)

test('unavailable methods display their complete minimum in the input units', async () => {
  renderWallet({
    '/api/status': { quota_display_type: 'TOKENS', quota_per_unit: 500_000 },
    '/api/user/topup/info': {
      enable_online_topup: true,
      min_topup: 1,
      enable_stripe_topup: true,
      stripe_min_topup: 2,
      pay_methods: [
        { name: 'Alipay', type: 'alipay' },
        { name: 'Stripe', type: 'stripe' },
      ],
      enable_waffo_topup: true,
      waffo_min_topup: 1_250_000,
      waffo_pay_methods: [{ name: 'Waffo card' }],
    },
  })
  expect(await screen.findByLabelText('Custom Amount')).toHaveValue(500_000)
  for (const [name, minimum] of [
    [/^Stripe/, '1,000,000'],
    [/^Waffo card/, '1,250,000'],
  ] as const) {
    const button = screen.getByRole('button', { name })
    expect(button).toBeDisabled()
    const limit = within(button).getByText(`Minimum ${minimum}`)
    expect(limit).not.toHaveClass('truncate')
    expect(limit).toHaveClass('whitespace-normal')
  }
})

test('a Stripe preset uses its own price and never promises the Epay discount', async () => {
  renderWallet({
    '/api/status': { price: 7.3, stripe_unit_price: 1.5 },
    '/api/user/topup/info': {
      enable_stripe_topup: true,
      stripe_min_topup: 1,
      pay_methods: [{ name: 'Stripe', type: 'stripe' }],
      amount_options: [10],
      discount: { 10: 0.8 },
    },
  })
  const method = await screen.findByRole('button', { name: 'Stripe' })
  expect(screen.getByText(/Pay .*15$/)).toBeVisible()
  expect(screen.queryByText(/20% OFF/)).toBeNull()
  vi.mocked(api.post).mockResolvedValue({
    data: { message: 'success', data: '15.00' },
  })
  await userEvent.click(screen.getByRole('button', { name: /^10 / }))
  await userEvent.click(method)
  const dialog = within(await screen.findByRole('alertdialog'))
  expect(dialog.getByText('15')).toBeVisible()
  expect(dialog.queryByText('You save')).toBeNull()
})

test('one gateway minimum above the cap cannot disable another gateway', async () => {
  renderWallet({
    '/api/user/topup/info': {
      enable_online_topup: true,
      enable_stripe_topup: true,
      min_topup: 10001,
      stripe_min_topup: 2,
      pay_methods: [
        { name: 'Alipay', type: 'alipay' },
        { name: 'Stripe', type: 'stripe' },
      ],
    },
  })
  expect(await screen.findByLabelText('Custom Amount')).toHaveValue(2)
  expect(screen.getByRole('button', { name: /Alipay/ })).toBeDisabled()
  await userEvent.click(screen.getByRole('button', { name: 'Stripe' }))
  expect(await screen.findByRole('alertdialog')).toBeVisible()
})

test.each(['success', 'failure'])(
  'a late %s cannot replace the confirmed Epay price or discount',
  async (outcome) => {
    const user = userEvent.setup()
    const initial = deferred<string>()
    renderWallet({
      '/api/user/topup/info': {
        enable_online_topup: true,
        min_topup: 4,
        pay_methods: [{ name: 'Alipay', type: 'alipay' }],
        discount: { 5: 0.73 },
      },
    })
    vi.mocked(api.post)
      .mockImplementationOnce(async () => ({
        data: { message: 'success', data: await initial.promise },
      }))
      .mockResolvedValue({
        data: { message: 'success', data: '5.48', original_amount: '7.50' },
      })
    const amount = await screen.findByLabelText('Custom Amount')
    await user.clear(amount)
    await user.type(amount, '5')
    await user.click(screen.getByRole('button', { name: 'Alipay' }))
    const dialog = within(await screen.findByRole('alertdialog'))
    await act(async () => {
      if (outcome === 'success') initial.resolve('6.00')
      else initial.reject(new Error('late request'))
    })
    expect(dialog.getByText('5.48')).toBeVisible()
    expect(dialog.getByText('7.5')).toBeVisible()
    expect(dialog.getByText('2.02')).toBeVisible()
  }
)

test('a refused payment quote stays closed until a successful retry and confirmation', async () => {
  const user = userEvent.setup()
  const checkout = vi
    .spyOn(HTMLFormElement.prototype, 'submit')
    .mockImplementation(() => {})
  renderWallet({
    '/api/user/topup/info': {
      enable_online_topup: true,
      min_topup: 5,
      pay_methods: [{ name: 'Alipay', type: 'alipay' }],
    },
  })
  const post = vi.mocked(api.post)
  post.mockResolvedValueOnce({ data: { message: 'success', data: '8.33' } })
  await screen.findByText('8.33')
  const method = screen.getByRole('button', { name: 'Alipay' })
  post.mockResolvedValueOnce({
    data: { message: 'error', data: 'Payment amount is too low' },
  })
  await user.click(method)
  expect(method).toBeEnabled()
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  expect(post.mock.calls.some(([url]) => url === '/api/user/pay')).toBe(false)
  expect(checkout).not.toHaveBeenCalled()

  post.mockResolvedValueOnce({ data: { message: 'success', data: '7.50' } })
  await user.click(method)
  const dialog = within(await screen.findByRole('alertdialog'))
  expect(dialog.getByText('7.5')).toBeVisible()
  expect(checkout).not.toHaveBeenCalled()
  post
    .mockResolvedValueOnce({
      data: {
        message: 'error',
        message_key:
          'The payment amount changed. Review the new price and confirm again.',
      },
    })
    .mockResolvedValueOnce({ data: { message: 'success', data: '9.25' } })
  await user.click(dialog.getByRole('button', { name: 'Confirm Payment' }))
  expect(await screen.findByText('9.25')).toBeVisible()
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  expect(
    post.mock.calls.filter(([url]) => url === '/api/user/pay')
  ).toHaveLength(1)
  expect(checkout).not.toHaveBeenCalled()
  expect(post).toHaveBeenCalledWith(
    '/api/user/pay',
    { amount: 5, payment_method: 'alipay', expected_money: '7.50' },
    expect.anything()
  )

  post.mockResolvedValueOnce({ data: { message: 'success', data: '9.25' } })
  await user.click(method)
  const revised = within(await screen.findByRole('alertdialog'))
  expect(revised.getByText('9.25')).toBeVisible()
  post.mockResolvedValueOnce({
    data: { message: 'success', url: '/checkout', data: { money: '9.25' } },
  })
  await user.click(revised.getByRole('button', { name: 'Confirm Payment' }))
  expect(post).toHaveBeenCalledWith(
    '/api/user/pay',
    { amount: 5, payment_method: 'alipay', expected_money: '9.25' },
    expect.anything()
  )
  expect(checkout).toHaveBeenCalledTimes(1)
})

test('a closing checkout cannot create another order', async () => {
  // Retain the alert content during exit without relying on animation timing.
  const Root = alertDialog.AlertDialog
  vi.spyOn(alertDialog, 'AlertDialog').mockImplementation((props) => (
    <Root {...props} open />
  ))
  const onConfirm = vi.fn()
  const user = userEvent.setup()
  const checkout = (open: boolean) => (
    <PaymentConfirmDialog
      open={open}
      onOpenChange={vi.fn()}
      onConfirm={onConfirm}
      topupAmount={5}
      paymentAmount={5.48}
      paymentMethod={undefined}
      calculating={false}
      processing={false}
    />
  )
  const { rerender } = render(checkout(true))
  const confirm = screen.getByRole('button', { name: 'Confirm Payment' })
  await user.click(confirm)
  expect(onConfirm).toHaveBeenCalledTimes(1)
  rerender(checkout(false))
  await user.click(confirm)
  expect(onConfirm).toHaveBeenCalledTimes(1)
  rerender(checkout(true))
  await user.click(confirm)
  expect(onConfirm).toHaveBeenCalledTimes(2)
})
