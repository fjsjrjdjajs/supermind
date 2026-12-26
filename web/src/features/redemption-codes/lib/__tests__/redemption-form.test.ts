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
import type { TFunction } from 'i18next'
import { describe, expect, test } from 'vitest'

import { useSystemConfigStore } from '@/stores/system-config-store'

import { getRedemptionFormSchema } from '../redemption-form'

const t = ((key: string) => key) as unknown as TFunction

function parse(amount: number, count = 1) {
  return getRedemptionFormSchema(t).safeParse({
    name: 'Promo',
    quota_dollars: amount,
    expired_time: null,
    count,
  })
}

// The server refuses a code that adds nothing ("Redemption quota must be
// positive" in controller/redemption.go), so the form stops it first.
describe('redemption code amount', () => {
  test.each([0, -1])('rejects %s with the amount message', (amount) => {
    const result = parse(amount)

    expect(result.success).toBe(false)
    expect(result.error?.issues).toEqual([
      expect.objectContaining({
        path: ['quota_dollars'],
        message: 'Amount must be greater than 0',
      }),
    ])
  })

  test('accepts a positive amount', () => {
    expect(parse(0.5).success).toBe(true)
  })

  test('limits one issue to 10,000 USD, including the entire batch', () => {
    expect(parse(0.0000001).success).toBe(false)
    expect(parse(10_000).success).toBe(true)
    expect(parse(10_000.0000001).success).toBe(false)
    expect(parse(10_000.0001).success).toBe(false)
    expect(parse(100, 100).success).toBe(true)
    expect(parse(100.0001, 100).success).toBe(false)
    expect(parse(3333.3333, 3).success).toBe(true)
    expect(parse(3333.3334, 3).success).toBe(false)
    expect(parse(100_000_000_000).error?.issues[0]?.path).toEqual([
      'quota_dollars',
    ])
  })

  test('a custom exchange rate accepts the exact ceiling and rejects even a sub-unit excess', () => {
    const { config, setConfig } = useSystemConfigStore.getState()
    setConfig({
      currency: {
        ...config.currency,
        quotaDisplayType: 'CUSTOM',
        quotaPerUnit: 500_000,
        customCurrencyExchangeRate: 64.07,
      },
    })
    try {
      expect(parse(640_700).success).toBe(true)
      expect(parse(640_700.0000001).success).toBe(false)
    } finally {
      setConfig(config)
    }
  })

  test('only accepts whole tokens instead of silently rounding a credit', () => {
    const { config, setConfig } = useSystemConfigStore.getState()
    setConfig({ currency: { ...config.currency, quotaDisplayType: 'TOKENS' } })
    try {
      expect(parse(1.2).error?.issues[0]?.message).toBe(
        'Amount must be a whole number'
      )
      expect(parse(1).success).toBe(true)
    } finally {
      setConfig(config)
    }
  })
})

// The server trims the name and allows 1 to 20 characters.
describe('redemption code name', () => {
  const parseName = (name: string) =>
    getRedemptionFormSchema(t).safeParse({
      name,
      quota_dollars: 1,
      expired_time: null,
      count: 1,
    })

  test('rejects a blank name', () => {
    expect(parseName('   ').success).toBe(false)
  })

  test('trims the name and counts characters, not UTF-16 units', () => {
    expect(parseName('  Promo  ').data?.name).toBe('Promo')
    expect(parseName('🎁'.repeat(20)).success).toBe(true)
    expect(parseName('я'.repeat(21)).success).toBe(false)
  })
})
