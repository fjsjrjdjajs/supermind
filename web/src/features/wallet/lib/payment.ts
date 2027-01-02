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
import { getCurrencyDisplay } from '@/lib/currency'
import { decimalRatio } from '@/lib/decimal'
import {
  getWalletOperationQuotaLimit,
  MAX_WALLET_OPERATION_USD,
} from '@/lib/format'
import { getServerMessage } from '@/lib/server-error-message'

import {
  PAYMENT_TYPES,
  DEFAULT_PRESET_MULTIPLIERS,
  DEFAULT_PAYMENT_TYPE,
  DEFAULT_MIN_TOPUP,
} from '../constants'
import type {
  CreemProduct,
  PaymentMethod,
  PresetAmount,
  TopupInfo,
} from '../types'

// ============================================================================
// Payment Processing Functions
// ============================================================================

// Standard top-ups use whole USD even with a custom display currency.
// Only token-mode clients send the raw wallet units instead.
export function getTopupAmountLimit(): number {
  return getCurrencyDisplay().meta.kind === 'tokens'
    ? getWalletOperationQuotaLimit()
    : MAX_WALLET_OPERATION_USD
}

// Payment gateways sell whole USD units even when the input is in tokens.
// Keep the original amount as the request and discount key.
export function topupUnitsUSD(amount: number): number {
  if (!Number.isSafeInteger(amount) || amount <= 0) return 0
  const { meta } = getCurrencyDisplay()
  if (meta.kind !== 'tokens') return amount
  if (!Number.isFinite(meta.quotaPerUnit)) return 0
  const units = decimalRatio(String(meta.quotaPerUnit))
  return Number((BigInt(amount) * units.denominator) / units.numerator)
}

// Show the actual whole wallet units credited after converting to whole USD.
// The raw token input may include a remainder that the gateway never sells.
export function topupCreditedQuota(amount: number): number {
  const usd = topupUnitsUSD(amount)
  const { config } = getCurrencyDisplay()
  if (!Number.isSafeInteger(usd) || !Number.isFinite(config.quotaPerUnit)) {
    return 0
  }
  const units = decimalRatio(String(config.quotaPerUnit))
  const quota =
    (BigInt(usd) * units.numerator + units.denominator / 2n) / units.denominator
  return Number(quota)
}

export function isValidTopupAmount(amount: number): boolean {
  if (amount > getTopupAmountLimit()) return false
  const credit = topupCreditedQuota(amount)
  // The order was capped in its own units. A fractional exchange rate can
  // round its settlement one unit above the maximum for raw token input.
  return Number.isSafeInteger(credit) && credit > 0
}

export function isEligibleCreemProduct(product: CreemProduct): boolean {
  return (
    Number.isSafeInteger(product.quota) &&
    product.quota > 0 &&
    product.quota <= getWalletOperationQuotaLimit()
  )
}

// Match calcSubscriptionBalanceQuota. A binary float product can put an
// exact balance a fraction above a whole unit before rounding up.
export function subscriptionBalanceCost(
  priceUSD: number,
  quotaPerUnit: number
): number | null {
  if (
    !Number.isFinite(priceUSD) ||
    priceUSD < 0 ||
    !Number.isFinite(quotaPerUnit) ||
    quotaPerUnit <= 0
  ) {
    return null
  }
  const price = decimalRatio(String(priceUSD))
  const units = decimalRatio(String(quotaPerUnit))
  const numerator = price.numerator * units.numerator
  const denominator = price.denominator * units.denominator
  const cost = Number((numerator + denominator - 1n) / denominator)
  return Number.isSafeInteger(cost) ? cost : null
}

export const MAX_PLATEGA_RUB = 10_000

const plategaRatePattern = /^\d{1,6}(\.\d{1,6})?$/

// A USD order can use the last few kopecks, while a RUB order is for whole
// rubles. Both are subject to the gateway ceiling and the wallet limit.
export function getPlategaKopeckLimit(rate: string): number {
  if (!plategaRatePattern.test(rate)) return 0
  const { numerator, denominator } = decimalRatio(rate)
  const maximum =
    (BigInt(MAX_WALLET_OPERATION_USD) * 100n * numerator) / denominator
  return Math.min(MAX_PLATEGA_RUB * 100, Number(maximum))
}

export function getPlategaRubleLimit(rate: string): number {
  return Math.floor(getPlategaKopeckLimit(rate) / 100)
}

// Match plategaConfig.quota before formatting. The server rounds to whole
// wallet units first, which can move the displayed value across a cent.
export function estimatePlategaQuota(
  rubles: number,
  rate: string,
  quotaPerUnit: number
): number | null {
  if (
    !Number.isSafeInteger(rubles) ||
    rubles <= 0 ||
    rubles > getPlategaRubleLimit(rate) ||
    !Number.isFinite(quotaPerUnit) ||
    quotaPerUnit <= 0
  ) {
    return null
  }
  const units = decimalRatio(String(quotaPerUnit))
  const price = decimalRatio(rate)
  const numerator = BigInt(rubles) * units.numerator * price.denominator
  const denominator = units.denominator * price.numerator
  const quota = Number((numerator + denominator / 2n) / denominator)
  return Number.isSafeInteger(quota) && quota > 0 ? quota : null
}

// Compute the charge even when it exceeds the payment limit so that the
// checkout can distinguish an excessive price from invalid wallet units.
export function getPlategaUSDPrice(value: string, rate: string) {
  if (
    !/^\d{1,13}([.,]\d{1,2})?$/.test(value) ||
    !plategaRatePattern.test(rate)
  ) {
    return null
  }
  const [whole, fraction = ''] = value.split(/[.,]/)
  const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'))
  const price = decimalRatio(rate)
  const kopecks = Number(
    (cents * price.numerator + price.denominator / 2n) / price.denominator
  )
  if (!Number.isSafeInteger(kopecks) || kopecks <= 0) return null
  return { cents: Number(cents), kopecks }
}

// Reject a credit that cannot be represented in whole wallet units.
export function quotePlategaUSD(
  value: string,
  rate: string,
  quotaPerUnit: number
) {
  const charge = getPlategaUSDPrice(value, rate)
  if (
    !charge ||
    charge.cents > MAX_WALLET_OPERATION_USD * 100 ||
    charge.kopecks > MAX_PLATEGA_RUB * 100 ||
    !Number.isFinite(quotaPerUnit) ||
    quotaPerUnit <= 0
  ) {
    return null
  }
  const units = decimalRatio(String(quotaPerUnit))
  const numerator = BigInt(charge.cents) * units.numerator
  const denominator = 100n * units.denominator
  const quota = Number(numerator / denominator)
  if (numerator % denominator !== 0n || !Number.isSafeInteger(quota)) {
    return null
  }
  return { ...charge, quota }
}

/**
 * Payment endpoints answer errors as {"message": "error", "data": text}. When
 * the response also carries a message_key, this is its translation; callers
 * fall back to the text they already read.
 */
export function getPaymentErrorTranslation(
  response: unknown
): string | undefined {
  if (!response || typeof response !== 'object') return undefined
  const body = response as Record<string, unknown>
  if (typeof body.message_key !== 'string' || !body.message_key) {
    return undefined
  }
  return getServerMessage(body)
}

/**
 * Check if browser is Safari
 */
function isSafariBrowser(): boolean {
  return (
    navigator.userAgent.includes('Safari') &&
    !navigator.userAgent.includes('Chrome')
  )
}

/**
 * Submit payment form (for non-Stripe payments)
 */
export function submitPaymentForm(
  url: string,
  params: Record<string, unknown>
): void {
  const form = document.createElement('form')
  form.action = url
  form.method = 'POST'

  // Don't open in new tab for Safari
  if (!isSafariBrowser()) {
    form.target = '_blank'
  }

  // Add form parameters
  Object.entries(params).forEach(([key, value]) => {
    const input = document.createElement('input')
    input.type = 'hidden'
    input.name = key
    input.value = String(value)
    form.appendChild(input)
  })

  document.body.appendChild(form)
  form.submit()
  document.body.removeChild(form)
}

/**
 * Check if payment method is Stripe
 */
export function isStripePayment(paymentType: string): boolean {
  return paymentType === PAYMENT_TYPES.STRIPE
}

/**
 * Check if payment method is Waffo
 */
export function isWaffoPayment(paymentType: string): boolean {
  return paymentType === PAYMENT_TYPES.WAFFO
}

/**
 * Check if payment method is Waffo Pancake
 *
 * Pancake is a metered-style payment that goes through a dedicated checkout
 * URL flow rather than the generic epay form submission, so it must be
 * special-cased in payment dispatch logic.
 */
export function isWaffoPancakePayment(paymentType: string): boolean {
  return paymentType === PAYMENT_TYPES.WAFFO_PANCAKE
}

export interface PaymentProcessors {
  regular: (topupAmount: number, paymentType: string) => Promise<boolean>
  waffo: (topupAmount: number, payMethodIndex: number) => Promise<boolean>
  waffoPancake: (topupAmount: number) => Promise<boolean>
}

export async function dispatchSelectedPayment(
  paymentMethod: PaymentMethod,
  topupAmount: number,
  waffoMethodIndex: number | null,
  processors: PaymentProcessors
): Promise<boolean> {
  if (!isValidTopupAmount(topupAmount)) return false
  if (isWaffoPayment(paymentMethod.type)) {
    if (waffoMethodIndex === null) {
      return false
    }
    return processors.waffo(topupAmount, waffoMethodIndex)
  }

  if (isWaffoPancakePayment(paymentMethod.type)) {
    return processors.waffoPancake(topupAmount)
  }

  return processors.regular(topupAmount, paymentMethod.type)
}

// Compare all methods in the field's units. Only Epay and Stripe store
// their gateway minimum in USD. Method-specific and Waffo quantities are
// already in the units the client submits.
function minimumForMethod(info: TopupInfo | null, type: string) {
  const method = info?.pay_methods?.find((item) => item.type === type)
  let quantity = method?.min_topup || 0
  let usd = DEFAULT_MIN_TOPUP
  if (isWaffoPayment(type)) {
    quantity = Math.max(quantity, info?.waffo_min_topup || 0)
  } else if (isWaffoPancakePayment(type)) {
    quantity = Math.max(quantity, info?.waffo_pancake_min_topup || 0)
  } else {
    const minimum = isStripePayment(type)
      ? info?.stripe_min_topup
      : info?.min_topup
    usd = Math.max(usd, minimum || 0)
  }
  const { meta } = getCurrencyDisplay()
  if (meta.kind !== 'tokens') return Math.ceil(Math.max(usd, quantity))
  const units = decimalRatio(String(meta.quotaPerUnit))
  const tokens =
    (BigInt(Math.ceil(usd)) * units.numerator + units.denominator - 1n) /
    units.denominator
  return Math.max(Math.ceil(quantity), Number(tokens))
}

// Start at the smallest available minimum, keeping the listed order for ties.
export function getDefaultPaymentType(info: TopupInfo | null): string {
  if (!info) return DEFAULT_PAYMENT_TYPE
  const types = new Set(info.pay_methods?.map((method) => method.type))
  if (info.enable_stripe_topup) types.add(PAYMENT_TYPES.STRIPE)
  if (info.enable_waffo_topup && info.waffo_pay_methods?.length) {
    types.add(PAYMENT_TYPES.WAFFO)
  }
  if (info.enable_waffo_pancake_topup) types.add(PAYMENT_TYPES.WAFFO_PANCAKE)
  let selected: string = DEFAULT_PAYMENT_TYPE
  let lowest = Infinity
  for (const type of types) {
    const minimum = minimumForMethod(info, type)
    if (minimum >= lowest) continue
    selected = type
    lowest = minimum
  }
  return selected
}

export function getMinTopupAmount(
  info: TopupInfo | null,
  type = getDefaultPaymentType(info)
): number {
  return minimumForMethod(info, type)
}

/**
 * Generate preset amounts based on minimum topup
 */
export function generatePresetAmounts(minAmount: number): PresetAmount[] {
  return DEFAULT_PRESET_MULTIPLIERS.map((multiplier) => ({
    value: minAmount * multiplier,
  }))
}

/**
 * Merge custom preset amounts with discounts
 */
export function mergePresetAmounts(
  amountOptions: number[],
  discounts: Record<number, number>
): PresetAmount[] {
  if (!amountOptions || amountOptions.length === 0) {
    return []
  }

  return amountOptions.map((amount) => ({
    value: amount,
    discount: discounts[amount] || 1.0,
  }))
}
