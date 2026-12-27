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
import { expect, it } from 'vitest'

import en from '@/i18n/locales/en.json'
import ru from '@/i18n/locales/ru.json'

import { WalletStatsCard } from '../components/wallet-stats-card'
import type { UserWalletData } from '../types'

it('gives the available balance a full row on narrow screens and pairs the secondary totals', () => {
  render(<WalletStatsCard user={null} />)
  const balance = screen.getByText('Current Balance').closest('dt')
  expect(balance?.parentElement).toHaveClass('col-span-2', 'sm:col-span-1')
  expect(balance?.closest('dl')).toHaveClass('grid-cols-2', 'sm:grid-cols-3')
  expect(screen.getAllByRole('definition')).toHaveLength(3)
})

it.each([
  ['en', '$0.000002'],
  ['ru', '0,000002 $'],
  ['invalid locale', '$0.000002'],
])(
  'shows a single wallet unit at its real value in %s',
  async (lng, expected) => {
    const i18n = createInstance()
    await i18n.init({
      lng,
      fallbackLng: 'en',
      resources: { en, ru, 'invalid locale': en },
    })
    render(
      <I18nextProvider i18n={i18n}>
        <WalletStatsCard
          user={{ quota: 1, used_quota: 1, request_count: 7 } as UserWalletData}
        />
      </I18nextProvider>
    )
    expect(screen.getAllByText(expected)).toHaveLength(2)
  }
)
