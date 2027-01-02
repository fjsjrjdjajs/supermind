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
  createRouter,
  RouterContextProvider,
} from '@tanstack/react-router'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState, type ComponentProps } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { PHONE_LAYOUT_QUERY } from '@/hooks/use-mobile'
import { api } from '@/lib/api'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { SettingsPageProvider } from '../../components/settings-page-context'
import { useSystemOptions } from '../../hooks/use-system-options'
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

function paymentRouter() {
  return createRouter({
    routeTree: createRootRoute(),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
}

function PaymentFixture(props: {
  values: PaymentValues
  methods?: string
  product?: string
  pancakeConfigured?: boolean
  router?: ReturnType<typeof paymentRouter>
}) {
  const [router] = useState(() => props.router ?? paymentRouter())
  const [actions, setActions] = useState<HTMLDivElement | null>(null)
  return (
    <RouterContextProvider router={router}>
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
            WaffoCurrency: '',
            WaffoUnitPrice: 1,
            WaffoMinTopUp: 2,
            WaffoNotifyUrl: '',
            WaffoReturnUrl: '',
            WaffoPayMethods: props.methods ?? '[]',
          }}
          waffoPancakeProvisionedStoreID={
            props.pancakeConfigured ? 'store' : undefined
          }
          waffoPancakeProvisionedProductID={
            props.pancakeConfigured ? (props.product ?? 'product') : undefined
          }
          waffoPancakeDefaultValues={{
            WaffoPancakeMerchantID: props.pancakeConfigured
              ? 'test-merchant'
              : '',
            WaffoPancakePrivateKey: '',
            WaffoPancakeReturnURL: '',
          }}
        />
      </SettingsPageProvider>
    </RouterContextProvider>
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
  const save = screen.getByRole('button', { name: 'Save' })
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
    const save = screen.getByRole('button', { name: 'Save' })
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

it('labels both Waffo environments and displays the default currency without writing settings', async () => {
  const request = vi.spyOn(api, 'put')
  const user = await openEpayTab()
  await user.click(screen.getByRole('tab', { name: 'Waffo' }))
  const currency = screen.getByLabelText('Currency')
  expect(currency).toHaveValue('USD')
  expect(currency).toHaveAttribute('readonly')
  for (const environment of ['Production', 'Sandbox']) {
    for (const field of ['API Key', 'RSA Private Key', 'Waffo Public Key']) {
      expect(screen.getByLabelText(`${field} (${environment})`)).toBeVisible()
    }
  }
  expect(screen.getByLabelText('Payment return URL')).not.toBe(
    screen.getByLabelText('Callback notification URL')
  )
  const save = screen.getByRole('button', { name: 'Save' })
  expect(save).toBeDisabled()
  const key = screen.getByLabelText('API Key (Production)')
  fireEvent.change(key, { target: { value: '   ' } })
  expect(save).toBeDisabled()
  const returnUrl = screen.getByLabelText('Payment return URL')
  fireEvent.change(returnUrl, {
    target: { value: 'https://example.invalid/long/\r\nreturn' },
  })
  expect(returnUrl).toHaveValue('https://example.invalid/long/return')
  expect(save).toBeEnabled()
  fireEvent.change(returnUrl, { target: { value: '' } })
  expect(save).toBeDisabled()
  expect(request).not.toHaveBeenCalled()
})

it('keeps Waffo’s positive minimum and blocks amounts above the USD limit', async () => {
  const request = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const user = await openEpayTab()
  await user.click(screen.getByRole('tab', { name: 'Waffo' }))
  const input = screen.getByLabelText('Minimum top-up quantity (USD)')
  const save = screen.getByRole('button', { name: 'Save' })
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
    const save = screen.getByRole('button', { name: 'Save' })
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

    await user.click(screen.getByRole('button', { name: 'Save' }))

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
    await user.click(screen.getByRole('button', { name: 'Save' }))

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
    server_address: 'https://payments.example.org/gateway/',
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
  const hint = 'Leave blank to keep the current key'
  expect(key).toHaveAccessibleDescription(hint)
  expect(screen.getByText(hint)).toBeVisible()
  const merchant = screen.getByLabelText('Merchant ID')
  fireEvent.change(merchant, {
    target: { value: `\uFEFF${settings.merchant_id}` },
  })
  expect(key).not.toHaveAccessibleDescription()
  fireEvent.change(merchant, {
    target: { value: `\u0085${settings.merchant_id}` },
  })
  expect(key).toHaveAccessibleDescription(hint)
  fireEvent.change(merchant, { target: { value: settings.merchant_id } })
  expect(screen.getByLabelText('Callback URL')).toHaveValue(
    'https://payments.example.org/gateway/api/platega/webhook'
  )
  await user.click(
    screen.getByRole('switch', { name: 'Enable Platega wallet payments' })
  )
  await user.click(screen.getByRole('button', { name: 'Save' }))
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

it('explains how to correct an invalid checkout address and permits disabling payments', async () => {
  const user = await openEpayTab()
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        enabled: true,
        server_address: 'http://api.example.org',
        rate: '100',
        minimum: 100,
      },
    },
  })
  await user.click(screen.getByRole('tab', { name: 'Platega' }))
  expect(
    await screen.findByText(
      'Set a public HTTPS server address in Site settings to accept Platega payments.'
    )
  ).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Copy callback URL' })).toBeNull()
  expect(
    screen.getByRole('link', { name: 'Documents and support settings' })
  ).toHaveAttribute('href', '/system-settings/site/system-info')
  expect(screen.getByText('Payments paused')).toBeVisible()
  await user.click(
    screen.getByRole('switch', { name: 'Enable Platega wallet payments' })
  )
  expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
})

it('keeps unsaved Platega credentials scoped to their tab and guards the page until saved', async () => {
  const router = paymentRouter()
  const user = userEvent.setup()
  const settings = {
    enabled: false,
    auto_rate: false,
    configured: true,
    merchant_id: 'store',
    rate: '100',
    minimum: 50,
  }
  const get = vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: settings },
  })
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: { ...settings, merchant_id: 'store2' } },
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PaymentFixture values={defaults} router={router} />
    </QueryClientProvider>
  )
  expect(get.mock.calls.some(([url]) => url.includes('/platega'))).toBe(false)
  await user.click(screen.getByRole('tab', { name: 'Platega' }))
  await user.type(await screen.findByLabelText('Merchant ID'), '2')
  expect(screen.queryByText('Key saved')).not.toBeInTheDocument()
  expect(
    screen.getByLabelText('Platega API key')
  ).not.toHaveAccessibleDescription()
  await user.type(screen.getByLabelText('Platega API key'), 'example')
  await user.click(screen.getByRole('button', { name: 'Show password' }))
  await user.click(screen.getByRole('tab', { name: 'Stripe' }))
  expect(screen.queryByDisplayValue('example')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()

  act(() => router.history.push('/overview'))
  await user.click(await screen.findByRole('button', { name: 'Stay' }))
  expect(router.history.location.pathname).toBe('/')
  await user.click(screen.getByRole('tab', { name: 'Platega' }))
  expect(await screen.findByLabelText('Merchant ID')).toHaveValue('store2')
  const key = screen.getByLabelText('Platega API key')
  expect(key).toHaveAttribute('type', 'password')
  expect(key).toHaveValue('example')
  expect(post).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(key).toHaveValue(''))
  expect(post).toHaveBeenCalledExactlyOnceWith(
    '/api/option/platega',
    expect.objectContaining({ merchant_id: 'store2', secret: 'example' })
  )
  act(() => router.history.push('/overview'))
  await waitFor(() =>
    expect(router.history.location.pathname).toBe('/overview')
  )
})

it('refreshes reverted Platega fields without losing unrelated local changes', async () => {
  const user = await openEpayTab()
  const settings = {
    enabled: false,
    auto_rate: false,
    configured: true,
    merchant_id: 'store',
    rate: '100',
    minimum: 50,
  }
  const get = vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: settings },
  })
  const updated = { ...settings, merchant_id: 'other-store' }
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: { ...updated, minimum: 57 } },
  })
  const tab = screen.getByRole('tab', { name: 'Platega' })
  await user.click(tab)
  const merchant = await screen.findByLabelText('Merchant ID')
  fireEvent.change(merchant, { target: { value: 'temporary' } })
  fireEvent.change(merchant, { target: { value: 'store' } })
  fireEvent.change(screen.getByLabelText('Minimum payment in RUB'), {
    target: { value: '57' },
  })
  await user.click(screen.getByRole('tab', { name: 'Stripe' }))
  get.mockResolvedValue({ data: { success: true, data: updated } })
  await user.click(tab)
  await waitFor(() => {
    expect(screen.getByLabelText('Merchant ID')).toHaveValue('other-store')
  })
  expect(screen.getByLabelText('Minimum payment in RUB')).toHaveValue(57)
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(post).toHaveBeenCalledExactlyOnceWith(
      '/api/option/platega',
      expect.objectContaining({ merchant_id: 'other-store', minimum: 57 })
    )
  )
})

it('saves a rate draft with the latest Platega minimum after a refresh acknowledged the edited minimum', async () => {
  const user = await openEpayTab()
  let settings = {
    enabled: false,
    auto_rate: false,
    configured: false,
    merchant_id: 'store',
    rate: '100',
    minimum: 50,
  }
  vi.spyOn(api, 'get').mockImplementation(async (url) => ({
    data: {
      success: true,
      data: url.endsWith('?view=rates') ? { rates: [] } : settings,
    },
  }))
  const post = vi.spyOn(api, 'post').mockImplementation(async () => ({
    data: { success: true, data: { ...settings, rate: '98.50' } },
  }))
  const platega = screen.getByRole('tab', { name: 'Platega' })
  const stripe = screen.getByRole('tab', { name: 'Stripe' })
  const rate = () => screen.getByLabelText('RUB per USD of wallet balance')

  await user.click(platega)
  fireEvent.change(await screen.findByLabelText('Minimum payment in RUB'), {
    target: { value: '57' },
  })
  expect(
    screen.getByLabelText('Platega API key')
  ).not.toHaveAccessibleDescription()
  fireEvent.change(rate(), { target: { value: '98.' } })

  for (const minimum of [57, 60]) {
    await user.click(stripe)
    settings = { ...settings, minimum, merchant_id: `store-${minimum}` }
    await user.click(platega)
    await waitFor(() =>
      expect(screen.getByLabelText('Merchant ID')).toHaveValue(
        settings.merchant_id
      )
    )
    expect(rate()).toHaveValue('98.')
    expect(screen.getByLabelText('Minimum payment in RUB')).toHaveValue(minimum)
  }
  fireEvent.change(rate(), { target: { value: '98.50' } })
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(post).toHaveBeenCalledExactlyOnceWith(
      '/api/option/platega',
      expect.objectContaining({ minimum: 60, rate: '98.50' })
    )
  )
})

it.each(['restore the ID', 'replace the key'])(
  'blocks saving a Platega key for a merchant replaced by a later refresh until users %s',
  async (recovery) => {
    const user = await openEpayTab()
    let settings = {
      enabled: false,
      auto_rate: false,
      configured: true,
      merchant_id: 'store-a',
      minimum: 50,
      rate: '100',
    }
    vi.spyOn(api, 'get').mockImplementation(async (url) => ({
      data: {
        success: true,
        data: url.endsWith('?view=rates') ? { rates: [] } : settings,
      },
    }))
    const post = vi.spyOn(api, 'post').mockImplementation(async () => ({
      data: { success: true, data: settings },
    }))
    const platega = screen.getByRole('tab', { name: 'Platega' })
    await user.click(platega)
    const merchant = await screen.findByLabelText('Merchant ID')
    const draft = screen.getByLabelText('Platega API key')
    if (recovery === 'restore the ID') {
      await user.type(draft, 'example-b')
      fireEvent.change(merchant, { target: { value: 'store-b' } })
    } else {
      fireEvent.change(merchant, { target: { value: 'store-b' } })
      await user.type(draft, 'example-b')
    }
    for (const [nextMerchant, minimum] of [
      ['store-b', 57],
      ['store-c', 60],
    ] as const) {
      await user.click(screen.getByRole('tab', { name: 'Stripe' }))
      settings = { ...settings, merchant_id: nextMerchant, minimum }
      await user.click(platega)
      await waitFor(() =>
        expect(screen.getByLabelText('Minimum payment in RUB')).toHaveValue(
          minimum
        )
      )
      expect(screen.getByLabelText('Merchant ID')).toHaveValue(nextMerchant)
    }

    const save = screen.getByRole('button', { name: 'Save' })
    const key = screen.getByLabelText('Platega API key')
    expect(save).toBeDisabled()
    expect(key).toHaveAttribute('type', 'password')
    expect(key).toHaveValue('example-b')
    expect(screen.queryByText('Key saved')).not.toBeInTheDocument()
    expect(key).toHaveAccessibleDescription(/merchant ID changed/i)
    if (recovery === 'restore the ID') {
      fireEvent.change(screen.getByLabelText('Merchant ID'), {
        target: { value: ' STORE-B ' },
      })
    } else {
      await user.type(key, 'x')
      expect(save).toBeDisabled()
      await user.clear(key)
      await user.type(key, 'example-c')
    }
    expect(post).not.toHaveBeenCalled()
    expect(save).toBeEnabled()
    await user.click(save)
    await waitFor(() =>
      expect(post).toHaveBeenCalledExactlyOnceWith(
        '/api/option/platega',
        expect.objectContaining({
          merchant_id: recovery === 'restore the ID' ? 'store-b' : 'store-c',
          secret: recovery === 'restore the ID' ? 'example-b' : 'example-c',
          minimum: 60,
        })
      )
    )
  }
)

it('keeps the saved Platega minimum when a tab refresh finishes late', async () => {
  const user = userEvent.setup()
  const client = new QueryClient()
  const settings = {
    enabled: false,
    auto_rate: false,
    configured: true,
    merchant_id: 'store',
    rate: '100',
    minimum: 50,
  }
  let release!: () => void
  const previous = new Promise<void>((resolve) => {
    release = resolve
  })
  let reads = 0
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url.endsWith('?view=rates')) {
      return { data: { success: true, data: { rates: [] } } }
    }
    if (++reads === 2) await previous
    return { data: { success: true, data: settings } }
  })
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: { ...settings, minimum: 57 } },
  })
  render(
    <QueryClientProvider client={client}>
      <PaymentFixture values={defaults} />
    </QueryClientProvider>
  )

  const tab = screen.getByRole('tab', { name: 'Platega' })
  await user.click(tab)
  fireEvent.change(await screen.findByLabelText('Minimum payment in RUB'), {
    target: { value: '57' },
  })
  await user.click(screen.getByRole('tab', { name: 'Stripe' }))
  await user.click(tab)
  await waitFor(() => expect(reads).toBe(2))
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => {
    expect(post).toHaveBeenCalledExactlyOnceWith(
      '/api/option/platega',
      expect.objectContaining({ minimum: 57 })
    )
    expect(client.isMutating()).toBe(0)
  })
  await act(async () => release())
  await waitFor(() => expect(client.isFetching()).toBe(0))
  expect(screen.getByLabelText('Minimum payment in RUB')).toHaveValue(57)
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
  const save = screen.getByRole('button', { name: 'Save' })
  fireEvent.change(minimum, { target: { value: '10001' } })
  expect(minimum).toHaveAttribute('aria-invalid', 'true')
  expect(minimum).toHaveAccessibleDescription(/10,000/)
  expect(save).toBeDisabled()
  await user.click(save)
  expect(post).not.toHaveBeenCalled()
  fireEvent.change(minimum, { target: { value: '10000' } })
  expect(save).toBeEnabled()
  fireEvent.change(minimum, { target: { value: '1000' } })
  expect(
    screen.getByText('Payment must be between 1,000 and 10,000 RUB')
  ).toBeVisible()
  fireEvent.change(screen.getByLabelText('Wallet credit in USD'), {
    target: { value: '125' },
  })
  expect(screen.getByText('10,000.00 ₽')).toBeVisible()
})

it('keeps an unavailable saved checkout paused until the corrected minimum is saved', async () => {
  const user = await openEpayTab()
  const saved = {
    enabled: true,
    auto_rate: false,
    configured: true,
    merchant_id: 'store',
    minimum: 20000,
    rate: '100',
    checkout_available: false,
  }
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: saved },
  })
  vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: { ...saved, minimum: 100, checkout_available: true },
    },
  })
  await user.click(screen.getByRole('tab', { name: 'Platega' }))
  const minimum = await screen.findByLabelText('Minimum payment in RUB')
  expect(screen.getByText('Payments paused')).toBeVisible()
  fireEvent.change(minimum, { target: { value: '100' } })
  expect(screen.getByText('Payments paused')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Save' }))
  expect(await screen.findByText('Payments enabled')).toBeVisible()
})

it('keeps the fixed RUB ceiling before an official rate is available and respects a lower manual limit', async () => {
  const user = await openEpayTab()
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        enabled: false,
        auto_rate: true,
        rate: '0.123456',
        minimum: 100,
        cbr_valid: false,
      },
    },
  })
  await user.click(screen.getByRole('tab', { name: 'Platega' }))
  expect(await screen.findByLabelText('Callback URL')).toHaveValue(
    `${window.location.origin}/api/platega/webhook`
  )
  const minimum = screen.getByLabelText('Minimum payment in RUB')
  const save = screen.getByRole('button', { name: 'Save' })
  fireEvent.change(minimum, { target: { value: '10001' } })
  expect(save).toBeDisabled()
  fireEvent.change(minimum, { target: { value: '10000' } })
  expect(save).toBeEnabled()
  await user.click(
    screen.getByRole('switch', { name: 'Use the Bank of Russia USD rate' })
  )
  expect(save).toBeDisabled()
  expect(minimum).toHaveAccessibleDescription(/1,234/)
  expect(minimum).toHaveAttribute('max', '1234')
  fireEvent.change(minimum, { target: { value: '1234' } })
  expect(save).toBeEnabled()
  expect(
    screen.getByText(/maximum amount per operation is RUB\s*1,234\.56/)
  ).toBeVisible()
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
  await user.click(screen.getByRole('button', { name: 'Save' }))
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
  fireEvent.change(rate, { target: { value: '250' } })
  expect(screen.getByRole('button', { name: '$50' })).toBeDisabled()
  expect(screen.getByRole('button', { name: '$25' })).toBeEnabled()
  fireEvent.change(rate, { target: { value: '90' } })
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
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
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

it('keeps Waffo draft fields on cancelled dismissal and staged methods on cancelled navigation', async () => {
  const put = vi.spyOn(api, 'put')
  const router = paymentRouter()
  const user = userEvent.setup()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PaymentFixture values={defaults} router={router} />
    </QueryClientProvider>
  )
  await user.click(screen.getByRole('tab', { name: 'Waffo' }))
  await user.click(screen.getByRole('button', { name: 'Add payment method' }))
  const name = screen.getByRole('textbox', { name: /^Display name/ })
  await user.type(name, 'Test method')
  act(() => router.history.push('/overview'))
  await user.click(await screen.findByRole('button', { name: 'Stay' }))
  expect(router.history.location.pathname).toBe('/')
  expect(name).toHaveValue('Test method')
  await user.keyboard('{Escape}')
  const warning = await screen.findByRole('alertdialog')
  await user.click(within(warning).getByRole('button', { name: 'Cancel' }))
  expect(name).toHaveValue('Test method')
  await user.click(screen.getByRole('button', { name: 'Add' }))
  expect(await screen.findByRole('cell', { name: 'Test method' })).toBeVisible()
  for (const header of ['Icon', 'Payment method type', 'Payment method name']) {
    expect(screen.queryByRole('columnheader', { name: header })).toBeNull()
  }
  expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()

  act(() => router.history.push('/overview'))
  await user.click(await screen.findByRole('button', { name: 'Stay' }))
  expect(router.history.location.pathname).toBe('/')
  expect(screen.getByRole('cell', { name: 'Test method' })).toBeVisible()
  act(() => router.history.push('/overview'))
  await user.click(await screen.findByRole('button', { name: 'Leave' }))
  await waitFor(() =>
    expect(router.history.location.pathname).toBe('/overview')
  )
  expect(put).not.toHaveBeenCalled()
})

it.each([
  ['General', 'Add method', 'Name', 'Sample'],
  ['General', 'Add discount tier', 'Recharge Amount (USD)', '25'],
  ['Creem', 'Add product', 'Product Name', 'Sample'],
])(
  'asks before discarding the %s / %s editor',
  async (tab, action, field, value) => {
    const put = vi.spyOn(api, 'put')
    const user = await openEpayTab()
    await user.click(screen.getByRole('tab', { name: tab }))
    await user.click(screen.getByRole('button', { name: action }))
    const editor = within(screen.getByRole('dialog'))
    fireEvent.change(editor.getByLabelText(field), { target: { value } })
    await user.keyboard('{Escape}')
    await user.click(
      await screen.findByRole('button', { name: 'Discard changes' })
    )
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: action }))
    expect(
      within(screen.getByRole('dialog')).getByLabelText(field)
    ).not.toHaveDisplayValue(value)
    expect(put).not.toHaveBeenCalled()
  }
)

it.each([
  ['Waffo', 'API Key (Production)', 'WaffoApiKey'],
  ['Waffo', 'RSA Private Key (Sandbox)', 'WaffoSandboxPrivateKey'],
  ['Epay', 'Epay secret key', 'EpayKey'],
  ['Epay', 'Merchant private key', 'payment_setting.epay_merchant_private_key'],
  ['Stripe', 'API secret', 'StripeApiSecret'],
  ['Stripe', 'Webhook secret', 'StripeWebhookSecret'],
  ['Creem', 'API Key', 'CreemApiKey'],
  ['Creem', 'Webhook Secret', 'CreemWebhookSecret'],
])(
  'clears the confirmed %s / %s and allows navigation',
  async (tab, label, key) => {
    const put = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true } })
    const client = new QueryClient()
    const options = { success: true, data: [{ key: 'EpayId', value: '1001' }] }
    client.setQueryData(['system-options'], options)
    const router = paymentRouter()
    const user = userEvent.setup()
    render(
      <QueryClientProvider client={client}>
        <PaymentFixture
          values={{
            ...defaults,
            EpaySignType: label === 'Merchant private key' ? 'RSA' : 'MD5',
          }}
          router={router}
        />
      </QueryClientProvider>
    )
    await user.click(screen.getByRole('tab', { name: tab }))
    const field = screen.getByLabelText(label)
    fireEvent.change(field, { target: { value: ' test-credential ' } })
    const save = screen.getByRole('button', { name: 'Save' })
    await user.click(save)
    expect(put).toHaveBeenCalledWith('/api/option/', {
      key,
      value: 'test-credential',
    })
    await waitFor(() => expect(field).toHaveValue(''))
    expect(client.getQueryData(['system-options'])).toEqual(options)
    expect(save).toBeDisabled()
    await user.click(save)
    expect(put).toHaveBeenCalledTimes(1)
    act(() => router.history.push('/overview'))
    await waitFor(() =>
      expect(router.history.location.pathname).toBe('/overview')
    )
  }
)

it('preserves failed and newer Waffo drafts when part of the batch succeeds', async () => {
  const success = { data: { success: true } }
  let acknowledge!: () => void
  const pending = new Promise<void>((resolve) => {
    acknowledge = resolve
  })
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValueOnce(success)
    .mockImplementationOnce(async () => {
      await pending
      return success
    })
    .mockResolvedValueOnce({
      data: { success: false, message: 'Test failure' },
    })
    .mockResolvedValue(success)
  const user = await openEpayTab()
  await user.click(screen.getByRole('tab', { name: 'Waffo' }))
  const apiKey = screen.getByLabelText('API Key (Production)')
  const privateKey = screen.getByLabelText('RSA Private Key (Production)')
  const sandboxKey = screen.getByLabelText('API Key (Sandbox)')
  for (const field of [apiKey, privateKey, sandboxKey]) {
    fireEvent.change(field, { target: { value: 'test-original' } })
  }
  const save = screen.getByRole('button', { name: 'Save' })
  await user.click(save)
  await waitFor(() => expect(put).toHaveBeenCalledTimes(2))
  fireEvent.change(privateKey, { target: { value: 'test-newer' } })
  await act(async () => acknowledge())
  await waitFor(() => expect(save).toBeEnabled())
  expect(apiKey).toHaveValue('')
  expect(privateKey).toHaveValue('test-newer')
  expect(sandboxKey).toHaveValue('test-original')
  await user.click(save)
  await waitFor(() => expect(sandboxKey).toHaveValue(''))
  expect(put.mock.calls.slice(3).map((call) => call[1])).toEqual([
    { key: 'WaffoPrivateKey', value: 'test-newer' },
    { key: 'WaffoSandboxApiKey', value: 'test-original' },
  ])
})

it('retains a method added while the previous list is saving and refetched', async () => {
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  const put = vi.spyOn(api, 'put').mockImplementation(async () => {
    await pending
    return { data: { success: true } }
  })
  const client = new QueryClient()
  const view = (methods: string) => (
    <QueryClientProvider client={client}>
      <PaymentFixture values={defaults} methods={methods} />
    </QueryClientProvider>
  )
  const { rerender } = render(view('[]'))
  const user = userEvent.setup()
  await user.click(screen.getByRole('tab', { name: 'Waffo' }))
  const save = screen.getByRole('button', { name: 'Save' })
  for (const name of ['First draft', 'More recent draft']) {
    await user.click(screen.getByRole('button', { name: 'Add payment method' }))
    fireEvent.change(screen.getByRole('textbox', { name: /^Display name/ }), {
      target: { value: name },
    })
    await user.click(screen.getByRole('button', { name: 'Add' }))
    if (name === 'First draft') {
      await user.click(save)
      await waitFor(() => expect(put).toHaveBeenCalledTimes(1))
    }
  }
  const first = {
    name: 'First draft',
    icon: '',
    payMethodType: '',
    payMethodName: '',
  }
  const second = { ...first, name: 'More recent draft' }
  const write = (methods: (typeof first)[]) => ({
    key: 'WaffoPayMethods',
    value: JSON.stringify(methods),
  })
  expect(put).toHaveBeenCalledWith('/api/option/', write([first]))
  rerender(view(JSON.stringify([first])))
  await act(async () => release())
  expect(screen.getByRole('cell', { name: 'More recent draft' })).toBeVisible()
  expect(save).toBeEnabled()
  await user.click(save)
  expect(put).toHaveBeenLastCalledWith('/api/option/', write([first, second]))
  rerender(view(JSON.stringify([first, second])))
  await waitFor(() => expect(save).toBeDisabled())
})

it('keeps new Waffo methods received while only a Stripe option is saving', async () => {
  const client = new QueryClient()
  const view = (names: string[]) => (
    <QueryClientProvider client={client}>
      <PaymentFixture
        values={defaults}
        methods={JSON.stringify(
          names.map((name) => ({
            name,
            icon: '',
            payMethodType: '',
            payMethodName: '',
          }))
        )}
      />
    </QueryClientProvider>
  )
  const { rerender } = render(view([]))
  const user = userEvent.setup()
  let release!: () => void
  const pending = new Promise<void>((resolve) => (release = resolve))
  const put = vi.spyOn(api, 'put').mockImplementation(async () => {
    await pending
    return { data: { success: true } }
  })

  await user.click(screen.getByRole('tab', { name: 'Waffo' }))
  await user.click(screen.getByRole('button', { name: 'Add payment method' }))
  fireEvent.change(screen.getByRole('textbox', { name: /^Display name/ }), {
    target: { value: 'Local method' },
  })
  await user.click(screen.getByRole('button', { name: 'Add' }))
  rerender(view(['Local method']))
  const save = screen.getByRole('button', { name: 'Save' })
  await waitFor(() => expect(save).toBeDisabled())

  await user.click(screen.getByRole('tab', { name: 'Stripe' }))
  const field = screen.getByLabelText('Price ID')
  fireEvent.change(field, { target: { value: 'price_1' } })
  await user.click(save)
  await waitFor(() => expect(put).toHaveBeenCalledTimes(1))
  rerender(view(['Local method', 'External method']))
  await act(async () => release())
  await waitFor(() => expect(save).toBeDisabled())
  fireEvent.change(field, { target: { value: 'price_2' } })
  await user.click(save)
  await waitFor(() => expect(save).toBeDisabled())
  expect(put.mock.calls.map(([, body]) => body)).toEqual([
    { key: 'StripePriceId', value: 'price_1' },
    { key: 'StripePriceId', value: 'price_2' },
  ])
  await user.click(screen.getByRole('tab', { name: 'Waffo' }))
  expect(screen.getByRole('cell', { name: 'External method' })).toBeVisible()
})

it('uses the refetched Waffo methods for the next edit when another administrator replaces the list', async () => {
  const client = new QueryClient()
  const key = 'WaffoPayMethods'
  const method = (name: string) => ({
    name,
    icon: '',
    payMethodType: '',
    payMethodName: '',
  })
  const updated = [method('Replacement method')]
  client.setQueryData(['system-options'], {
    success: true,
    data: [{ key, value: '[]' }],
  })
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: [{ key, value: JSON.stringify(updated) }] },
  })
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  let finishRefresh!: () => void
  const walletRefresh = new Promise<boolean>((resolve) => {
    finishRefresh = () => resolve(true)
  })

  function PaymentWithOptions() {
    const { data } = useSystemOptions()
    const methods = data?.data.find((option) => option.key === key)?.value
    useQuery({
      queryKey: ['wallet-topup-info'],
      initialData: true,
      staleTime: Infinity,
      queryFn: () => walletRefresh,
    })
    return (
      <>
        <output aria-label='Received options'>{methods}</output>
        <PaymentFixture values={defaults} methods={methods} />
      </>
    )
  }
  render(
    <QueryClientProvider client={client}>
      <PaymentWithOptions />
    </QueryClientProvider>
  )
  const user = userEvent.setup()
  await user.click(screen.getByRole('tab', { name: 'Waffo' }))
  const save = screen.getByRole('button', { name: 'Save' })
  for (const name of ['First method', 'Next method']) {
    await user.click(screen.getByRole('button', { name: 'Add payment method' }))
    fireEvent.change(screen.getByRole('textbox', { name: /^Display name/ }), {
      target: { value: name },
    })
    await user.click(screen.getByRole('button', { name: 'Add' }))
    await user.click(save)
    if (name === 'First method') {
      await waitFor(() =>
        expect(screen.getByLabelText('Received options')).toHaveTextContent(
          'Replacement method'
        )
      )
      expect(put).toHaveBeenCalledWith('/api/option/', {
        key,
        value: JSON.stringify([method(name)]),
      })
      await act(async () => finishRefresh())
      await waitFor(() => expect(save).toBeDisabled())
      expect(
        screen.getByRole('cell', { name: 'Replacement method' })
      ).toBeVisible()
    }
  }
  expect(put).toHaveBeenLastCalledWith('/api/option/', {
    key,
    value: JSON.stringify([...updated, method('Next method')]),
  })
})

it.each([
  { title: 'without a key edit', firstKey: '', secondKey: '' },
  {
    title: 'with a newer key',
    firstKey: 'test-first',
    secondKey: 'test-second',
  },
])(
  'retains a newer Pancake product $title through acknowledgement and refetch',
  async ({ firstKey, secondKey }) => {
    let acknowledge!: () => void
    const pending = new Promise<void>((resolve) => {
      acknowledge = resolve
    })
    const post = vi.spyOn(api, 'post').mockImplementation(async (url, body) => {
      if (url.endsWith('/catalog')) {
        return {
          data: {
            message: 'success',
            data: {
              stores: [
                {
                  id: 'store',
                  name: 'store',
                  onetimeProducts: [
                    { id: 'product', name: 'Current product' },
                    { id: 'next', name: 'Next product' },
                  ],
                },
              ],
            },
          },
        }
      }
      await pending
      return {
        data: {
          message: 'success',
          data: {
            store_id: 'store',
            product_id: (body as { product_id: string }).product_id,
          },
        },
      }
    })
    const router = paymentRouter()
    const user = userEvent.setup()
    const client = new QueryClient()
    const view = (product: string) => (
      <QueryClientProvider client={client}>
        <PaymentFixture
          values={defaults}
          router={router}
          pancakeConfigured
          product={product}
        />
      </QueryClientProvider>
    )
    const { rerender } = render(view('product'))
    await user.click(screen.getByRole('tab', { name: 'Waffo Pancake' }))
    const field = screen.getByLabelText('API Private Key')
    const save = screen.getByRole('button', { name: 'Save' })
    expect(save).toBeDisabled()
    const product = await screen.findByRole('combobox', { name: 'Product' })
    await user.click(product)
    await user.click(
      await screen.findByRole('option', { name: /Next product/ })
    )
    expect(save).toBeEnabled()
    fireEvent.change(field, { target: { value: firstKey } })
    await user.click(save)
    const endpoint = '/api/option/waffo-pancake/save'
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        endpoint,
        expect.objectContaining({ private_key: firstKey, product_id: 'next' })
      )
    )
    await user.click(product)
    await user.click(
      await screen.findByRole('option', { name: /Current product/ })
    )
    fireEvent.change(field, { target: { value: secondKey } })
    await act(async () => acknowledge())
    rerender(view('next'))
    await waitFor(() => expect(save).toBeEnabled())
    expect(field).toHaveValue(secondKey)
    expect(product).toHaveValue('Current product (product)')
    await user.click(save)
    await waitFor(() => expect(field).toHaveValue(''))
    expect(post).toHaveBeenLastCalledWith(
      endpoint,
      expect.objectContaining({ private_key: secondKey, product_id: 'product' })
    )
    rerender(view('product'))
    await user.click(save)
    expect(post.mock.calls.filter(([url]) => url === endpoint)).toHaveLength(2)
    act(() => router.history.push('/overview'))
    await waitFor(() =>
      expect(router.history.location.pathname).toBe('/overview')
    )
  }
)

it('enables save for changed JSON and disables it when refreshed options match', async () => {
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const client = new QueryClient()
  const view = (amountOptions: string) => (
    <QueryClientProvider client={client}>
      <PaymentFixture values={{ ...defaults, AmountOptions: amountOptions }} />
    </QueryClientProvider>
  )
  const user = userEvent.setup()
  const { rerender } = render(view('[10,20]'))
  const save = screen.getByRole('button', { name: 'Save' })
  await user.click(screen.getAllByRole('button', { name: 'JSON Editor' })[1])
  const field = screen.getByPlaceholderText('[10, 20, 50, 100]')
  fireEvent.input(field, { target: { value: '[10, 20]' } })
  expect(save).toBeDisabled()
  fireEvent.input(field, { target: { value: '[10, 30]' } })
  await waitFor(() => expect(save).toBeEnabled())
  await user.click(save)
  expect(put).toHaveBeenCalledWith('/api/option/', {
    key: 'payment_setting.amount_options',
    value: '[10, 30]',
  })
  rerender(view('[10,30]'))
  await waitFor(() => expect(save).toBeDisabled())
})

it.each([
  {
    tab: 'General',
    key: 'PayMethods',
    placeholder: /Alipay/,
    row: { name: 'First', type: 'epay' },
  },
  {
    tab: 'Creem',
    key: 'CreemProducts',
    placeholder: /prod_xxx/,
    row: {
      name: 'First',
      productId: 'item1',
      price: 2,
      quota: 4,
      currency: 'USD',
    },
  },
])(
  'keeps additions to $key through a delayed save and refresh',
  async ({ tab, key, placeholder, row }) => {
    let release!: () => void
    const pending = new Promise<void>((resolve) => {
      release = resolve
    })
    const put = vi.spyOn(api, 'put').mockImplementation(async () => {
      await pending
      return { data: { success: true } }
    })
    const client = new QueryClient()
    const view = (value: string) => (
      <QueryClientProvider client={client}>
        <PaymentFixture values={{ ...defaults, [key]: value }} />
      </QueryClientProvider>
    )
    const first = JSON.stringify([row])
    const newer = JSON.stringify([
      row,
      {
        ...row,
        name: 'Second',
        ...(key === 'CreemProducts'
          ? { productId: 'item2' }
          : { type: 'custom' }),
      },
    ])
    const { rerender } = render(view('[]'))
    const user = userEvent.setup()
    await user.click(screen.getByRole('tab', { name: tab }))
    await user.click(screen.getAllByRole('button', { name: 'JSON Editor' })[0])
    const input = screen.getByPlaceholderText(placeholder)
    const save = screen.getByRole('button', { name: 'Save' })
    fireEvent.input(input, { target: { value: first } })
    await user.click(save)
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith('/api/option/', { key, value: first })
    )
    fireEvent.input(input, { target: { value: newer } })
    rerender(view(first))
    await act(async () => release())
    expect(input).toHaveValue(newer)
    expect(save).toBeEnabled()
    await user.click(save)
    expect(put).toHaveBeenLastCalledWith('/api/option/', { key, value: newer })
  }
)

it.each(['before', 'after'])(
  'keeps the previous merchant ID entered during PUT when options refresh %s acknowledgement',
  async (order) => {
    let release!: () => void
    const pending = new Promise<void>((resolve) => {
      release = resolve
    })
    const put = vi.spyOn(api, 'put').mockImplementation(async () => {
      await pending
      return { data: { success: true } }
    })
    const client = new QueryClient()
    const view = (EpayId: string) => (
      <QueryClientProvider client={client}>
        <PaymentFixture values={{ ...defaults, EpayId }} />
      </QueryClientProvider>
    )
    const { rerender } = render(view('1001'))
    const user = userEvent.setup()
    await user.click(screen.getByRole('tab', { name: 'Epay' }))
    const field = screen.getByDisplayValue('1001')
    const save = screen.getByRole('button', { name: 'Save' })
    fireEvent.change(field, { target: { value: '1002' } })
    await user.click(save)
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith('/api/option/', {
        key: 'EpayId',
        value: '1002',
      })
    )
    fireEvent.change(field, { target: { value: '1001' } })
    if (order === 'before') rerender(view('1002'))
    await act(async () => release())
    if (order === 'after') rerender(view('1002'))
    expect(field).toHaveValue('1001')
    expect(save).toBeEnabled()
    await user.click(save)
    expect(put).toHaveBeenLastCalledWith('/api/option/', {
      key: 'EpayId',
      value: '1001',
    })
    rerender(view('1001'))
    expect(save).toBeDisabled()
  }
)

it('adopts an external merchant ID after save and sends only a later Stripe edit', async () => {
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const client = new QueryClient()
  const view = (EpayId: string) => (
    <QueryClientProvider client={client}>
      <PaymentFixture values={{ ...defaults, EpayId }} />
    </QueryClientProvider>
  )
  const { rerender } = render(view('1001'))
  const user = userEvent.setup()
  await user.click(screen.getByRole('tab', { name: 'Epay' }))
  const field = screen.getByDisplayValue('1001')
  const save = screen.getByRole('button', { name: 'Save' })
  fireEvent.change(field, { target: { value: '1002' } })
  await user.click(save)
  expect(put).toHaveBeenCalledTimes(1)
  rerender(view('1002'))
  await waitFor(() => expect(save).toBeDisabled())
  rerender(view('1003'))
  expect(field).toHaveValue('1003')
  await user.click(screen.getByRole('tab', { name: 'Stripe' }))
  fireEvent.change(screen.getByLabelText('Price ID'), {
    target: { value: 'price_local' },
  })
  await user.click(save)
  expect(put.mock.calls.slice(1).map(([, body]) => body)).toEqual([
    { key: 'StripePriceId', value: 'price_local' },
  ])
})
