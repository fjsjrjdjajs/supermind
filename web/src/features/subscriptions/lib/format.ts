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

import dayjs from '@/lib/dayjs'
import { formatUnitCount, type CountUnit } from '@/lib/format'

import type { SubscriptionPlan } from '../types'

const PLAN_DURATION_UNITS: Record<string, CountUnit> = {
  year: 'year',
  month: 'month',
  day: 'day',
  hour: 'hour',
}

const PERIOD_UNITS = [
  ['day', 86400],
  ['hour', 3600],
  ['minute', 60],
  ['second', 1],
] as const

function formatSeconds(seconds: number, locale?: string): string {
  const parts: string[] = []
  for (const [unit, size] of PERIOD_UNITS) {
    const count = Math.floor(seconds / size)
    if (count > 0) parts.push(formatUnitCount(count, unit, locale))
    seconds %= size
  }
  return parts.length ? parts.join(' ') : formatUnitCount(0, 'second', locale)
}

export function formatDuration(
  plan: Partial<SubscriptionPlan>,
  locale?: string
): string {
  const unit = plan?.duration_unit || 'month'
  if (unit === 'custom') return formatSeconds(plan?.custom_seconds || 0, locale)
  const value = plan?.duration_value || 1
  const countUnit = PLAN_DURATION_UNITS[unit]
  return countUnit
    ? formatUnitCount(value, countUnit, locale)
    : `${value} ${unit}`
}

export function formatResetPeriod(
  plan: Partial<SubscriptionPlan>,
  t: TFunction,
  locale?: string,
  display: 'long' | 'clock' = 'long'
): string {
  const period = plan?.quota_reset_period || 'never'
  if (period === 'daily') return t('Daily')
  if (period === 'weekly') return t('Weekly')
  if (period === 'monthly') return t('Monthly')
  if (period === 'custom') {
    const seconds = Number(plan?.quota_reset_custom_seconds || 0)
    if (display === 'clock' && seconds >= 60 && seconds % 86400 !== 0) {
      const days = Math.floor(seconds / 86400)
      const hours = Math.floor((seconds % 86400) / 3600)
      const minutes = Math.floor((seconds % 3600) / 60)
      const digits = new Intl.NumberFormat(locale, { minimumIntegerDigits: 2 })
      const clock = [hours, minutes, seconds % 60]
        .map((value) => digits.format(value))
        .join(':')
      return days ? `${formatUnitCount(days, 'day', locale)} ${clock}` : clock
    }
    return formatSeconds(seconds, locale)
  }
  return t('No Reset')
}

export function formatTimestamp(ts: number): string {
  if (!ts) return '-'
  return dayjs(ts * 1000).format('YYYY-MM-DD HH:mm:ss')
}
