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
import i18next from 'i18next'

import { formatDurationMs, formatPercent } from '@/lib/format'

/** An offset distinguishes the two occurrences of a repeated local hour. */
export function measurementClock(
  locale: Intl.LocalesArgument,
  showOffset = true
) {
  return new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: showOffset ? 'shortOffset' : undefined,
  })
}

/** Speed without the unit for columns that already label tokens per second. */
export function formatThroughputValue(
  tps: number,
  locales?: Intl.LocalesArgument,
  approximate = false
): string {
  if (!Number.isFinite(tps) || tps <= 0) return '—'
  const fractionDigits = tps < 10 ? 2 : 1
  const value = new Intl.NumberFormat(locales, {
    notation: tps >= 1_000 ? 'compact' : 'standard',
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(tps)
  return approximate ? `≈ ${value}` : value
}

/** Tokens per second, localized: "12.5 tokens/s", in Russian "12,5 токенов/с". */
export function formatThroughput(
  tps: number,
  locales?: Intl.LocalesArgument,
  approximate = false
): string {
  const value = formatThroughputValue(tps, locales, approximate)
  return value === '—' ? value : i18next.t('{{value}} tokens/s', { value })
}

/** A latency in milliseconds, localized: "250ms", "1.25s"; "250 мс", "1,25 с". */
export function formatLatency(ms: number, locales?: Intl.LocalesArgument) {
  if (!Number.isFinite(ms) || ms <= 0) return '—'
  return formatDurationMs(ms, locales)
}

export function formatUptimePct(
  pct: number,
  locales?: Intl.LocalesArgument
): string {
  if (!Number.isFinite(pct)) return '—'
  return formatPercent(pct, locales, 2)
}

export type SuccessRateLevel =
  | 'excellent'
  | 'good'
  | 'warning'
  | 'critical'
  | 'unknown'

const SUCCESS_RATE_EXCELLENT_MIN = 100
const SUCCESS_RATE_GOOD_MIN = 90
const SUCCESS_RATE_WARNING_MIN = 70

/**
 * Single source of truth for grading a success rate (0-100).
 * - excellent: 100% (full green)
 * - good: >= 90% (slightly lighter green)
 * - warning: >= 70%
 * - critical: below 70%
 * - unknown: non-finite values
 */
export function getSuccessRateLevel(rate: number): SuccessRateLevel {
  if (!Number.isFinite(rate)) return 'unknown'
  if (rate >= SUCCESS_RATE_EXCELLENT_MIN) return 'excellent'
  if (rate >= SUCCESS_RATE_GOOD_MIN) return 'good'
  if (rate >= SUCCESS_RATE_WARNING_MIN) return 'warning'
  return 'critical'
}

const SUCCESS_RATE_TEXT_CLASS: Record<SuccessRateLevel, string> = {
  excellent: 'text-success',
  good: 'text-success',
  warning: 'text-warning-text',
  critical: 'text-destructive',
  unknown: 'text-muted-foreground',
}

const SUCCESS_RATE_DOT_CLASS: Record<SuccessRateLevel, string> = {
  excellent: 'bg-success',
  good: 'bg-success',
  warning: 'bg-warning',
  critical: 'bg-destructive',
  unknown: 'bg-muted-foreground',
}

export function getSuccessRateTextClass(rate: number): string {
  return SUCCESS_RATE_TEXT_CLASS[getSuccessRateLevel(rate)]
}

export function getSuccessRateDotClass(rate: number): string {
  return SUCCESS_RATE_DOT_CLASS[getSuccessRateLevel(rate)]
}
