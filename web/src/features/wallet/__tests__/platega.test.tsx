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
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { afterEach, expect, it, vi } from 'vitest'

import en from '@/i18n/locales/en.json'
import ru from '@/i18n/locales/ru.json'
import { api } from '@/lib/api'
import { formatQuota } from '@/lib/format'
import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import { BillingHistoryDialog } from '../components/dialogs/billing-history-dialog'
import { PlategaPayment, PlategaCheck } from '../components/platega-payment'
import { estimatePlategaQuota, quotePlategaUSD } from '../lib/payment'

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
              // Older Platega orders stored the RUB amount without a code.
              payment_currency: rubles === 500 ? undefined : 'RUB',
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
    expect(
      screen.getAllByText(`RUB ${rubles.toLocaleString('en')}`)
    ).toHaveLength(2)
  }
)

it.each([
  ['ru', '8 348,18 RUB'],
  ['en', 'RUB 8,348.18'],
  ['not_a_locale', 'RUB 8,348.18'],
])(
  'shows the computed price and keeps the range visible in %s',
  async (lng, expected) => {
    const language = createInstance()
    await language.init({
      lng,
      resources: { en, ru },
      fallbackLng: 'en',
      nsSeparator: false,
    })
    render(
      <QueryClientProvider client={new QueryClient()}>
        <I18nextProvider i18n={language}>
          <PlategaPayment
            settings={{
              rate: '83.4818',
              minimum: 50,
              maximum: 10000,
              usd_checkout: true,
            }}
          />
        </I18nextProvider>
      </QueryClientProvider>
    )
    const input = screen.getByLabelText(language.t('Wallet credit in USD'))
    fireEvent.change(input, { target: { value: '100' } })
    expect(screen.getByText(expected)).toBeVisible()
    expect(
      screen.getByRole('button', { name: language.t('Enter credit in USD') })
    ).toHaveAttribute('aria-pressed', 'true')
    const description = document.querySelector('#platega-range')
    expect(description).toHaveTextContent(lng === 'ru' ? '83,4818' : '83.4818')
    expect(description).toHaveTextContent(/10[ ,]000/)
    fireEvent.change(input, { target: { value: '120' } })
    expect(description).toHaveTextContent(/10[ ,]000/)
    expect(
      screen.getByRole('button', { name: language.t('Pay with Platega') })
    ).toBeDisabled()
  }
)

it('distinguishes unrepresentable wallet credit from an out-of-range payment', () => {
  useSystemConfigStore.getState().setConfig({
    currency: { ...DEFAULT_CURRENCY_CONFIG, quotaPerUnit: 2.5 },
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PlategaPayment
        settings={{
          rate: '100',
          minimum: 1,
          maximum: 10000,
          usd_checkout: true,
        }}
      />
    </QueryClientProvider>
  )
  const usd = screen.getByLabelText('Wallet credit in USD')
  fireEvent.change(usd, { target: { value: '1.01' } })
  expect(usd).toHaveAccessibleDescription(/Invalid top-up amount/)
  expect(
    screen.getByRole('button', { name: 'Pay with Platega' })
  ).toBeDisabled()
  fireEvent.change(usd, { target: { value: '100.01' } })
  expect(usd).toHaveAccessibleDescription(
    /maximum amount per operation is 10,000\s*₽/
  )
  fireEvent.change(usd, { target: { value: '2' } })
  expect(screen.getByRole('button', { name: 'Pay with Platega' })).toBeEnabled()
})

it('rounds decimal rates to the same whole wallet units as the server', () => {
  expect(estimatePlategaQuota(500, '95', 500000)).toBe(2631579)
  expect(estimatePlategaQuota(1000, '90', 500000)).toBe(5555556)
  expect(estimatePlategaQuota(500, '92.50', 500000)).toBe(2702703)
  expect(estimatePlategaQuota(1, '64', 500000)).toBe(7813)
  expect(estimatePlategaQuota(500, '95', 100)).toBe(526)
  expect(estimatePlategaQuota(1, '5', 2.5)).toBe(1)
  expect(estimatePlategaQuota(10000, '100', 500000)).toBe(50000000)
  expect(estimatePlategaQuota(10001, '100', 500000)).toBeNull()
  // With coarse units an excessive nominal credit could round to the limit.
  expect(estimatePlategaQuota(834819, '83.4818', 1)).toBeNull()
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
  for (const value of ['49', '100.1', '10001']) {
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

it('caps the credit in USD and RUB even below the Platega payment ceiling', async () => {
  useSystemConfigStore.getState().setConfig({
    currency: {
      ...DEFAULT_CURRENCY_CONFIG,
      quotaDisplayType: 'CUSTOM',
      customCurrencySymbol: '₽',
      customCurrencyExchangeRate: 90,
    },
  })
  const post = vi.spyOn(api, 'post')
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PlategaPayment
        settings={{
          rate: '0.834818',
          minimum: 1,
          maximum: 1000000,
          usd_checkout: true,
        }}
      />
    </QueryClientProvider>
  )
  const button = screen.getByRole('button', { name: 'Pay with Platega' })
  const usd = screen.getByLabelText('Wallet credit in USD')
  fireEvent.change(usd, { target: { value: '10000.00' } })
  expect(button).toBeEnabled()
  fireEvent.change(usd, { target: { value: '10000.01' } })
  expect(button).toBeDisabled()
  expect(usd).toHaveAccessibleDescription(/maximum amount per operation/i)
  expect(usd).toHaveAccessibleDescription(/10,000\s*USD/)
  await userEvent.click(
    screen.getByRole('button', { name: 'Enter payment in RUB' })
  )
  const rub = screen.getByLabelText('Platega payment in RUB')
  fireEvent.change(rub, { target: { value: '8348' } })
  expect(button).toBeEnabled()
  fireEvent.change(rub, { target: { value: '8349' } })
  expect(button).toBeDisabled()
  expect(rub).toHaveAccessibleDescription(/maximum amount per operation/i)
  expect(rub).toHaveAccessibleDescription(/8,348\s*₽/)
  expect(post).not.toHaveBeenCalled()
})

it('allows the last kopecks of a USD checkout but only whole rubles in RUB mode', async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PlategaPayment
        settings={{
          rate: '0.834817',
          minimum: 1,
          maximum: 8348,
          maximum_kopecks: 834817,
          usd_checkout: true,
        }}
      />
    </QueryClientProvider>
  )
  const pay = screen.getByRole('button', { name: 'Pay with Platega' })
  fireEvent.change(screen.getByLabelText('Wallet credit in USD'), {
    target: { value: '10000' },
  })
  expect(pay).toBeEnabled()
  await userEvent.click(
    screen.getByRole('button', { name: 'Enter payment in RUB' })
  )
  const rubles = screen.getByLabelText('Platega payment in RUB')
  fireEvent.change(rubles, { target: { value: '8349' } })
  expect(pay).toBeDisabled()
  fireEvent.change(rubles, { target: { value: '8348' } })
  expect(pay).toBeEnabled()
})

it('opens with a payable amount when the server ceiling excludes the default USD credit', async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PlategaPayment
        settings={{
          rate: '100',
          minimum: 1,
          maximum: 25,
          maximum_kopecks: 2500,
          usd_checkout: true,
        }}
      />
    </QueryClientProvider>
  )
  const pay = screen.getByRole('button', { name: 'Pay with Platega' })
  expect(screen.getByLabelText('Platega payment in RUB')).toHaveValue(1)
  expect(pay).toBeEnabled()
  await userEvent.click(
    screen.getByRole('button', { name: 'Enter credit in USD' })
  )
  const usd = screen.getByLabelText('Wallet credit in USD')
  fireEvent.change(usd, { target: { value: '0.25' } })
  expect(pay).toBeEnabled()
  expect(screen.getByText('RUB 25')).toBeVisible()
  fireEvent.change(usd, { target: { value: '0.26' } })
  expect(pay).toBeDisabled()
  expect(usd).toHaveAccessibleDescription(/between 1 and 25 RUB/)
})

it('applies the RUB ceiling before rounding a fractional wallet credit', () => {
  useSystemConfigStore.getState().setConfig({
    currency: { ...DEFAULT_CURRENCY_CONFIG, quotaPerUnit: 2.10006 },
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PlategaPayment settings={{ rate: '80', minimum: 80, maximum: 800000 }} />
    </QueryClientProvider>
  )
  const rubles = screen.getByLabelText('Platega payment in RUB')
  const pay = screen.getByRole('button', { name: 'Pay with Platega' })
  fireEvent.change(rubles, { target: { value: '10000' } })
  expect(pay).toBeEnabled()
  fireEvent.change(rubles, { target: { value: '10001' } })
  expect(pay).toBeDisabled()
})

it('rounds USD prices to kopecks without rounding the wallet credit', () => {
  expect(quotePlategaUSD('100', '100.00004', 500000)?.kopecks).toBe(1000000)
  expect(quotePlategaUSD('100', '100.00005', 500000)).toBeNull()
  expect(quotePlategaUSD('10', '83.4818', 500000)).toEqual({
    cents: 1000,
    kopecks: 83482,
    quota: 5000000,
  })
  expect(quotePlategaUSD('1,0', '99.995', 500000)?.kopecks).toBe(10000)
  expect(quotePlategaUSD('1.01', '83.4818', 2.5)).toBeNull()
  for (const value of [
    '0',
    '-1',
    '1e2',
    '1.005',
    '1..2',
    '1,1.1',
    '1000000000001',
  ]) {
    expect(quotePlategaUSD(value, '100', 500000)).toBeNull()
  }
})

it('binds a USD credit to its previewed RUB price and reuses the ID on retry', async () => {
  const user = userEvent.setup()
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: false, message: 'Temporary error' } })
  const client = new QueryClient()
  const invalidate = vi.spyOn(client, 'invalidateQueries')
  render(
    <QueryClientProvider client={client}>
      <PlategaPayment
        settings={{
          rate: '83.4818',
          minimum: 100,
          maximum: 1000000,
          usd_checkout: true,
        }}
      />
    </QueryClientProvider>
  )
  const input = screen.getByLabelText('Wallet credit in USD')
  const button = screen.getByRole('button', { name: 'Pay with Platega' })
  expect(screen.getByText('Amount due')).toBeVisible()
  expect(screen.getByText('RUB 834.82')).toBeVisible()
  fireEvent.change(input, { target: { value: '120' } })
  expect(button).toBeDisabled()
  expect(input).toHaveAccessibleDescription(/10,000.*RUB/)
  for (const value of ['1', '100000', '10,005']) {
    await user.clear(input)
    await user.type(input, value)
    expect(button).toBeDisabled()
  }
  await user.clear(input)
  await user.type(input, '10,00')
  await user.click(button)
  await waitFor(() =>
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['wallet-topup-info'] })
  )
  await waitFor(() => expect(button).toBeEnabled())
  await user.click(button)
  await waitFor(() => expect(post).toHaveBeenCalledTimes(2))
  expect(post.mock.calls[0]).toEqual([
    '/api/user/platega/pay',
    {
      usd_cents: 1000,
      expected_kopecks: 83482,
      rate: '83.4818',
      request_id: expect.any(String),
    },
  ])
  expect(post.mock.calls[1]).toEqual(post.mock.calls[0])
  await waitFor(() => expect(button).toBeEnabled())
  await user.click(screen.getByRole('button', { name: 'Enter payment in RUB' }))
  expect(screen.getByLabelText('Platega payment in RUB')).toHaveValue(100)
})

it('reuses the order after a lost response and starts a new order only on explicit server instruction', async () => {
  const post = vi
    .spyOn(api, 'post')
    .mockRejectedValueOnce(new Error('Network error'))
    .mockResolvedValueOnce({
      data: {
        success: false,
        code: 'PLATEGA_NEW_ORDER_REQUIRED',
        message: 'Create a new order',
      },
    })
    .mockResolvedValueOnce({
      data: { success: false, message: 'Temporary error' },
    })
  const client = new QueryClient()
  const settings = { rate: '100', minimum: 100, maximum: 10000 }
  render(
    <QueryClientProvider client={client}>
      <PlategaPayment settings={settings} />
    </QueryClientProvider>
  )
  const pay = screen.getByRole('button', { name: 'Pay with Platega' })
  await userEvent.click(pay)
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
  const first = post.mock.calls[0][1] as { request_id: string }
  await waitFor(() => expect(pay).toBeEnabled())
  await userEvent.click(pay)
  await waitFor(() => expect(post).toHaveBeenCalledTimes(2))
  expect(post.mock.calls[1][1]).toEqual({
    rubles: 100,
    rate: '100',
    request_id: first.request_id,
  })
  await waitFor(() => expect(pay).toBeEnabled())
  await userEvent.click(pay)
  await waitFor(() => expect(post).toHaveBeenCalledTimes(3))
  const next = post.mock.calls[2][1] as { request_id: string }
  expect(next.request_id).toEqual(expect.any(String))
  expect(next.request_id).not.toBe(first.request_id)
})
