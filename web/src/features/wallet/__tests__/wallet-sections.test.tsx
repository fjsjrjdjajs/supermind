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
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance, type i18n as I18n } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { afterEach, assert, expect, test, vi } from 'vitest'

import type { SubscriptionPlan } from '@/features/subscriptions/types'
import en from '@/i18n/locales/en.json'
import ru from '@/i18n/locales/ru.json'
import { api } from '@/lib/api'
import { formatQuota } from '@/lib/format'
import { STATUS_QUERY_KEY } from '@/lib/status-query'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { Wallet } from '..'
import { TransferDialog } from '../components/dialogs/transfer-dialog'

function renderWallet(
  plans: (string | (Partial<SubscriptionPlan> & { title: string }))[],
  showReferrals = false,
  subscriptionSelf: unknown = {},
  i18n?: I18n
) {
  const responses: Record<string, unknown> = {
    '/api/status': { show_wallet_referrals: showReferrals },
    '/api/user/self': { quota: 1000, aff_quota: 500000 },
    '/api/user/aff': 'invite',
    '/api/user/topup/info': { min_topup: 1 },
    '/api/subscription/plans': plans.map((plan, i) => ({
      plan: {
        ...(typeof plan === 'string' ? { title: plan } : plan),
        id: i + 1,
        price_amount: 1,
        duration_value: 1,
        duration_unit: 'month',
      },
    })),
    '/api/subscription/self': subscriptionSelf,
    '/api/user/topup/self?p=1&page_size=10': { items: [], total: 0 },
  }
  vi.spyOn(api, 'get').mockImplementation(async (url) => ({
    data: { success: true, data: responses[url] },
  }))
  vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: '1' },
  })
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, refetchOnWindowFocus: false, staleTime: 10_000 },
    },
  })
  const wallet = (
    <QueryClientProvider client={client}>
      <Wallet />
    </QueryClientProvider>
  )
  render(
    i18n ? <I18nextProvider i18n={i18n}>{wallet}</I18nextProvider> : wallet
  )
  return client
}

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.removeItem('status')
})

test('the wallet gives customers direct access to pricing, configured legal documents and support', async () => {
  const support = 'payments-and-subscriptions@customer-support.example.com'
  const client = renderWallet([])
  await screen.findByText('Add Funds')
  act(() => {
    client.setQueryData(STATUS_QUERY_KEY, {
      user_agreement_enabled: true,
      privacy_policy_enabled: true,
      support_contact: support,
    })
  })
  const panel = await screen.findByRole('navigation', {
    name: 'Pricing, terms and support',
  })
  for (const [label, href] of [
    ['Model prices', '/pricing'],
    ['User Agreement', '/user-agreement'],
    ['Privacy Policy', '/privacy-policy'],
    ['Support contact', `mailto:${support}`],
  ]) {
    expect(
      within(panel).getByRole('link', { name: new RegExp(label) })
    ).toHaveAttribute('href', href)
  }
  // Stack links on phones. When sharing a row, preserve space for the
  // longest word of a legal title while allowing addresses to wrap.
  expect(
    within(panel).getByRole('link', { name: 'Privacy Policy' })
  ).toHaveClass('basis-full', '@md:min-w-min')
  expect(within(panel).getByText(support)).toHaveClass('wrap-anywhere')
  expect(
    within(panel).queryByRole('link', { name: 'Wallet and plans' })
  ).toBeNull()
})

test.each([
  ['USD', 10_000],
  ['CUSTOM', 640_700],
  ['TOKENS', 5_000_000_000],
] as const)(
  'a transfer is capped in %s without limiting accumulated rewards',
  async (quotaDisplayType, limit) => {
    const { config, setConfig } = useSystemConfigStore.getState()
    setConfig({
      currency: {
        ...config.currency,
        quotaDisplayType,
        quotaPerUnit: 500_000,
        customCurrencyExchangeRate: 64.07,
      },
    })
    try {
      const confirm = vi.fn().mockResolvedValue(false)
      render(
        <TransferDialog
          open
          onOpenChange={vi.fn()}
          availableQuota={6_000_000_000}
          transferring={false}
          onConfirm={confirm}
        />
      )
      const field = screen.getByLabelText('Transfer Amount')
      const button = screen.getByRole('button', { name: 'Transfer' })
      expect(field).toHaveAttribute('max', String(limit))
      fireEvent.change(field, { target: { value: String(limit + 1) } })
      expect(field).toHaveAccessibleDescription(/maximum amount per operation/i)
      expect(button).toBeDisabled()
      fireEvent.change(field, { target: { value: String(limit) } })
      await userEvent.click(button)
      expect(confirm).toHaveBeenCalledWith(5_000_000_000)
    } finally {
      setConfig(config)
    }
  }
)

test('a hidden referral section skips its request even with banked rewards and a stale local snapshot', async () => {
  localStorage.setItem(
    'status',
    JSON.stringify({ show_wallet_referrals: true })
  )
  const client = renderWallet(['Standard'])
  await screen.findByRole('heading', { name: 'Standard' })
  expect(screen.getByText('Add Funds')).toBeVisible()
  expect(screen.queryByText('Referral Program')).not.toBeInTheDocument()
  expect(api.get).not.toHaveBeenCalledWith('/api/user/aff')

  await act(async () => {
    client.setQueryData(STATUS_QUERY_KEY, { show_wallet_referrals: true })
  })
  const transfer = await screen.findByRole('button', {
    name: 'Transfer to Balance',
  })
  expect(
    screen.getByDisplayValue(`${window.location.origin}/sign-up?aff=invite`)
  ).toBeVisible()
  await userEvent.click(transfer)
  await screen.findByRole('dialog', { name: 'Transfer Rewards' })
  await act(async () => {
    client.setQueryData(STATUS_QUERY_KEY, { show_wallet_referrals: false })
  })
  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  )
  expect(screen.queryByText('Referral Program')).not.toBeInTheDocument()
  expect(api.post).not.toHaveBeenCalledWith(
    '/api/user/aff_transfer',
    expect.anything()
  )
})

test.each([
  { history: 'empty', records: [] },
  {
    history: 'cancelled',
    records: [
      { subscription: { id: 8, plan_id: 1, status: 'cancelled', end_time: 1 } },
    ],
  },
])(
  'a user with no published plans and $history history can explicitly switch to the wallet',
  async ({ records }) => {
    const put = vi.spyOn(api, 'put').mockResolvedValue({
      data: { success: true, data: { billing_preference: 'wallet_only' } },
    })
    renderWallet([], false, {
      subscriptions: [],
      all_subscriptions: records,
      billing_preference: 'subscription_only',
    })
    const select = await screen.findByRole('combobox', {
      name: 'Billing preference',
    })
    expect(select).toHaveTextContent('Subscription Only')
    expect(
      screen.queryByText('Subscribe to a plan for model access')
    ).not.toBeInTheDocument()
    expect(put).not.toHaveBeenCalled()
    await userEvent.click(select)
    await userEvent.click(
      await screen.findByRole('option', { name: 'Wallet Only' })
    )
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith('/api/subscription/self/preference', {
        billing_preference: 'wallet_only',
      })
    )
  }
)

test.each(['refresh', 'tab return'])(
  '%s removes an archived plan and keeps the remaining offers',
  async (trigger) => {
    renderWallet(['Archived', 'Active'])
    const offer = await screen.findByRole('heading', { name: 'Archived' })
    if (trigger === 'tab return') {
      await userEvent.click(
        screen.getAllByRole('button', { name: 'Subscribe Now' })[0]
      )
      expect(await screen.findByRole('dialog')).toBeVisible()
    }
    vi.mocked(api.get).mockImplementation(async (url) => ({
      data: {
        success: true,
        data: url.endsWith('/plans')
          ? [{ plan: { id: 2, title: 'Active', price_amount: 1 } }]
          : {},
      },
    }))
    if (trigger === 'tab return') {
      fireEvent(document, new Event('visibilitychange', { bubbles: true }))
    } else {
      await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    }
    await waitFor(() => expect(offer).not.toBeInTheDocument())
    expect(screen.getByRole('heading', { name: 'Active' })).toBeVisible()
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )
  }
)

test('a large catalog lists every plan immediately and opens its purchase details', async () => {
  const last = 'Enterprise'.repeat(14)
  const subtitle = 'Описание'.repeat(30)
  renderWallet(
    [
      'Starter',
      'Standard',
      'Professional',
      'Business',
      {
        title: last,
        subtitle,
        quota_reset_period: 'custom',
        quota_reset_custom_seconds: 1_000_000,
      },
    ],
    true
  )
  const catalog = await screen.findByRole('list', {
    name: 'Subscription Plans',
  })
  expect(catalog).toHaveAttribute('tabindex', '0')
  expect(
    within(catalog)
      .getAllByRole('heading', { level: 3 })
      .map((title) => title.textContent)
  ).toEqual(['Starter', 'Standard', 'Professional', 'Business', last])
  const firstPlan = within(catalog)
    .getByRole('heading', { name: 'Starter' })
    .closest('li')
  assert.isNotNull(firstPlan)
  expect(within(firstPlan).getByText('Recommended')).toBeVisible()
  const fullPeriod = '11 days 13 hours 46 minutes 40 seconds'
  expect(within(catalog).getByTitle(fullPeriod)).toHaveTextContent(
    '11 days 13:46:40'
  )
  expect(within(catalog).getByText(fullPeriod)).toHaveClass('sr-only')
  // Sections are h2 under the page title and plan names h3 (axe heading-order).
  expect(
    await screen.findByRole('heading', { name: 'Referral Program', level: 2 })
  ).toBeVisible()
  expect(
    screen.getByRole('heading', { name: 'Subscription Plans', level: 2 })
  ).toBeVisible()
  expect(
    screen.getByRole('heading', { name: 'Starter', level: 3 })
  ).toBeVisible()
  expect(screen.getAllByRole('button', { name: 'Subscribe Now' })).toHaveLength(
    5
  )
  const title = screen.getByRole('heading', { name: last })
  const referrals = await screen.findByRole('heading', {
    name: 'Referral Program',
  })
  const plansCard = screen
    .getByText('Subscription Plans', { exact: true })
    .closest('[data-slot="card"]')
  expect(plansCard).not.toBeNull()
  expect(
    referrals.compareDocumentPosition(plansCard as Element) &
      Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy()
  expect(title).toHaveClass('min-w-0')
  expect(within(title).getByText(last)).toHaveClass('truncate')
  expect(screen.getByText(subtitle)).toHaveClass(
    'line-clamp-2',
    'wrap-anywhere'
  )
  await userEvent.click(
    screen.getAllByRole('button', { name: 'Subscribe Now' })[4]
  )
  const dialog = await screen.findByRole('dialog', {
    name: 'Purchase Subscription',
  })
  expect(within(dialog).getByTitle(fullPeriod)).toHaveTextContent(
    '11 days 13:46:40'
  )
  expect(within(dialog).getByText(fullPeriod)).toHaveClass('sr-only')
  expect(within(dialog).getByText(last)).toHaveClass('wrap-anywhere')
  expect(within(dialog).getByText(subtitle)).toHaveClass('wrap-anywhere')
})

test('a long plan title leaves the subscription number and status visible', async () => {
  const title = 'Тариф'.repeat(20)
  const record = {
    subscription: { id: 8, plan_id: 1, status: 'active', end_time: 4102444800 },
  }
  renderWallet([title], false, {
    subscriptions: [record],
    all_subscriptions: [record],
  })
  const number = await screen.findByText('Subscription #8')
  const item = number.closest('li')
  assert.isNotNull(item)
  const row = within(item)
  expect(row.getByText(title)).toHaveClass('truncate')
  expect(row.getByText('Active')).toBeVisible()
  expect(number).toBeVisible()
})

test('a subscription charged past its plan total shows the overage explicitly', async () => {
  const now = Math.floor(Date.now() / 1000)
  const record = {
    subscription: {
      id: 9,
      plan_id: 1,
      status: 'active',
      end_time: now + 86400 * 10,
      amount_total: 500000,
      amount_used: 600000,
    },
  }
  renderWallet(['Standard'], false, {
    billing_preference: 'subscription_first',
    subscriptions: [record],
    all_subscriptions: [record],
  })

  expect(await screen.findByText('Used 120%')).toBeVisible()
  expect(
    screen.getByText(`Over the plan allowance by ${formatQuota(100000)}`)
  ).toBeVisible()
  expect(screen.getByRole('progressbar')).toHaveAttribute(
    'aria-valuenow',
    '100'
  )
})

// "Quota" is the gateway's internal billing unit (docs/translation-glossary.md):
// a client reads balance, spend and plan allowance in either language.
test.each([
  { lng: 'en', available: 'Available for requests', billingWord: /quota/i },
  { lng: 'ru', available: 'Доступно для запросов', billingWord: /квот/i },
])(
  'the wallet names the money without the billing word ($lng)',
  async ({ lng, available, billingWord }) => {
    const i18n = createInstance()
    await i18n.init({
      lng,
      fallbackLng: 'en',
      resources: { en, ru },
      interpolation: { escapeValue: false },
    })
    const now = Math.floor(Date.now() / 1000)
    const record = {
      subscription: {
        id: 9,
        plan_id: 1,
        status: 'active',
        end_time: now + 86400 * 10,
        amount_total: 500000,
        amount_used: 600000,
      },
    }
    renderWallet(
      ['Standard'],
      false,
      { subscriptions: [record], all_subscriptions: [record] },
      i18n
    )

    expect(await screen.findByText(available)).toBeVisible()
    expect(
      await screen.findByText(i18n.t('Spent on requests, all time'))
    ).toBeVisible()
    expect(
      await screen.findByText(
        i18n.t('Over the plan allowance by {{amount}}', {
          amount: formatQuota(100000),
        })
      )
    ).toBeVisible()
    expect(document.body.textContent).not.toMatch(billingWord)
  }
)

test('plans are rows of one list inside a single panel, next to the add-funds column', async () => {
  renderWallet(['Starter', 'Standard'])
  const title = await screen.findByRole('heading', {
    name: 'Starter',
    level: 3,
  })
  const panel = title.closest('[data-slot="card"]')
  expect(panel).not.toBeNull()
  expect(panel?.querySelector('[data-slot="card"]')).toBeNull()
  const list = screen.getByRole('list', { name: 'Subscription Plans' })
  expect(list.querySelectorAll(':scope > li')).toHaveLength(2)
  expect(title.closest('li')?.parentElement).toBe(list)

  // The funding column gives up its half only while a plans panel sits beside it.
  const funds = document.querySelector('#wallet-add-funds')?.parentElement
  expect(funds).toHaveClass('xl:only:col-span-2')
  expect(funds?.parentElement).toHaveClass('xl:grid-cols-2', 'xl:items-stretch')
  expect(document.querySelector('#wallet-add-funds')).toHaveClass(
    'xl:grid',
    'xl:grow'
  )
  expect(funds?.nextElementSibling).toBe(panel)
})

test('accepts fractional USD transfers and rejects amounts below the minimum', async () => {
  const confirm = vi.fn().mockResolvedValue(false)
  render(
    <TransferDialog
      open
      onOpenChange={vi.fn()}
      availableQuota={1000000}
      transferring={false}
      onConfirm={confirm}
    />
  )
  const field = screen.getByLabelText('Transfer Amount')
  const button = screen.getByRole('button', { name: 'Transfer' })
  fireEvent.change(field, { target: { value: '0.9999999' } })
  expect(field).toBeInvalid()
  expect(button).toBeDisabled()
  fireEvent.change(field, { target: { value: '1.50' } })
  expect(field).toBeValid()
  expect(button).toBeEnabled()
  await userEvent.click(button)
  expect(confirm).toHaveBeenCalledWith(750000)
})

test('subscription history and the full plan catalog share one panel', async () => {
  const records = Array.from({ length: 20 }, (_, i) => ({
    subscription: {
      id: i + 1,
      plan_id: 1,
      status: 'active',
      end_time: 4102444800,
    },
  }))
  renderWallet(
    [{ title: 'First plan', max_purchase_per_user: 1 }, 'Another plan'],
    false,
    {
      subscriptions: records,
      all_subscriptions: records,
    }
  )
  const history = await screen.findByRole('tab', { name: /My Subscriptions/ })
  expect(history).toHaveAttribute('aria-selected', 'true')
  expect(screen.getByRole('list', { name: 'My Subscriptions' })).toHaveClass(
    'overflow-y-auto',
    'xl:min-h-full',
    'xl:h-66'
  )
  expect(screen.getByText('Subscription #20')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Subscribe Now' })).toBeNull()
  await userEvent.click(screen.getByRole('tab', { name: /Available plans.*2/ }))
  expect(screen.getByRole('list', { name: 'Subscription Plans' })).toHaveClass(
    'overflow-y-auto',
    'xl:min-h-full',
    'xl:h-66'
  )
  await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  expect(screen.queryByText('Recommended')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Limit Reached' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Subscribe Now' })).toBeEnabled()
  expect(screen.queryByText('Subscription #20')).toBeNull()
  expect(
    screen.getByRole('combobox', { name: 'Billing preference' })
  ).toBeVisible()
  await userEvent.click(history)
  expect(screen.getByText('Subscription #20')).toBeVisible()
})
