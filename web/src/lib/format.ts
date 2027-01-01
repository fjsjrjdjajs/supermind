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
import dayjs from '@/lib/dayjs'

import {
  formatCurrencyFromUSD,
  formatLocalCurrencyAmount,
  formatQuotaWithCurrency,
  getCurrencyDisplay,
  getCurrencyFractionDigits,
} from './currency'
import { decimalRatio } from './decimal'

// ============================================================================
// Number Formatting
// ============================================================================

export function formatNumber(
  value: number | null | undefined,
  locales?: Intl.LocalesArgument
): string {
  if (value == null || Number.isNaN(value as number)) return '-'
  return Intl.NumberFormat(locales, { maximumFractionDigits: 2 }).format(
    value as number
  )
}

const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB']

/** A byte count in decimal units, for example 1.2 MB. */
export function formatBytes(
  bytes: number,
  locales?: Intl.LocalesArgument
): string {
  let value = bytes
  let unit = 0
  while (Math.abs(value) >= 1000 && unit < BYTE_UNITS.length - 1) {
    value /= 1000
    unit += 1
  }
  return `${Intl.NumberFormat(locales, { maximumFractionDigits: 1 }).format(value)} ${BYTE_UNITS[unit]}`
}

export function formatCompactNumber(
  value: number | null | undefined,
  locales?: Intl.LocalesArgument
): string {
  if (value == null || Number.isNaN(value as number)) return '-'
  return Intl.NumberFormat(locales, {
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(value as number)
}

export function formatPercent(
  value: number | null | undefined,
  locales?: Intl.LocalesArgument,
  minimumFractionDigits: 0 | 1 | 2 = 0
): string {
  if (value == null || Number.isNaN(value as number)) return '-'
  return Intl.NumberFormat(locales, {
    style: 'percent',
    minimumFractionDigits,
    maximumFractionDigits: 2,
  }).format((value as number) / 100)
}

export function formatCurrencyUSD(value: number | null | undefined): string {
  return formatCurrencyFromUSD(value == null ? null : (value as number))
}

// ============================================================================
// Quota Formatting (500,000 units = $1)
// ============================================================================

/**
 * Format quota into the configured display amount.
 * Quota is stored in units where `quotaPerUnit` equals 1 USD.
 */
export function formatQuota(quota: number): string {
  // The compact formatter floors tiny balances to 0.0001. Preserve wallet
  // precision below that threshold, including small negative adjustments.
  if (quota && Math.abs(quotaUnitsToDollars(quota)) < 0.0001) {
    return formatWalletAmount(quota, undefined, 6)
  }
  return formatQuotaWithCurrency(quota, {
    digitsLarge: 2,
    digitsSmall: 4,
    abbreviate: true,
  })
}

/**
 * Parse quota from the current display input back to quota units.
 */
export function parseQuotaFromDollars(amount: number | string): number {
  if (typeof amount === 'string') {
    // Limit both the coefficient and exponent before allocating a BigInt.
    if (
      amount.length > 1024 ||
      !Number.isFinite(Number(amount)) ||
      !/^-?(?:\d+|\d*\.\d+)(?:e[+-]?\d{1,3})?$/i.test(amount)
    ) {
      return Number.NaN
    }
  } else if (!Number.isFinite(amount)) {
    return 0
  }

  const { config, meta } = getCurrencyDisplay()

  if (meta.kind === 'tokens' && typeof amount === 'number') {
    return Math.round(amount)
  }

  const value = decimalRatio(String(amount).toLowerCase())
  if (
    typeof amount === 'string' &&
    Number(amount) === 0 &&
    value.numerator !== 0n
  ) {
    return Number.NaN
  }
  if (meta.kind === 'tokens') {
    if (value.numerator % value.denominator !== 0n) return Number.NaN
    return Number(value.numerator / value.denominator)
  }

  const { exchangeRate } = meta

  if (!Number.isFinite(exchangeRate) || !Number.isFinite(config.quotaPerUnit)) {
    return typeof amount === 'string' ? Number.NaN : 0
  }
  // Dividing by the rate in binary floating point can shift a large credit
  // by a whole unit. Round the exact ratio once, with ties toward +infinity
  // as in Math.round, including for negative balance adjustments.
  const rate = decimalRatio(String(exchangeRate > 0 ? exchangeRate : 1))
  const units = decimalRatio(String(config.quotaPerUnit))
  const numerator = value.numerator * units.numerator * rate.denominator
  const denominator = value.denominator * units.denominator * rate.numerator
  const whole = numerator / denominator
  const twiceRemainder = (numerator % denominator) * 2n
  if (twiceRemainder >= denominator) return Number(whole + 1n)
  if (twiceRemainder < -denominator) return Number(whole - 1n)
  return Number(whole)
}

// Wallet dialogs show the full credited amount, including long token counts.
export function formatWalletAmount(
  quota: number,
  locale?: Intl.LocalesArgument,
  fractionDigits?: number,
  showSymbol = true
): string {
  const { config, meta } = getCurrencyDisplay()
  if (meta.kind === 'tokens') {
    return formatNumber(quota, locale)
  }
  // A rounded input may buy the same credit yet visibly distort a tiny
  // balance. Below one currency unit, round only at display precision.
  const raw = quotaUnitsToDollars(quota)
  const amount = Math.abs(raw) < 1 ? raw : stableCreditAmount(quota, raw)
  let digits = fractionDigits ?? getCurrencyFractionDigits(amount)
  // Precise credits must distinguish adjacent wallet units. Also keep a
  // tiny credit from being rounded up to the formatter's minimum amount.
  if (
    fractionDigits !== undefined ||
    (amount !== 0 && Math.abs(amount) < 10 ** -digits)
  ) {
    const unitDigits = Math.ceil(
      Math.log10(config.quotaPerUnit / meta.exchangeRate)
    )
    digits = Math.min(20, Math.max(digits, unitDigits))
  }
  let displayAmount: number | `${number}` = amount
  if (
    fractionDigits !== undefined &&
    Number.isSafeInteger(quota) &&
    Number.isFinite(raw) &&
    amount === raw &&
    Math.abs(raw) >= 10 ** -digits
  ) {
    // Round the exact ratio once. A float can put a converted balance on the
    // wrong side of a rounding boundary even when adjacent units are distinct.
    const { numerator, denominator } = quotaDisplayRatio(
      Math.abs(quota),
      config.quotaPerUnit,
      meta.exchangeRate
    )
    const rounded =
      (numerator * 10n ** BigInt(digits) + denominator / 2n) / denominator
    displayAmount =
      `${quota < 0 ? '-' : ''}${rounded}e-${digits}` as `${number}`
  }
  const formatted = formatLocalCurrencyAmount(displayAmount, {
    abbreviate: false,
    locale,
    showSymbol,
    digitsLarge: digits,
    digitsSmall: digits,
  })
  if (amount !== 0 && Math.abs(amount) < 10 ** -digits) {
    return `${amount < 0 ? '>' : '<'}${formatted}`
  }
  return formatted
}

// The server enforces the same per-operation limit in common/quota_math.go.
export const MAX_WALLET_OPERATION_USD = 10_000

export function getWalletOperationQuotaLimit(): number {
  const { config } = getCurrencyDisplay()
  if (!Number.isFinite(config.quotaPerUnit) || config.quotaPerUnit <= 0) {
    return 0
  }
  const units = decimalRatio(String(config.quotaPerUnit))
  const quota =
    (BigInt(MAX_WALLET_OPERATION_USD) * units.numerator) / units.denominator
  return Math.min(Number.MAX_SAFE_INTEGER, Number(quota))
}

export function formatWalletOperationLimit(
  locale?: Intl.LocalesArgument
): string {
  return formatWalletAmount(
    getWalletOperationQuotaLimit(),
    locale,
    getCurrencyFractionDigits(0)
  ).replaceAll(' ', '\u00a0')
}

/**
 * Convert quota units to the configured display amount.
 * Reverse of parseQuotaFromDollars.
 */
export function quotaUnitsToDollars(units: number): number {
  const { config, meta } = getCurrencyDisplay()
  const { quotaPerUnit } = config
  if (meta.kind === 'tokens') {
    return units
  }

  if (
    !Number.isSafeInteger(units) ||
    !Number.isFinite(quotaPerUnit) ||
    !Number.isFinite(meta.exchangeRate)
  ) {
    return (units / quotaPerUnit) * meta.exchangeRate
  }
  // Keep the input boundary exact. A binary product such as 10,000 × 64.07
  // would otherwise reject 640,700 in the field that advertises that maximum.
  const { numerator, denominator } = quotaDisplayRatio(
    units,
    quotaPerUnit,
    meta.exchangeRate
  )
  return (
    Number(numerator / denominator) +
    Number(numerator % denominator) / Number(denominator)
  )
}

function quotaDisplayRatio(
  units: number,
  quotaPerUnit: number,
  exchangeRate: number
) {
  const scale = decimalRatio(String(quotaPerUnit))
  const rate = decimalRatio(String(exchangeRate))
  return {
    numerator: BigInt(units) * rate.numerator * scale.denominator,
    denominator: scale.numerator * rate.denominator,
  }
}

// Whole wallet units can turn ¥2,000 into ¥2,000.000002. Show the rounded
// amount only if re-entering it would give exactly the same credit.
export function quotaUnitsToEditableAmount(units: number): number {
  return stableCreditAmount(units, quotaUnitsToDollars(units))
}

function stableCreditAmount(units: number, amount: number): number {
  if (Number.isInteger(amount)) return amount
  const rounded = Number(amount.toFixed(getCurrencyFractionDigits(amount)))
  return parseQuotaFromDollars(rounded) === units ? rounded : amount
}

// ============================================================================
// Timestamp Formatting
// ============================================================================

/**
 * Format Unix timestamp (seconds) to YYYY-MM-DD HH:mm:ss
 */
export function formatTimestamp(timestamp: number): string {
  if (timestamp === -1) {
    return 'Never'
  }
  return formatTimestampToDate(timestamp)
}

/**
 * Format timestamp to YYYY-MM-DD HH:mm:ss
 * @param timestamp - Timestamp in seconds or milliseconds
 * @param unit - Unit of the timestamp ('seconds' or 'milliseconds')
 */
export function formatTimestampToDate(
  timestamp?: number,
  unit: 'seconds' | 'milliseconds' = 'seconds'
): string {
  if (!timestamp || timestamp === -1 || timestamp === 0) {
    return '-'
  }
  const ms = unit === 'seconds' ? timestamp * 1000 : timestamp
  return dayjs(ms).format('YYYY-MM-DD HH:mm:ss')
}

/**
 * Whether a past moment is less than a minute old. The console writes such a
 * moment as "Just now" instead of "0 seconds ago".
 * @param timestampMs - The moment, in milliseconds
 * @param now - The current time, in milliseconds
 */
export function isJustNow(timestampMs: number, now: number): boolean {
  return timestampMs <= now && now - timestampMs < 60_000
}

/**
 * Format timestamp as relative time, e.g. "30 seconds ago".
 * @param timestamp - Timestamp in seconds or milliseconds
 * @param unit - Unit of the timestamp ('seconds' or 'milliseconds')
 * @param locales - Locale passed to Intl.RelativeTimeFormat
 * @param style - `short` abbreviates the unit for narrow cells ("9 hr. ago",
 *   «9 ч назад»). Do not use `narrow`: in Russian it drops "назад" and writes
 *   the past as a minus sign («-9 ч»).
 * @param now - The moment to measure from, in milliseconds; a view that
 *   ticks its own clock passes it so the text agrees with its other checks.
 */
export function formatTimestampRelative(
  timestamp?: number,
  unit: 'seconds' | 'milliseconds' = 'seconds',
  locales?: Intl.LocalesArgument,
  style: 'long' | 'short' = 'long',
  now: number = Date.now()
): string {
  if (!timestamp || timestamp === -1 || timestamp === 0) {
    return '-'
  }

  const ms = unit === 'seconds' ? timestamp * 1000 : timestamp
  const diffSeconds = Math.round((ms - now) / 1000)
  const absSeconds = Math.abs(diffSeconds)
  const formatter = new Intl.RelativeTimeFormat(locales, {
    numeric: 'always',
    style,
  })

  if (absSeconds < 60) {
    return formatter.format(diffSeconds, 'second')
  }
  if (absSeconds < 3600) {
    return formatter.format(Math.round(diffSeconds / 60), 'minute')
  }
  if (absSeconds < 86400) {
    return formatter.format(Math.round(diffSeconds / 3600), 'hour')
  }
  if (absSeconds < 2592000) {
    return formatter.format(Math.round(diffSeconds / 86400), 'day')
  }
  if (absSeconds < 31536000) {
    return formatter.format(Math.round(diffSeconds / 2592000), 'month')
  }
  return formatter.format(Math.round(diffSeconds / 31536000), 'year')
}

/** Format a Date object to YYYY-MM-DD HH:mm:ss */
export function formatDateTimeStr(date: Date): string {
  return dayjs(date).format('YYYY-MM-DD HH:mm:ss')
}

/** Format a Date object to YYYY-MM-DD */
export function formatDateStr(date: Date): string {
  return dayjs(date).format('YYYY-MM-DD')
}

/** Format a Date object to HH:mm:ss */
export function formatTimeStr(date: Date): string {
  return dayjs(date).format('HH:mm:ss')
}

/**
 * Format quota for usage logs with higher precision
 * Uses 6 decimal places to show very small costs accurately
 */
export function formatLogQuota(
  quota: number,
  locale?: Intl.LocalesArgument
): string {
  return formatQuotaWithCurrency(quota, {
    locale,
    digitsLarge: 4,
    digitsSmall: 6,
    abbreviate: false,
  })
}

/**
 * Format tokens count with K/M suffixes
 */
export function formatTokens(tokens: number): string {
  if (tokens === 0) return '-'
  if (tokens < 1000) return tokens.toString()
  if (tokens < 1000000) return `${(tokens / 1000).toFixed(1)}K`
  return `${(tokens / 1000000).toFixed(2)}M`
}

export function formatTimeUnit(
  value: number,
  unit: 'millisecond' | 'second',
  fractionDigits: number,
  locales?: Intl.LocalesArgument
): string {
  return new Intl.NumberFormat(locales, {
    style: 'unit',
    unit,
    unitDisplay: 'narrow',
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(value)
}

/**
 * The time a request took, narrow and localized: one decimal below a minute
 * ("1.5s", in Russian "1,5 с"), then minutes and seconds ("2m 5s").
 *
 * @param seconds - Elapsed seconds
 * @param locales - Locale passed to Intl.NumberFormat
 */
export function formatUseTime(
  seconds: number,
  locales?: Intl.LocalesArgument
): string {
  if (seconds < 60) return formatTimeUnit(seconds, 'second', 1, locales)
  return formatUptime(seconds, locales, 'second')
}

/**
 * A short duration given in milliseconds, narrow and localized: whole
 * milliseconds below a second ("250ms", in Russian "250 мс"), then seconds
 * with two decimals ("1.25s", "1,25 с"). A non-zero time under a millisecond
 * reads as 1ms.
 *
 * @param ms - Duration in milliseconds
 * @param locales - Locale passed to Intl.NumberFormat
 */
export function formatDurationMs(
  ms: number,
  locales?: Intl.LocalesArgument
): string {
  if (ms < 1000) {
    return formatTimeUnit(
      Math.max(1, Math.round(ms)),
      'millisecond',
      0,
      locales
    )
  }
  return formatTimeUnit(ms / 1000, 'second', 2, locales)
}

export type CountUnit =
  | 'year'
  | 'month'
  | 'week'
  | 'day'
  | 'hour'
  | 'minute'
  | 'second'

/**
 * A count of a time unit in words, in the grammatical form the number takes:
 * "1 month", "5 months"; in Russian "1 месяц", "3 месяца", "5 месяцев".
 * Concatenating a number with a translated plural noun gets these wrong.
 *
 * @param locales - Locale passed to Intl.NumberFormat
 */
export function formatUnitCount(
  value: number,
  unit: CountUnit,
  locales?: Intl.LocalesArgument
): string {
  return new Intl.NumberFormat(locales, {
    style: 'unit',
    unit,
    unitDisplay: 'long',
    maximumFractionDigits: 0,
  }).format(value)
}

const UPTIME_UNITS = [
  ['day', 86400],
  ['hour', 3600],
  ['minute', 60],
  ['second', 1],
] as const

/**
 * Format an elapsed time as its two largest units, narrow and localized:
 * "3d 4h", "4h 12m", "12m". A zero second unit is left out ("3d"), and less
 * than the smallest unit reads as zero of it ("0m").
 *
 * @param seconds - Elapsed seconds; negative values count as zero
 * @param locales - Locale passed to Intl.NumberFormat
 * @param smallestUnit - The finest unit shown: minutes by default, or seconds
 *   for short durations such as "45s" or "2m 5s"
 */
export function formatUptime(
  seconds: number,
  locales?: Intl.LocalesArgument,
  smallestUnit: 'minute' | 'second' = 'minute'
): string {
  let rest = Math.max(0, Math.floor(seconds))
  const parts: string[] = []
  for (const [unit, size] of UPTIME_UNITS) {
    const value = Math.floor(rest / size)
    rest -= value * size
    const leading = parts.length === 0
    if (leading && value === 0 && unit !== smallestUnit) continue
    if (!leading && value === 0) break
    parts.push(
      new Intl.NumberFormat(locales, {
        style: 'unit',
        unit,
        unitDisplay: 'narrow',
      }).format(value)
    )
    if (parts.length === 2 || unit === smallestUnit) break
  }
  return parts.join(' ')
}

/**
 * Format timestamp to date input value (YYYY-MM-DDTHH:mm)
 */
export function formatTimestampForInput(timestamp: number): string {
  if (timestamp === -1) {
    return ''
  }
  return dayjs(timestamp * 1000).format('YYYY-MM-DDTHH:mm')
}

/**
 * Parse datetime-local input to Unix timestamp
 */
export function parseTimestampFromInput(value: string): number {
  if (!value) {
    return -1
  }
  const date = new Date(value)
  return Math.floor(date.getTime() / 1000)
}

// ============================================================================
// Color Generation
// ============================================================================

/**
 * Generate a consistent color from a string
 * Uses HSL for better color distribution
 */
export function stringToColor(str: string): string {
  if (!str) return 'gray'

  // Generate hash from string
  let hash = 0
  for (let i = 0; i < str.length; i++) {
    hash = str.charCodeAt(i) + ((hash << 5) - hash)
    hash = hash & hash // Convert to 32-bit integer
  }

  // Use hash to generate hue (0-360)
  const hue = Math.abs(hash % 360)

  // Use saturation and lightness that work well for tags
  const saturation = 65 + (Math.abs(hash) % 10) // 65-75%
  const lightness = 55 + (Math.abs(hash >> 8) % 10) // 55-65%

  return `hsl(${hue}, ${saturation}%, ${lightness}%)`
}
