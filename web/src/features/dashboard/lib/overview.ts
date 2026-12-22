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
import { getPeriodStart } from '@/lib/time'

import type { QuotaDataItem } from '../types'
import { missingModelLabel } from './text'

/** The periods the overview switches between, shortest first. */
export const OVERVIEW_PERIODS = ['24h', '7d', '30d'] as const
export type OverviewPeriod = (typeof OVERVIEW_PERIODS)[number]
export const DEFAULT_OVERVIEW_PERIOD: OverviewPeriod = '24h'

export const PERIOD_SHAPE: Record<
  OverviewPeriod,
  { days: number; granularity: 'hour' | 'day' }
> = {
  '24h': { days: 1, granularity: 'hour' },
  '7d': { days: 7, granularity: 'day' },
  '30d': { days: 30, granularity: 'day' },
}

/**
 * The periods a user can read: the server refuses a range longer than its
 * log setting allows, so longer periods drop out.
 */
export function availableOverviewPeriods(
  maxRangeDays: number | undefined
): OverviewPeriod[] {
  if (!maxRangeDays || maxRangeDays <= 0) return [...OVERVIEW_PERIODS]
  return OVERVIEW_PERIODS.filter(
    (period) => period === '24h' || PERIOD_SHAPE[period].days <= maxRangeDays
  )
}

export interface OverviewWindow {
  /** Start of the oldest bucket the chart shows, in Unix seconds. */
  start: number
  /** Now: the newest bucket is still counting. */
  end: number
  /** The same length of time right before `start`, for the change figures. */
  previous: { start: number; end: number }
  granularity: 'hour' | 'day'
  /** How many days the window has run, for the daily spend. */
  days: number
}

const HOUR_SECONDS = 3600

/**
 * The window a period covers at `now` (Unix seconds): 24 whole hours or
 * 7 and 30 whole days, the last one still open, so every bar of the chart is
 * a full hour or day (`getPeriodStart`, shared with the analytics). The
 * previous window has the same length, so a change compares like with like
 * while the current hour or day is still counting.
 */
export function overviewWindow(
  period: OverviewPeriod,
  now: number
): OverviewWindow {
  const { days, granularity } = PERIOD_SHAPE[period]
  const start = getPeriodStart(days, now)
  const elapsed = now - start
  return {
    start,
    end: now,
    previous: { start: start - elapsed, end: start - 1 },
    granularity,
    days: elapsed / 86400,
  }
}

export interface UsageTotals {
  quota: number
  count: number
  tokens: number
}

export function sumUsage(rows: readonly QuotaDataItem[]): UsageTotals {
  const totals = { quota: 0, count: 0, tokens: 0 }
  for (const row of rows) {
    totals.quota += Number(row.quota) || 0
    totals.count += Number(row.count) || 0
    totals.tokens += Number(row.token_used) || 0
  }
  return totals
}

/**
 * The relative change from `previous` to `current` (0.12 for 12 % more), or
 * null when there was nothing before to compare with.
 */
export function relativeChange(
  current: number,
  previous: number
): number | null {
  if (!(previous > 0)) return null
  return (current - previous) / previous
}

/**
 * When the window has to move on (Unix seconds): at the next UTC hour, when
 * the server opens a new usage row, or at the next local hour if that comes
 * first, since a day starts at local midnight.
 */
export function nextWindowTick(now: number): number {
  // Reconstructing a local hour during a fall-back can select the earlier
  // occurrence. Work forward from the actual instant instead.
  const local = new Date(now * 1000)
  const elapsed = local.getMinutes() * 60 + local.getSeconds()
  return Math.min(
    Math.floor(now / HOUR_SECONDS) * HOUR_SECONDS + HOUR_SECONDS,
    Math.floor(now) + HOUR_SECONDS - elapsed
  )
}

/**
 * Days the balance lasts at the period's daily spend, or null when nothing
 * was spent in the period or the balance is not known.
 */
export function runwayDays(
  balance: number,
  spend: number,
  days: number
): number | null {
  if (!Number.isFinite(balance) || !(spend > 0) || !(days > 0)) return null
  return Math.max(0, balance) / (spend / days)
}

export interface ModelSpend {
  model: string
  quota: number
  /** Part of the period's spend, 0 to 1. */
  share: number
}

/**
 * The models that spent the most, largest first, and the other models summed
 * up as `rest` (null when the leaders are all there is). Ties keep name order
 * so the list does not reshuffle between refreshes.
 */
export function rankModelSpend(
  rows: readonly QuotaDataItem[],
  limit = rows.length,
  unknownLabel = 'Unknown model'
): {
  leaders: ModelSpend[]
  rest: { models: number; quota: number; share: number } | null
  total: number
} {
  const unnamed = missingModelLabel(rows, unknownLabel)
  const byModel = new Map<string, number>()
  let total = 0
  for (const row of rows) {
    const quota = Number(row.quota) || 0
    const model = row.model_name || unnamed
    byModel.set(model, (byModel.get(model) ?? 0) + quota)
    total += quota
  }
  const share = (quota: number) => (total > 0 ? quota / total : 0)
  const ranked = [...byModel]
    .filter(([, quota]) => quota > 0)
    .sort(([nameA, a], [nameB, b]) => b - a || nameA.localeCompare(nameB))
  const leaders = ranked
    .slice(0, limit)
    .map(([model, quota]) => ({ model, quota, share: share(quota) }))
  const restQuota = ranked
    .slice(limit)
    .reduce((sum, [, quota]) => sum + quota, 0)
  const restModels = ranked.length - leaders.length
  return {
    leaders,
    rest:
      restModels > 0
        ? { models: restModels, quota: restQuota, share: share(restQuota) }
        : null,
    total,
  }
}
