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
import { afterEach, expect, test } from 'vitest'

import { toIntlLocale } from '@/i18n/languages'
import { useSystemConfigStore } from '@/stores/system-config-store'

import {
  formatQuota,
  formatWalletAmount,
  parseQuotaFromDollars,
} from '../format'

const original = useSystemConfigStore.getState().config
afterEach(() => {
  useSystemConfigStore.getState().setConfig(original)
})

test('compact quotas do not round a single unit up to fifty units', () => {
  useSystemConfigStore.getState().setConfig({
    currency: {
      ...original.currency,
      quotaPerUnit: 500_000,
      quotaDisplayType: 'USD',
    },
  })
  expect(formatQuota(1)).toBe('$0.000002')
  expect(formatQuota(-1)).toBe('-$0.000002')
  expect(formatQuota(49)).toBe('$0.000098')
  expect(formatQuota(52_632)).toBe('$0.1053')
  expect(formatQuota(0)).toBe('$0')
})

test('converts an entered decimal amount to whole wallet units with just one rounding step', () => {
  useSystemConfigStore.getState().setConfig({
    currency: {
      ...original.currency,
      quotaPerUnit: 500_000,
      quotaDisplayType: 'CUSTOM',
      customCurrencyExchangeRate: 3,
    },
  })
  expect(parseQuotaFromDollars(54_043_195_528.4459)).toBe(9_007_199_254_740_983)
  expect(parseQuotaFromDollars(54_043_195_528.446)).toBeGreaterThan(
    Number.MAX_SAFE_INTEGER
  )
  expect(parseQuotaFromDollars(0.000003)).toBe(1)
  expect(parseQuotaFromDollars(-0.000003)).toBe(0)
  expect(parseQuotaFromDollars(-0.000004)).toBe(-1)
  expect(parseQuotaFromDollars(1e-7)).toBe(0)
})

test('preserves the entered decimal at the largest safe wallet balance', () => {
  const currency = { ...original.currency, quotaPerUnit: 500_000 }
  useSystemConfigStore.getState().setConfig({
    currency: { ...currency, quotaDisplayType: 'USD' },
  })
  expect(parseQuotaFromDollars('18014398509.481982')).toBe(
    Number.MAX_SAFE_INTEGER
  )
  expect(parseQuotaFromDollars('1.801439850948198E10')).toBe(
    Number.MAX_SAFE_INTEGER - 1
  )
  expect(parseQuotaFromDollars('0.00')).toBe(0)
  expect(parseQuotaFromDollars('0.0000001')).toBe(0)
  for (const invalid of [
    '',
    '.',
    '0x10',
    '1e999',
    '1e999999999',
    '1e-999',
    '1'.repeat(10_000),
  ]) {
    expect(parseQuotaFromDollars(invalid)).toBeNaN()
  }
  useSystemConfigStore.getState().setConfig({
    currency: {
      ...currency,
      quotaDisplayType: 'CUSTOM',
      customCurrencyExchangeRate: 3,
    },
  })
  expect(parseQuotaFromDollars('54043195528.445946')).toBe(
    Number.MAX_SAFE_INTEGER
  )
  expect(formatWalletAmount(-Number.MAX_SAFE_INTEGER, 'en', 6, false)).toBe(
    '-54,043,195,528.445946'
  )
  useSystemConfigStore.getState().setConfig({
    currency: { ...currency, quotaDisplayType: 'TOKENS' },
  })
  expect(parseQuotaFromDollars('9007199254740991.0')).toBe(
    Number.MAX_SAFE_INTEGER
  )
  expect(parseQuotaFromDollars('9007199254740991.1')).toBeNaN()
})

test('a large converted balance keeps its wallet units when entered again', () => {
  useSystemConfigStore.getState().setConfig({
    currency: {
      ...original.currency,
      quotaPerUnit: 500_000,
      quotaDisplayType: 'CUSTOM',
      customCurrencyExchangeRate: 0.6,
    },
  })
  const units = 2_666_666_666_666_682
  const display = formatWalletAmount(units, 'en', 6, false)
  expect(display).toBe('3,200,000,000.000018')
  expect(parseQuotaFromDollars(display.replaceAll(',', ''))).toBe(units)
})

test('shows every wallet unit in the largest safe USD balance', () => {
  useSystemConfigStore.getState().setConfig({
    currency: {
      ...original.currency,
      quotaPerUnit: 500_000,
      quotaDisplayType: 'USD',
    },
  })
  expect(formatWalletAmount(Number.MAX_SAFE_INTEGER, 'en', 6)).toBe(
    '$18,014,398,509.481982'
  )
  expect(formatWalletAmount(Number.MAX_SAFE_INTEGER, 'ru', 6)).toBe(
    '18\u00a0014\u00a0398\u00a0509,481982\u00a0$'
  )
  expect(
    formatWalletAmount(Number.MAX_SAFE_INTEGER, toIntlLocale('bad_tag'), 6)
  ).toBe(formatWalletAmount(Number.MAX_SAFE_INTEGER, undefined, 6))
})

test('hides conversion noise only when the displayed amount buys the same credit', () => {
  useSystemConfigStore.getState().setConfig({
    currency: {
      ...original.currency,
      quotaPerUnit: 500_000,
      quotaDisplayType: 'CUSTOM',
      customCurrencySymbol: '¥',
      customCurrencyExchangeRate: 7.2,
    },
  })
  expect(formatWalletAmount(138_888_889, 'en-US', 6)).toBe('¥ 2,000')
  expect(formatWalletAmount(138_888_890, 'en-US', 6)).toBe('¥ 2,000.000016')
  expect(formatWalletAmount(1, 'en-US', 6)).toBe('¥ 0.000014')
  expect(formatWalletAmount(5_000_000_001, 'en-US', 6)).toBe('¥ 72,000.000014')
})

test('a small converted balance is rounded once at display precision', () => {
  useSystemConfigStore.getState().setConfig({
    currency: {
      ...original.currency,
      quotaPerUnit: 500_000,
      quotaDisplayType: 'CUSTOM',
      customCurrencySymbol: '₽',
      customCurrencyExchangeRate: 83.25,
    },
  })
  expect(formatWalletAmount(1, 'en', 6)).toBe('₽ 0.000167')
  expect(formatWalletAmount(-1, 'en', 6)).toBe('₽ -0.000167')
  expect(formatWalletAmount(1, 'en', 7)).toBe('₽ 0.0001665')
})

test('keeps credits a single unit apart distinct even at a low exchange rate', () => {
  useSystemConfigStore.getState().setConfig({
    currency: {
      ...original.currency,
      quotaPerUnit: 2_000_000,
      quotaDisplayType: 'CUSTOM',
      customCurrencySymbol: '¥',
      customCurrencyExchangeRate: 0.1,
    },
  })
  expect(formatWalletAmount(1, 'en-US')).toBe('¥ 0.00000005')
  expect(formatWalletAmount(19_999_999_999, 'en-US', 6)).toBe('¥ 999.99999995')
  expect(formatWalletAmount(20_000_000_000, 'en-US', 6)).toBe('¥ 1,000')
  expect(formatWalletAmount(20_000_000_001, 'en-US', 6)).toBe(
    '¥ 1,000.00000005'
  )
})

test('supports fractional units per dollar and keeps raw token amounts unscaled', () => {
  const currency = { ...original.currency, quotaPerUnit: 2.5 }
  useSystemConfigStore.getState().setConfig({
    currency: { ...currency, quotaDisplayType: 'USD' },
  })
  expect(parseQuotaFromDollars(0.2)).toBe(1)
  expect(parseQuotaFromDollars(1.2)).toBe(3)
  useSystemConfigStore.getState().setConfig({
    currency: { ...currency, quotaDisplayType: 'TOKENS' },
  })
  expect(parseQuotaFromDollars(Number.MAX_SAFE_INTEGER)).toBe(
    Number.MAX_SAFE_INTEGER
  )
  expect(parseQuotaFromDollars(1.2)).toBe(1)
})

test('marks amounts below the precision limit instead of raising them to that limit', () => {
  useSystemConfigStore.getState().setConfig({
    currency: {
      ...original.currency,
      quotaDisplayType: 'CUSTOM',
      quotaPerUnit: 500000,
      customCurrencyExchangeRate: 1e-18,
      customCurrencySymbol: '¤',
    },
  })
  expect(formatWalletAmount(1, 'en', 6)).toBe('<¤ 0.00000000000000000001')
  expect(formatWalletAmount(-1, 'en', 6)).toBe('>¤ -0.00000000000000000001')
  expect(formatWalletAmount(0, 'en', 6)).toBe('¤ 0')
})
