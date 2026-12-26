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
import { describe, expect, test, vi } from 'vitest'

import { useSystemConfigStore } from '@/stores/system-config-store'

import { PAYMENT_TYPES } from '../constants'
import {
  dispatchSelectedPayment,
  getDefaultPaymentType,
  getMinTopupAmount,
  isEligibleCreemProduct,
  isStripePayment,
  isValidTopupAmount,
  isWaffoPayment,
  isWaffoPancakePayment,
  topupCreditedQuota,
} from './payment'

describe('payment type classification', () => {
  test('keeps Waffo and Waffo Pancake on their dedicated flows', () => {
    expect(isWaffoPayment(PAYMENT_TYPES.WAFFO)).toBe(true)
    expect(isWaffoPayment(PAYMENT_TYPES.WAFFO_PANCAKE)).toBe(false)
    expect(isWaffoPancakePayment(PAYMENT_TYPES.WAFFO_PANCAKE)).toBe(true)
    expect(isWaffoPancakePayment(PAYMENT_TYPES.WAFFO)).toBe(false)
    expect(isStripePayment(PAYMENT_TYPES.STRIPE)).toBe(true)
  })
})

describe('payment dispatch', () => {
  test('checks the order in its input units before rounding the credited balance', () => {
    const { config, setConfig } = useSystemConfigStore.getState()
    const currency = { ...config.currency, quotaPerUnit: 2.10006 }
    try {
      setConfig({ currency: { ...currency, quotaDisplayType: 'USD' } })
      expect(topupCreditedQuota(10_000)).toBe(21_001)
      expect(isValidTopupAmount(10_000)).toBe(true)
      expect(isValidTopupAmount(10_001)).toBe(false)
      expect(
        isEligibleCreemProduct({
          productId: 'excess',
          name: 'Raw credit',
          currency: 'USD',
          price: 1,
          quota: 21_001,
        })
      ).toBe(false)
      setConfig({ currency: { ...currency, quotaDisplayType: 'TOKENS' } })
      expect(isValidTopupAmount(21_000)).toBe(true)
      expect(isValidTopupAmount(21_001)).toBe(false)
    } finally {
      setConfig(config)
    }
  })

  test('preserves stored token minima and compares methods in the same units', () => {
    const { config, setConfig } = useSystemConfigStore.getState()
    setConfig({
      currency: {
        ...config.currency,
        quotaDisplayType: 'TOKENS',
        quotaPerUnit: 500_000,
      },
    })
    try {
      const info = {
        enable_online_topup: true,
        min_topup: 1,
        enable_stripe_topup: true,
        stripe_min_topup: 2,
        enable_waffo_topup: true,
        waffo_min_topup: 500_000,
        waffo_pay_methods: [{ name: 'Card' }],
        enable_waffo_pancake_topup: true,
        waffo_pancake_min_topup: 750_000,
        pay_methods: [
          { type: 'stripe', name: 'Stripe', min_topup: 2 },
          { type: 'alipay', name: 'Alipay', min_topup: 1_250_000 },
          { type: 'waffo_pancake', name: 'Pancake', min_topup: 750_000 },
        ],
        amount_options: [],
        discount: {},
      }
      expect(getDefaultPaymentType(info)).toBe('waffo')
      expect(getMinTopupAmount(info)).toBe(500_000)
      expect(getMinTopupAmount(info, 'stripe')).toBe(1_000_000)
      expect(getMinTopupAmount(info, 'alipay')).toBe(1_250_000)
      expect(getMinTopupAmount(info, 'waffo_pancake')).toBe(750_000)
      expect(getMinTopupAmount({ ...info, waffo_min_topup: 1 }, 'waffo')).toBe(
        500_000
      )
    } finally {
      setConfig(config)
    }
  })

  test('token minimum rounds up, credit only includes whole purchased units', () => {
    const { config, setConfig } = useSystemConfigStore.getState()
    setConfig({
      currency: {
        ...config.currency,
        quotaDisplayType: 'TOKENS',
        quotaPerUnit: 2.1,
      },
    })
    try {
      expect(
        getMinTopupAmount({
          enable_online_topup: true,
          enable_stripe_topup: false,
          min_topup: 2,
          stripe_min_topup: 1,
          pay_methods: [],
          amount_options: [],
          discount: {},
        })
      ).toBe(5)
      expect(topupCreditedQuota(5)).toBe(4)
      setConfig({
        currency: {
          ...config.currency,
          quotaDisplayType: 'TOKENS',
          quotaPerUnit: 500_000,
        },
      })
      expect(topupCreditedQuota(1_750_001)).toBe(1_500_000)
    } finally {
      setConfig(config)
    }
  })

  test.each([
    ['CUSTOM', 10_000],
    ['TOKENS', 5_000_000_000],
  ] as const)(
    'checks the %s limit again when confirming a top-up',
    async (quotaDisplayType, limit) => {
      const { config, setConfig } = useSystemConfigStore.getState()
      setConfig({
        currency: {
          ...config.currency,
          quotaDisplayType,
          quotaPerUnit: 500_000,
          customCurrencyExchangeRate: 3,
        },
      })
      try {
        const method = { name: 'Stripe', type: PAYMENT_TYPES.STRIPE }
        const regular = vi.fn().mockResolvedValue(true)
        const processors = { regular, waffo: regular, waffoPancake: regular }
        expect(
          await dispatchSelectedPayment(method, limit + 1, null, processors)
        ).toBe(false)
        expect(regular).not.toHaveBeenCalled()
        expect(
          await dispatchSelectedPayment(method, limit, null, processors)
        ).toBe(true)
        expect(regular).toHaveBeenCalledWith(limit, PAYMENT_TYPES.STRIPE)
      } finally {
        setConfig(config)
      }
    }
  )

  test('keeps the selected Waffo method index through confirmation', async () => {
    const calls: string[] = []
    const success = await dispatchSelectedPayment(
      { name: 'Waffo Card', type: PAYMENT_TYPES.WAFFO },
      120,
      3,
      {
        regular: async () => {
          calls.push('regular')
          return false
        },
        waffo: async (amount, index) => {
          calls.push(`waffo:${amount}:${index}`)
          return true
        },
        waffoPancake: async () => {
          calls.push('pancake')
          return false
        },
      }
    )

    expect(success).toBe(true)
    expect(calls).toEqual(['waffo:120:3'])
  })

  test('does not create a Waffo order without a selected method index', async () => {
    let called = false
    const success = await dispatchSelectedPayment(
      { name: 'Waffo Card', type: PAYMENT_TYPES.WAFFO },
      120,
      null,
      {
        regular: async () => false,
        waffo: async () => {
          called = true
          return true
        },
        waffoPancake: async () => false,
      }
    )

    expect(success).toBe(false)
    expect(called).toBe(false)
  })
})
