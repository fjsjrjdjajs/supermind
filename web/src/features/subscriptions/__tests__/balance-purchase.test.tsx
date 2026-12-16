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
import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import * as dialog from '@/components/dialog'
import { subscriptionBalanceCost } from '@/features/wallet/lib/payment'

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
  const purchase = (open: boolean) => (
    <QueryClientProvider client={client}>
      <SubscriptionPurchaseDialog
        open={open}
        onOpenChange={onOpenChange}
        userQuota={6_105_000}
        purchaseLimit={0}
        plan={{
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
    const controls = [
      pay,
      screen.getByRole('button', { name: 'Stripe' }),
      screen.getByRole('button', { name: 'Creem' }),
      screen.getByRole('button', { name: 'Waffo Pancake' }),
      screen.getByRole('button', { name: 'Pay' }),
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
    rerender(purchase(false))
    for (const control of controls) expect.soft(control).toBeDisabled()
    await act(async () => {
      fireEvent.click(pay)
    })
    expect(balance).toHaveBeenCalledTimes(2)
    rerender(purchase(true))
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
