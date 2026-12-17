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
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import * as dialog from '@/components/dialog'
import { SubscriptionPlansCard } from '@/features/wallet/components/subscription-plans-card'
import { subscriptionBalanceCost } from '@/features/wallet/lib/payment'
import { api } from '@/lib/api'

import * as payments from '../api'
import { SubscriptionPurchaseDialog } from '../components/dialogs/subscription-purchase-dialog'
import { PLAN_FORM_DEFAULTS } from '../lib'

test.each([
  { price: 4.03, balance: 2_015_000, allowed: true },
  { price: 4.07, balance: 2_035_000, allowed: true },
  { price: 4.03, balance: 2_014_999, allowed: false },
  { price: 4.070001, balance: 2_035_000, allowed: false },
  { price: 4.070001, balance: 2_035_001, allowed: true },
  { price: 0, balance: 0, allowed: true },
])(
  'a $price USD plan with $balance wallet units has payment enabled=$allowed',
  ({ price, balance, allowed }) => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <SubscriptionPurchaseDialog
          open
          onOpenChange={vi.fn()}
          plan={{
            plan: {
              ...PLAN_FORM_DEFAULTS,
              id: 1,
              title: 'Monthly',
              currency: 'USD',
              price_amount: price,
              allow_balance_pay: true,
              allow_wallet_overflow: true,
            },
          }}
          userQuota={balance}
        />
      </QueryClientProvider>
    )
    const pay = screen.getByRole('button', { name: 'Pay with Balance' })
    if (allowed) {
      expect(pay).toBeEnabled()
      expect(screen.queryByText('Insufficient balance')).not.toBeInTheDocument()
    } else {
      expect(pay).toBeDisabled()
      expect(screen.getByText('Insufficient balance')).toBeVisible()
    }
  }
)

test('balance pricing rounds up after applying both decimal factors', () => {
  expect(subscriptionBalanceCost(4.03, 500000.5)).toBe(2_015_003)
  expect(subscriptionBalanceCost(1e-7, 500000)).toBe(1)
  expect(subscriptionBalanceCost(2, Number.MAX_SAFE_INTEGER)).toBeNull()
  expect(subscriptionBalanceCost(Number.NaN, 500000)).toBeNull()
})

test('a closing purchase dialog cannot charge twice, and a failed purchase can be retried', async () => {
  // Keep the content mounted during exit just like the browser animation.
  const popup = vi
    .spyOn(dialog, 'Dialog')
    .mockImplementation(({ children }) => <div role='dialog'>{children}</div>)
  const balance = vi.spyOn(payments, 'paySubscriptionBalance')
  let rejectPurchase!: () => void
  const first = new Promise<{ success: boolean }>((resolve) => {
    rejectPurchase = () => resolve({ success: false })
  })
  balance.mockReturnValueOnce(first).mockResolvedValue({ success: true })
  const onOpenChange = vi.fn()
  const client = new QueryClient()
  const purchase = (open: boolean, epayMoney?: string) => (
    <QueryClientProvider client={client}>
      <SubscriptionPurchaseDialog
        open={open}
        onOpenChange={onOpenChange}
        userQuota={6_105_000}
        purchaseLimit={0}
        plan={{
          epay_money: epayMoney,
          plan: {
            ...PLAN_FORM_DEFAULTS,
            id: 1,
            title: 'Monthly',
            currency: 'USD',
            price_amount: 4.07,
            allow_balance_pay: true,
            allow_wallet_overflow: true,
            stripe_price_id: 'stripe',
            creem_product_id: 'creem',
            waffo_pancake_product_id: 'waffo',
          },
        }}
        enableOnlineTopUp
        epayMethods={[{ type: 'local' }]}
        enableStripe
        enableCreem
        enableWaffoPancake
      />
    </QueryClientProvider>
  )
  try {
    const { rerender } = render(purchase(true))
    const pay = screen.getByRole('button', { name: 'Pay with Balance' })
    expect(screen.getByRole('button', { name: 'Pay' })).toBeDisabled()
    expect(pay).toBeEnabled()
    rerender(purchase(true, '6.94'))
    const controls = [
      pay,
      screen.getByRole('button', { name: 'Stripe' }),
      screen.getByRole('button', { name: 'Creem' }),
      screen.getByRole('button', { name: 'Waffo Pancake' }),
      screen.getByRole('button', { name: 'Pay 6.94' }),
      screen.getByRole('combobox'),
    ]
    fireEvent.click(pay)
    for (const control of controls) expect.soft(control).toBeDisabled()
    await act(async () => rejectPurchase())
    expect(onOpenChange).not.toHaveBeenCalled()
    for (const control of controls) expect(control).toBeEnabled()
    await act(async () => {
      fireEvent.click(pay)
    })
    expect(onOpenChange).toHaveBeenCalledWith(false)
    rerender(purchase(false, '6.94'))
    for (const control of controls) expect.soft(control).toBeDisabled()
    await act(async () => {
      fireEvent.click(pay)
    })
    expect(balance).toHaveBeenCalledTimes(2)
    rerender(purchase(true, '6.94'))
    for (const control of controls) expect(control).toBeEnabled()
    await act(async () => {
      fireEvent.click(pay)
    })
    expect(balance).toHaveBeenCalledTimes(3)
  } finally {
    balance.mockRestore()
    popup.mockRestore()
  }
})

test.each([
  ['Pay with Balance', 'paySubscriptionBalance'],
  ['Stripe', 'paySubscriptionStripe'],
  ['Creem', 'paySubscriptionCreem'],
  ['Waffo Pancake', 'paySubscriptionWaffoPancake'],
  ['Pay 6.94', 'paySubscriptionEpay'],
] as const)(
  '%s submits the displayed quote and requires confirmation after a conflict',
  async (name, method) => {
    const pay = vi.spyOn(payments, method).mockResolvedValue({
      success: false,
      code:
        method === 'paySubscriptionCreem' ? 'PLAN_DISABLED' : 'PRICE_CHANGED',
    })
    const close = vi.fn()
    const client = new QueryClient()
    const refresh = vi.fn()
    try {
      render(
        <QueryClientProvider client={client}>
          <SubscriptionPurchaseDialog
            open
            onOpenChange={close}
            onPlanChanged={refresh}
            userQuota={6000000}
            plan={{
              epay_money: '6.94',
              plan: {
                ...PLAN_FORM_DEFAULTS,
                id: 1,
                title: 'Monthly',
                currency: 'USD',
                price_amount: 0.95,
                allow_balance_pay: true,
                allow_wallet_overflow: true,
                stripe_price_id: 'stripe',
                creem_product_id: 'creem',
                waffo_pancake_product_id: 'waffo',
              },
            }}
            enableOnlineTopUp
            epayMethods={[{ type: 'local' }]}
            enableCreem
            enableStripe
            enableWaffoPancake
          />
        </QueryClientProvider>
      )
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name }))
      })
      expect(pay).toHaveBeenCalledExactlyOnceWith({
        plan_id: 1,
        expected_price: 0.95,
        ...(method === 'paySubscriptionEpay'
          ? { payment_method: 'local', expected_money: '6.94' }
          : {}),
      })
      expect(close).toHaveBeenCalledWith(false)
      expect(refresh).toHaveBeenCalledOnce()
    } finally {
      pay.mockRestore()
    }
  }
)

test('a rejected plan is unavailable until a new quote has loaded', async () => {
  const plan = {
    ...PLAN_FORM_DEFAULTS,
    id: 1,
    title: 'Monthly',
    currency: 'USD',
    price_amount: 4,
    allow_balance_pay: true,
  }
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  let next!: (data: unknown) => void
  const delayed = new Promise((resolve) => {
    next = resolve
  })
  let reads = 0
  const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url !== '/api/subscription/plans') {
      return {
        data: {
          success: true,
          data: { subscriptions: [], all_subscriptions: [] },
        },
      }
    }
    if (++reads === 1) return { data: { success: true, data: [{ plan }] } }
    return { data: await delayed }
  })
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValueOnce({ data: { success: false, code: 'PRICE_CHANGED' } })
    .mockResolvedValue({ data: { success: true } })
  try {
    render(
      <QueryClientProvider client={client}>
        <SubscriptionPlansCard topupInfo={null} userQuota={6000000} />
      </QueryClientProvider>
    )
    fireEvent.click(
      await screen.findByRole('button', { name: 'Subscribe Now' })
    )
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Pay with Balance' }))
    })
    expect(post).toHaveBeenCalledTimes(1)
    expect(reads).toBe(2)
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Subscribe Now' })).toBeNull()
    )
    await act(async () =>
      next({ success: true, data: [{ plan: { ...plan, price_amount: 5 } }] })
    )
    fireEvent.click(
      await screen.findByRole('button', { name: 'Subscribe Now' })
    )
    expect(post).toHaveBeenCalledTimes(1)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Pay with Balance' }))
    })
    expect(post.mock.calls.at(-1)?.[1]).toEqual({
      plan_id: 1,
      expected_price: 5,
    })
  } finally {
    get.mockRestore()
    post.mockRestore()
    client.clear()
  }
})
