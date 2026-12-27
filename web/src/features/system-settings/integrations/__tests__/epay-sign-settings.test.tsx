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
import { useState, type ComponentProps } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { PHONE_LAYOUT_QUERY } from '@/hooks/use-mobile'
import { api } from '@/lib/api'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { SettingsPageProvider } from '../../components/settings-page-context'
import { PaymentSettingsSection } from '../payment-settings-section'

type PaymentProps = ComponentProps<typeof PaymentSettingsSection>
type PaymentValues = PaymentProps['defaultValues']

const defaults: PaymentValues = {
  PayAddress: 'https://pay.example.com',
  EpayId: '1001',
  EpayKey: '',
  EpaySignType: 'MD5',
  EpayMerchantPrivateKey: '',
  EpayPlatformPublicKey: '',
  Price: 7.3,
  MinTopUp: 1,
  CustomCallbackAddress: '',
  PayMethods: '[]',
  AmountOptions: '[]',
  AmountDiscount: '{}',
  StripeApiSecret: '',
  StripeWebhookSecret: '',
  StripePriceId: '',
  StripeUnitPrice: 8,
  StripeMinTopUp: 1,
  StripePromotionCodesEnabled: false,
  CreemApiKey: '',
  CreemWebhookSecret: '',
  CreemTestMode: false,
  CreemProducts: '[]',
}

function PaymentFixture(props: { values: PaymentValues }) {
  const [actions, setActions] = useState<HTMLDivElement | null>(null)
  return (
    <SettingsPageProvider actionsContainer={actions}>
      <div ref={setActions} />
      <PaymentSettingsSection
        defaultValues={props.values}
        waffoDefaultValues={{
          WaffoEnabled: false,
          WaffoApiKey: '',
          WaffoPrivateKey: '',
          WaffoPublicCert: '',
          WaffoSandboxPublicCert: '',
          WaffoSandboxApiKey: '',
          WaffoSandboxPrivateKey: '',
          WaffoSandbox: false,
          WaffoMerchantId: '',
          WaffoCurrency: 'USD',
          WaffoUnitPrice: 1,
          WaffoMinTopUp: 2,
          WaffoNotifyUrl: '',
          WaffoReturnUrl: '',
          WaffoPayMethods: '[]',
        }}
        waffoPancakeDefaultValues={{
          WaffoPancakeMerchantID: '',
          WaffoPancakePrivateKey: '',
          WaffoPancakeReturnURL: '',
        }}
      />
    </SettingsPageProvider>
  )
}

async function openEpayTab(values: Partial<PaymentValues> = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <PaymentFixture values={{ ...defaults, ...values }} />
    </QueryClientProvider>
  )
  const user = userEvent.setup()
  await user.click(screen.getByRole('tab', { name: 'Epay' }))
  return user
}

afterEach(() => vi.restoreAllMocks())

it('limits top-up minima in whole USD and leaves an old minimum on another tab untouched', async () => {
  const request = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const user = await openEpayTab({ StripeMinTopUp: 10001 })
  await user.click(screen.getByRole('tab', { name: 'General' }))
  const input = screen.getByLabelText('Minimum top-up (USD)')
  const save = screen.getByRole('button', { name: 'Save all settings' })
  for (const value of ['1.5', '10001']) {
    fireEvent.change(input, { target: { value } })
    await user.click(save)
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(request).not.toHaveBeenCalled()
  }
  fireEvent.change(input, { target: { value: '10000' } })
  await user.click(save)
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith('/api/option/', {
      key: 'MinTopUp',
      value: 10000,
    })
  )
  expect(request).toHaveBeenCalledTimes(1)
})

it('allows a USD minimum only when it can be reached with whole tokens', async () => {
  const { config, setConfig } = useSystemConfigStore.getState()
  setConfig({
    currency: {
      ...config.currency,
      quotaDisplayType: 'TOKENS',
      quotaPerUnit: 2.10006,
    },
  })
  try {
    const request = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true } })
    const user = await openEpayTab()
    await user.click(screen.getByRole('tab', { name: 'General' }))
    const input = screen.getByLabelText('Minimum top-up (USD)')
    const save = screen.getByRole('button', { name: 'Save all settings' })
    fireEvent.change(input, { target: { value: '10000' } })
    await user.click(save)
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(request).not.toHaveBeenCalled()
    fireEvent.change(input, { target: { value: '9999' } })
    await user.click(save)
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith('/api/option/', {
        key: 'MinTopUp',
        value: 9999,
      })
    )
  } finally {
    setConfig(config)
  }
})

it('keeps Waffo’s positive minimum and blocks amounts above the USD limit', async () => {
  const request = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const user = await openEpayTab()
  await user.click(screen.getByRole('tab', { name: 'Waffo' }))
  const input = screen.getByLabelText('Minimum top-up quantity (USD)')
  const save = screen.getByRole('button', { name: 'Save all settings' })
  for (const value of ['0', '10001']) {
    fireEvent.change(input, { target: { value } })
    await user.click(save)
    await waitFor(() => expect(input).toHaveAttribute('aria-invalid', 'true'))
    expect(input).toHaveAccessibleDescription(/Must be at (least|most)/)
    expect(request).not.toHaveBeenCalled()
  }
  fireEvent.change(input, { target: { value: '1' } })
  await user.click(save)
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith('/api/option/', {
      key: 'WaffoMinTopUp',
      value: 1,
    })
  )
})

it('keeps Waffo minimums in request units in token mode', async () => {
  const { config, setConfig } = useSystemConfigStore.getState()
  setConfig({
    currency: {
      ...config.currency,
      quotaDisplayType: 'TOKENS',
      quotaPerUnit: 500_000,
    },
  })
  try {
    const request = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true } })
    const user = await openEpayTab()
    await user.click(screen.getByRole('tab', { name: 'Waffo' }))
    const input = screen.getByLabelText('Minimum top-up quantity (tokens)')
    const save = screen.getByRole('button', { name: 'Save all settings' })
    fireEvent.change(input, { target: { value: '5000000001' } })
    await user.click(save)
    await waitFor(() =>
      expect(input).toHaveAccessibleDescription(/5,000,000,000/)
    )
    expect(request).not.toHaveBeenCalled()
    fireEvent.change(input, { target: { value: '500000' } })
    await user.click(save)
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith('/api/option/', {
        key: 'WaffoMinTopUp',
        value: 500_000,
      })
    )
  } finally {
    setConfig(config)
  }
})

describe('Epay signature type', () => {
  it('shows only the MD5 secret by default and only the RSA keys after choosing RSA', async () => {
    const user = await openEpayTab()
    expect(
      screen.queryByText('Compliance confirmation required')
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('combobox', { name: 'Signature type' })
    ).toHaveTextContent('MD5')
    expect(screen.getByLabelText('Epay secret key')).toHaveAttribute(
      'type',
      'password'
    )
    expect(
      screen.queryByRole('textbox', { name: 'Merchant private key' })
    ).not.toBeInTheDocument()

    await user.click(screen.getByRole('combobox', { name: 'Signature type' }))
    await user.click(screen.getByRole('option', { name: 'RSA' }))

    expect(screen.queryByLabelText('Epay secret key')).not.toBeInTheDocument()
    expect(
      screen.getByRole('textbox', { name: 'Merchant private key' })
    ).toBeVisible()
    expect(
      screen.getByRole('textbox', { name: 'Platform public key' })
    ).toBeVisible()
  })

  it('saves both RSA keys before switching the signature type', async () => {
    const request = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true } })
    const user = await openEpayTab()
    await user.click(screen.getByRole('combobox', { name: 'Signature type' }))
    await user.click(screen.getByRole('option', { name: 'RSA' }))
    await user.type(
      screen.getByRole('textbox', { name: 'Merchant private key' }),
      ' merchant-private-key\n'
    )
    await user.type(
      screen.getByRole('textbox', { name: 'Platform public key' }),
      'platform-public-key'
    )

    await user.click(screen.getByRole('button', { name: 'Save all settings' }))

    await waitFor(() => expect(request).toHaveBeenCalledTimes(3))
    expect(request.mock.calls.map((call) => call[1])).toEqual([
      {
        key: 'payment_setting.epay_merchant_private_key',
        value: 'merchant-private-key',
      },
      {
        key: 'payment_setting.epay_platform_public_key',
        value: 'platform-public-key',
      },
      { key: 'payment_setting.epay_sign_type', value: 'RSA' },
    ])
  })

  it('keeps saved RSA keys when switching back to MD5 with blank key fields', async () => {
    const request = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true } })
    const user = await openEpayTab({
      EpaySignType: 'RSA',
      EpayPlatformPublicKey: 'saved-platform-public-key',
    })
    expect(
      screen.getByRole('textbox', { name: 'Merchant private key' })
    ).toHaveValue('')
    expect(
      screen.getByRole('textbox', { name: 'Platform public key' })
    ).toHaveValue('saved-platform-public-key')

    await user.click(screen.getByRole('combobox', { name: 'Signature type' }))
    await user.click(screen.getByRole('option', { name: 'MD5' }))
    await user.click(screen.getByRole('button', { name: 'Save all settings' }))

    await waitFor(() =>
      expect(request).toHaveBeenCalledWith('/api/option/', {
        key: 'payment_setting.epay_sign_type',
        value: 'MD5',
      })
    )
    expect(request).toHaveBeenCalledTimes(1)
  })
})

it('saves Platega separately without copying a stored secret into the form', async () => {
  const user = await openEpayTab()
  const settings = {
    enabled: false,
    configured: true,
    merchant_id: '11111111-2222-4333-8444-555555555555',
    rate: '100',
    minimum: 50,
  }
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: settings },
  })
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: { ...settings, enabled: true } },
  })
  await user.click(screen.getByRole('tab', { name: 'Platega' }))
  const key = await screen.findByLabelText('Platega API key')
  expect(key).toHaveValue('')
  expect(screen.getByLabelText('Callback URL')).toHaveValue(
    `${window.location.origin}/api/platega/webhook`
  )
  await user.click(
    screen.getByRole('switch', { name: 'Enable Platega wallet payments' })
  )
  await user.click(
    screen.getByRole('button', { name: 'Save Platega settings' })
  )
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/api/option/platega', {
      merchant_id: settings.merchant_id,
      secret: '',
      enabled: true,
      auto_rate: false,
      rate: '100',
      minimum: 50,
    })
  )
  expect(post).toHaveBeenCalledTimes(1)
})

it('prevents a Platega minimum that would disable all payments at the active official rate', async () => {
  const user = await openEpayTab()
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        enabled: true,
        configured: true,
        auto_rate: true,
        rate: '100',
        minimum: 50,
        cbr_valid: true,
        cbr: { rate: '80', date: '2026-12-01', checked_at: 1_796_100_000 },
      },
    },
  })
  const post = vi.spyOn(api, 'post')
  await user.click(screen.getByRole('tab', { name: 'Platega' }))
  const minimum = await screen.findByLabelText('Minimum payment in RUB')
  const save = screen.getByRole('button', { name: 'Save Platega settings' })
  fireEvent.change(minimum, { target: { value: '800001' } })
  expect(minimum).toHaveAttribute('aria-invalid', 'true')
  expect(minimum).toHaveAccessibleDescription(/800,000/)
  expect(save).toBeDisabled()
  await user.click(save)
  expect(post).not.toHaveBeenCalled()
  fireEvent.change(minimum, { target: { value: '800000' } })
  expect(save).toBeEnabled()
  fireEvent.change(minimum, { target: { value: '1000' } })
  expect(
    screen.getByText('Payment must be between 1,000 and 800,000 RUB')
  ).toBeVisible()
  fireEvent.change(screen.getByLabelText('Wallet credit in USD'), {
    target: { value: '10000' },
  })
  expect(screen.getByText('800,000.00 ₽')).toBeVisible()
})

it('switches Platega to the official rate and restores the saved manual rate', async () => {
  const user = await openEpayTab()
  const settings = {
    enabled: true,
    auto_rate: false,
    configured: true,
    merchant_id: '11111111-2222-4333-8444-555555555555',
    rate: '99.50',
    minimum: 100,
  }
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: settings },
  })
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: {
        ...settings,
        auto_rate: true,
        cbr_valid: true,
        cbr: { rate: '83.4818', date: '2026-12-15', checked_at: 1797323521 },
      },
    },
  })
  await user.click(screen.getByRole('tab', { name: 'Platega' }))
  const toggle = await screen.findByRole('switch', {
    name: 'Use the Bank of Russia USD rate',
  })
  await user.click(toggle)
  expect(screen.queryByLabelText('RUB per USD of wallet balance')).toBeNull()
  await user.click(
    screen.getByRole('button', { name: 'Save Platega settings' })
  )
  await screen.findByText(
    /Bank of Russia rate on 2026-12-15 · 1 USD = 83.4818 ₽/
  )
  expect(screen.getByText(/Last successful check/)).toBeVisible()
  expect(post).toHaveBeenCalledWith(
    '/api/option/platega',
    expect.objectContaining({ auto_rate: true, secret: '' })
  )
  await user.click(toggle)
  expect(screen.getByLabelText('RUB per USD of wallet balance')).toHaveValue(
    '99.50'
  )
})

vi.mock('../platega-rate-chart', () => ({
  default: ({ points }: { points: unknown[] }) => (
    <span>{points.length} points</span>
  ),
}))

it('loads the reference before setup, changes the period and previews a draft without saving', async () => {
  const user = await openEpayTab()
  const settings = {
    enabled: false,
    configured: false,
    auto_rate: false,
    merchant_id: '',
    rate: '',
    minimum: 100,
  }
  const rates = Array.from({ length: 30 }, (_, i) => ({
    date: `2026-11-${String(i + 1).padStart(2, '0')}`,
    rate: i < 23 ? '80' : '83.4818',
  }))
  const get = vi.spyOn(api, 'get').mockImplementation(async (url) => ({
    data: {
      success: true,
      data: url.endsWith('?view=rates')
        ? { rates, effective_date: '2026-11-30', checked_at: 1796036400 }
        : settings,
    },
  }))
  const post = vi.spyOn(api, 'post')
  await user.click(screen.getByRole('tab', { name: 'Platega' }))
  await screen.findByText('30 points')
  expect(get).toHaveBeenCalledWith(
    '/api/option/platega?view=rates',
    expect.anything()
  )
  expect(screen.getByText('834.82 ₽')).toBeVisible()
  expect(screen.getByText('CBR estimate')).toBeVisible()
  expect(screen.getByText('+4.35%')).toBeVisible()
  await user.click(screen.getByText('7 days'))
  expect(screen.getByText('7 points')).toBeVisible()
  expect(screen.queryByText('+4.35%')).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Use current rate' }))
  const rate = screen.getByLabelText('RUB per USD of wallet balance')
  expect(rate).toHaveValue('83.4818')
  await user.clear(rate)
  await user.type(rate, '90,00')
  expect(screen.getByText('+7.81%')).toBeVisible()
  expect(screen.getByText('Draft rate')).toBeVisible()
  await user.click(screen.getByRole('button', { name: '$25' }))
  expect(screen.getByText('2,250.00 ₽')).toBeVisible()
  const credit = screen.getByLabelText('Wallet credit in USD')
  await user.clear(credit)
  await user.type(credit, '1')
  expect(screen.getByText(/Payment must be between/)).toBeVisible()
  await user.type(credit, ',002')
  expect(screen.getByText('Invalid top-up amount')).toBeVisible()
  expect(post).not.toHaveBeenCalled()
})

it('keeps the active store quote separate from the reference and tolerates a missing archive', async () => {
  const user = await openEpayTab()
  const settings = {
    enabled: true,
    auto_rate: true,
    configured: true,
    merchant_id: '',
    minimum: 1,
    rate: '91',
    cbr_valid: true,
    cbr: { rate: '85', date: '2026-11-29', checked_at: 1796036400 },
  }
  const get = vi.spyOn(api, 'get').mockImplementation(async (url) => ({
    data: {
      success: true,
      data: url.endsWith('?view=rates') ? { rates: null } : settings,
    },
  }))
  await user.click(screen.getByRole('tab', { name: 'Platega' }))
  await screen.findByText('Rate history is unavailable')
  expect(screen.getByText('850.00 ₽')).toBeVisible()
  get.mockResolvedValue({
    data: {
      success: true,
      data: {
        rates: [
          { rate: '80', date: '2026-11-29' },
          { rate: '81', date: '2026-11-30' },
        ],
        cached: true,
        effective_date: '2026-11-30',
      },
    },
  })
  await user.click(screen.getByRole('button', { name: 'Try again' }))
  await screen.findByText('Cached rate')
  expect(screen.getByText('850.00 ₽')).toBeVisible()
  expect(screen.getByText('+4.94%')).toBeVisible()
})

it('switches payment sections on a phone without submitting the payment form', async () => {
  const media = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...media(query),
    matches: query === PHONE_LAYOUT_QUERY,
  }))
  const request = vi.spyOn(api, 'put')
  const user = userEvent.setup()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PaymentFixture values={defaults} />
    </QueryClientProvider>
  )
  const picker = screen.getByRole('combobox', { name: 'Payment Gateway' })
  await user.click(picker)
  expect(
    screen.getAllByRole('option').map((option) => option.textContent)
  ).toEqual([
    'General',
    'Epay',
    'Stripe',
    'Creem',
    'Waffo Pancake',
    'Waffo',
    'Platega',
  ])
  await user.click(screen.getByRole('option', { name: 'Epay' }))
  expect(screen.getByRole('tabpanel', { name: 'Epay' })).toBeVisible()
  expect(picker).toHaveTextContent('Epay')
  expect(request).not.toHaveBeenCalled()
})
