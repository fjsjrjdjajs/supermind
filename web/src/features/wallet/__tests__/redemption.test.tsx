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
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { I18nextProvider, initReactI18next } from 'react-i18next'
import { beforeEach, expect, it, vi } from 'vitest'

import en from '@/i18n/locales/en.json'

import { RechargeFormCard } from '../components/recharge-form-card'

const i18n = createInstance()

beforeEach(async () => {
  await i18n.use(initReactI18next).init({
    lng: 'en',
    fallbackLng: false,
    nsSeparator: false,
    resources: { en },
    interpolation: { escapeValue: false },
  })
})

function renderCard(
  redemptionCode: string,
  onRedeem = vi.fn(),
  topupLink?: string
) {
  render(
    <I18nextProvider i18n={i18n}>
      <RechargeFormCard
        topupInfo={null}
        topupLink={topupLink}
        presetAmounts={[]}
        selectedPreset={null}
        topupAmount={1}
        paymentAmount={1}
        priceRatio={1}
        calculating={false}
        paymentLoading={null}
        redemptionCode={redemptionCode}
        redeeming={false}
        onSelectPreset={vi.fn()}
        onTopupAmountChange={vi.fn()}
        onPaymentMethodSelect={vi.fn()}
        onRedemptionCodeChange={vi.fn()}
        onRedeem={onRedeem}
      />
    </I18nextProvider>
  )
  return onRedeem
}

it.each([
  { case: 'empty', code: '' },
  { case: 'blank', code: '   ' },
])('disables Redeem while the code field is $case', async ({ code }) => {
  const onRedeem = renderCard(code)
  const redeem = screen.getByRole('button', { name: 'Redeem' })

  expect(redeem).toBeDisabled()
  await userEvent.click(redeem)
  expect(onRedeem).not.toHaveBeenCalled()
})

it('enables Redeem once a code is entered', async () => {
  const onRedeem = renderCard('GIFT-2026')
  const redeem = screen.getByRole('button', { name: 'Redeem' })

  expect(redeem).toBeEnabled()
  await userEvent.click(redeem)
  expect(onRedeem).toHaveBeenCalledOnce()
})

it('does not ask for an amount and payment method when only codes can add funds', () => {
  renderCard('')

  expect(screen.getByText('Add funds with a redemption code')).toBeVisible()
  expect(
    screen.queryByText('Choose an amount and payment method')
  ).not.toBeInTheDocument()
})

it('identifies an external top-up site separately from redeeming a code', () => {
  renderCard('', vi.fn(), 'https://store.example.com/pay')
  const link = screen.getByRole('link', { name: /store.example.com/ })
  expect(link).toHaveAttribute('href', 'https://store.example.com/pay')
  expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  expect(screen.queryByText(/Need a redemption code/)).toBeNull()
  expect(screen.getByRole('button', { name: 'Redeem' })).toBeDisabled()
})

it.each(['', '   ', 'javascript:void(0)', 'invalid'])(
  'omits an empty or unusable external top-up link (%s)',
  (url) => {
    renderCard('', vi.fn(), url)
    expect(screen.queryByRole('link')).toBeNull()
  }
)
