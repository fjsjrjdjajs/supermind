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
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { expect, test } from 'vitest'

import en from '@/i18n/locales/en.json'
import ru from '@/i18n/locales/ru.json'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { CreemProductsSection } from '../components/creem-products-section'
import { CreemConfirmDialog } from '../components/dialogs/creem-confirm-dialog'
import type { CreemProduct } from '../types'

// A Creem product credits product.quota billing units to the balance; the
// client reads that amount in the display currency, not as a raw unit count.
const product: CreemProduct = {
  productId: 'prod_1',
  name: 'Starter',
  price: 5,
  currency: 'USD',
  quota: useSystemConfigStore.getState().config.currency.quotaPerUnit * 2,
}

test.each([
  { lng: 'en', added: 'Added to balance', amount: '$2' },
  { lng: 'ru', added: 'Зачисляется на баланс', amount: '2 $' },
  { lng: 'invalid locale', added: 'Added to balance', amount: '$2' },
])(
  'a Creem product shows the money it adds to the balance ($lng)',
  async ({ lng, added, amount }) => {
    const i18n = createInstance()
    await i18n.init({
      lng,
      fallbackLng: 'en',
      resources: { en, ru, 'invalid locale': en },
      interpolation: { escapeValue: false },
    })
    render(
      <I18nextProvider i18n={i18n}>
        <CreemProductsSection products={[product]} onProductSelect={() => {}} />
        <CreemConfirmDialog
          open
          onOpenChange={() => {}}
          product={product}
          onConfirm={() => {}}
          processing={false}
        />
      </I18nextProvider>
    )

    expect(screen.getByText(`${added}: ${amount}`)).toBeVisible()
    expect(screen.getByRole('dialog')).toHaveTextContent(`${added}${amount}`)
    expect(document.body.textContent).not.toContain(String(product.quota))
  }
)
