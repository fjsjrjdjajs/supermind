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
import { formatCompactNumber, formatNumber } from '@/lib/format'
import { PERIOD_LABEL_KEYS } from '@/lib/time'

import type { RankingPeriod } from '../types'

export const RANKING_PERIOD_LABEL_KEYS: Record<RankingPeriod, string> = {
  today: PERIOD_LABEL_KEYS[1],
  week: PERIOD_LABEL_KEYS[7],
  month: PERIOD_LABEL_KEYS[30],
  year: PERIOD_LABEL_KEYS[365],
}

// ----------------------------------------------------------------------------
// Rankings formatting helpers
// ----------------------------------------------------------------------------

/** Preserve the extra digit on million-plus totals while using local compact units. */
export function formatTokens(value: number, locale?: string): string {
  if (!Number.isFinite(value) || value <= 0) return '0'
  if (value < 1000) return formatNumber(value, locale)
  if (value < 10000) return formatCompactNumber(value, locale)
  let digits = 0
  if (value >= 1e6) {
    digits =
      value >= 1e12 || value < 1e7 || (value >= 1e9 && value < 1e10) ? 2 : 1
  }
  return new Intl.NumberFormat(locale, {
    notation: 'compact',
    maximumFractionDigits: digits,
    minimumFractionDigits: digits,
  }).format(value)
}

export function rankingDateFormatter(period: RankingPeriod, locale?: string) {
  return new Intl.DateTimeFormat(locale, {
    timeZone: 'UTC',
    ...(period === 'today'
      ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
      : { month: 'short', day: 'numeric' }),
  })
}

/** Format a release date like `Oct 12, 2025`. */
export function formatReleaseDate(iso: string): string {
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return iso
  return new Date(ts).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}
