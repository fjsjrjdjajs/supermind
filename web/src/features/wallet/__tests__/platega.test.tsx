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
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { formatQuota } from '@/lib/format'
import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import { BillingHistoryDialog } from '../components/dialogs/billing-history-dialog'
import { PlategaPayment, PlategaCheck } from '../components/platega-payment'
import { estimatePlategaQuota } from '../lib/payment'

afterEach(() => {
  vi.restoreAllMocks()
  useSystemConfigStore
    .getState()
    .setConfig({ currency: { ...DEFAULT_CURRENCY_CONFIG } })
})

it.each([
  { rubles: 500, rate: '100', quota: 2500000, credit: '$5' },
  { rubles: 2059, rate: '80.07', quota: 12857500, credit: '$25.72' },
  { rubles: 10, rate: '95', quota: 52632, credit: '$0.1053' },
])(
  'shows the same USD credit before and after a $rubles RUB payment at $rate',
  async ({ rubles, rate, quota, credit }) => {
    useSystemConfigStore.getState().setConfig({
      currency: {
        ...DEFAULT_CURRENCY_CONFIG,
        quotaDisplayType: 'USD',
        usdExchangeRate: 93,
        customCurrencyExchangeRate: 7,
      },
    })
    expect(formatQuota(quota)).toBe(credit)
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        data: {
          total: 1,
          items: [
            {
              id: 1,
              status: 'success',
              amount: quota,
              money: rubles,
              trade_no: 'SM-usd',
              payment_method: 'platega',
              payment_provider: 'platega',
              create_time: 1,
            },
          ],
        },
      },
    })
    render(
      <QueryClientProvider client={new QueryClient()}>
        <PlategaPayment
          settings={{ rate, minimum: rubles, maximum: 1000000 }}
        />
        <BillingHistoryDialog open onOpenChange={vi.fn()} />
      </QueryClientProvider>
    )
    await screen.findByText('SM-usd')
    expect(document.querySelector('#platega-credit')).toHaveTextContent(credit)
    expect(screen.getByText(credit)).toBeInTheDocument()
    expect(screen.getByText(/₽/)).toBeInTheDocument()
  }
)

it('rounds decimal rates to the same whole wallet units as the server', () => {
  expect(estimatePlategaQuota(500, '95', 500000)).toBe(2631579)
  expect(estimatePlategaQuota(1000, '90', 500000)).toBe(5555556)
  expect(estimatePlategaQuota(500, '92.50', 500000)).toBe(2702703)
  expect(estimatePlategaQuota(1, '64', 500000)).toBe(7813)
  expect(estimatePlategaQuota(500, '95', 100)).toBe(526)
  expect(estimatePlategaQuota(1, '5', 2.5)).toBe(1)
  expect(estimatePlategaQuota(1000000, '100', 500000)).toBe(5000000000)
  expect(estimatePlategaQuota(1000000, '0.000001', 500000)).toBeNull()
  expect(estimatePlategaQuota(500, '0', 500000)).toBeNull()
})

it('limits whole RUB amounts and retries a failed checkout with the same request ID', async () => {
  const user = userEvent.setup()
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: false, message: 'Temporary error' } })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PlategaPayment
        settings={{ rate: '100', minimum: 50, maximum: 1000000 }}
      />
    </QueryClientProvider>
  )
  const input = screen.getByRole('spinbutton', {
    name: 'Platega payment in RUB',
  })
  const button = screen.getByRole('button', { name: 'Pay with Platega' })
  for (const value of ['49', '100.1', '1000001']) {
    await user.clear(input)
    await user.type(input, value)
    expect(button).toBeDisabled()
  }
  await user.clear(input)
  await user.type(input, '500')
  await user.click(button)
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
  await waitFor(() => expect(button).toBeEnabled())
  await user.click(button)
  await waitFor(() => expect(post).toHaveBeenCalledTimes(2))
  expect(post.mock.calls[0]).toEqual([
    '/api/user/platega/pay',
    { rate: '100', rubles: 500, request_id: expect.any(String) },
  ])
  expect(post.mock.calls[1]).toEqual(post.mock.calls[0])
})

it('refreshes history and wallet after a server-side payment check', async () => {
  const client = new QueryClient()
  const refresh = vi.fn()
  const invalidate = vi.spyOn(client, 'invalidateQueries')
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true, data: { status: 'success' } } })
  render(
    <QueryClientProvider client={client}>
      <PlategaCheck trade='SM-test' refresh={refresh} />
    </QueryClientProvider>
  )
  await userEvent.click(screen.getByRole('button', { name: 'Check payment' }))
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce())
  expect(post).toHaveBeenCalledWith('/api/user/platega/check', {
    trade_no: 'SM-test',
  })
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['user', 'self'] })
})
