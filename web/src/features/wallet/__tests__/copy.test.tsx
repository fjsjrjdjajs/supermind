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
import { act, render, screen } from '@testing-library/react'
import { createInstance } from 'i18next'
import { I18nextProvider, initReactI18next } from 'react-i18next'
import { beforeEach, expect, it, vi } from 'vitest'

import { BillingHistoryDialog } from '@/features/wallet/components/dialogs/billing-history-dialog'
import en from '@/i18n/locales/en.json'
import ru from '@/i18n/locales/ru.json'
import { api } from '@/lib/api'

import { RechargeFormCard } from '../components/recharge-form-card'
import { SubscriptionPlansCard } from '../components/subscription-plans-card'

const i18n = createInstance()

beforeEach(async () => {
  await i18n.use(initReactI18next).init({
    lng: 'ru',
    fallbackLng: false,
    nsSeparator: false,
    resources: { en, ru },
    interpolation: { escapeValue: false },
  })
})

it('translates billing history statuses and updates them when the language changes', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: {
        total: 3,
        items: ['success', 'pending', 'expired'].map((status, id) => ({
          id,
          status,
          amount: 10,
          money: 10,
          trade_no: `order-${id}`,
          payment_method: 'stripe',
          create_time: 1,
        })),
      },
    },
  })
  render(
    <I18nextProvider i18n={i18n}>
      <BillingHistoryDialog open onOpenChange={vi.fn()} />
    </I18nextProvider>
  )
  await screen.findByText('order-0')
  for (const label of ['Успешно', 'Ожидает', 'Срок истёк']) {
    expect(screen.getByText(label)).toBeVisible()
  }
  await act(() => i18n.changeLanguage('en'))
  for (const label of ['Success', 'Pending', 'Expired']) {
    expect(screen.getByText(label)).toBeVisible()
  }
})

it.each([
  { priceRatio: 7.3, paid: '584', saved: '146', full: '146' },
  { priceRatio: 0.000123, paid: '0.0098', saved: '0.0025', full: '0.0025' },
])(
  'translates recharge presets and minimum amount without changing precision at price ratio $priceRatio',
  async ({ priceRatio, paid, saved, full }) => {
    render(
      <I18nextProvider i18n={i18n}>
        <RechargeFormCard
          topupInfo={{
            enable_online_topup: true,
            enable_stripe_topup: false,
            pay_methods: [],
            min_topup: 1,
            stripe_min_topup: 1,
            amount_options: [100, 20],
            discount: {},
          }}
          presetAmounts={[{ value: 100, discount: 0.8 }, { value: 20 }]}
          selectedPreset={null}
          topupAmount={1}
          paymentAmount={priceRatio}
          priceRatio={priceRatio}
          calculating={false}
          paymentLoading={null}
          redemptionCode=''
          redeeming={false}
          onSelectPreset={vi.fn()}
          onTopupAmountChange={vi.fn()}
          onPaymentMethodSelect={vi.fn()}
          onRedemptionCodeChange={vi.fn()}
          onRedeem={vi.fn()}
        />
      </I18nextProvider>
    )
    expect(screen.getByRole('button', { name: /^100 / })).toHaveTextContent(
      `Скидка 20%К оплате ≈${paid} • Экономия ${saved}`
    )
    expect(screen.getByRole('button', { name: /^20 / })).toHaveTextContent(
      `К оплате ≈${full}`
    )
    expect(screen.getByPlaceholderText('Минимум 1')).toBeVisible()
    await act(() => i18n.changeLanguage('en'))
    expect(screen.getByRole('button', { name: /^100 / })).toHaveTextContent(
      `20% OFFPay ≈${paid} • Save ${saved}`
    )
    expect(screen.getByRole('button', { name: /^20 / })).toHaveTextContent(
      `Pay ≈${full}`
    )
    expect(screen.getByPlaceholderText('Minimum 1')).toBeVisible()
  }
)

const PRO_PLAN = {
  plan: {
    id: 1,
    title: 'Pro',
    price_amount: 9.99,
    currency: 'USD',
    duration_unit: 'month',
    duration_value: 1,
    total_amount: 1000,
    upgrade_group: 'default',
    enabled: true,
  },
}

function mockSubscriptionApi(self: {
  billing_preference: string
  subscriptions: unknown[]
  all_subscriptions?: unknown[]
}) {
  vi.spyOn(api, 'get').mockImplementation(async (url: string) => ({
    data:
      url === '/api/subscription/plans'
        ? { success: true, data: [PRO_PLAN] }
        : {
            success: true,
            data: { all_subscriptions: self.subscriptions, ...self },
          },
  }))
}

function renderSubscriptionPlansCard() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nextProvider i18n={i18n}>
        <SubscriptionPlansCard topupInfo={null} />
      </I18nextProvider>
    </QueryClientProvider>
  )
}

it('translates the main group in subscription benefits when the language changes', async () => {
  mockSubscriptionApi({
    billing_preference: 'subscription_first',
    subscriptions: [],
  })
  renderSubscriptionPlansCard()
  expect(
    await screen.findByText('Повысить группу: Основная группа')
  ).toBeVisible()
  await act(() => i18n.changeLanguage('en'))
  expect(screen.getByText('Upgrade Group: Main group')).toBeVisible()
})

it('names the billing preference select and the refresh button in the current language', async () => {
  const now = Math.floor(Date.now() / 1000)
  mockSubscriptionApi({
    billing_preference: 'subscription_first',
    subscriptions: [
      {
        subscription: {
          id: 7,
          user_id: 1,
          plan_id: 1,
          status: 'active',
          start_time: now - 86_400,
          end_time: now + 30 * 86_400,
          amount_total: 1000,
          amount_used: 0,
        },
      },
    ],
  })
  renderSubscriptionPlansCard()
  expect(
    await screen.findByRole('combobox', { name: 'Приоритет списания' })
  ).toBeVisible()
  expect(screen.getByRole('button', { name: 'Обновить' })).toBeVisible()
  await act(() => i18n.changeLanguage('en'))
  expect(
    screen.getByRole('combobox', { name: 'Billing preference' })
  ).toBeVisible()
  expect(screen.getByRole('button', { name: 'Refresh' })).toBeVisible()
})

it('says the wallet pays instead of offering a preference when no subscription is active', async () => {
  mockSubscriptionApi({
    billing_preference: 'subscription_first',
    subscriptions: [],
  })
  renderSubscriptionPlansCard()
  expect(
    await screen.findByText(
      'Пока нет активной подписки, запросы оплачиваются из кошелька.'
    )
  ).toBeVisible()
  expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
})

it('keeps the preference select and warns when subscription only has no active subscription', async () => {
  mockSubscriptionApi({
    billing_preference: 'subscription_only',
    subscriptions: [],
  })
  renderSubscriptionPlansCard()
  expect(
    await screen.findByRole('combobox', { name: 'Приоритет списания' })
  ).toBeVisible()
  expect(
    screen.getByText(/Оплата настроена только через подписку/)
  ).toBeVisible()
})

it('counts cancelled subscriptions separately from expired ones in both languages', async () => {
  mockSubscriptionApi({
    billing_preference: 'subscription_first',
    subscriptions: [],
    all_subscriptions: ['cancelled', 'expired', 'expired'].map(
      (status, id) => ({
        subscription: { id: id + 1, plan_id: 1, status, end_time: 1 },
      })
    ),
  })
  renderSubscriptionPlansCard()
  expect(await screen.findByText('Отменённых: 1')).toBeVisible()
  expect(screen.getByText('Истёкших: 2')).toBeVisible()
  await act(() => i18n.changeLanguage('en'))
  expect(screen.getByText('1 cancelled')).toBeVisible()
  expect(screen.getByText('2 expired')).toBeVisible()
  expect(screen.getByText('Cancelled')).toBeVisible()
})
