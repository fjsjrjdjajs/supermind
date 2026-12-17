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
import { queryOptions } from '@tanstack/react-query'

import { getChannels } from '@/features/channels/api'
import { getApiKeys } from '@/features/keys/api'
import { getMissingModels } from '@/features/models/api'
import { getDashboardPerfMetricsSummary } from '@/features/performance-metrics/api'
import { getUserLogs } from '@/features/usage-logs/api'
import { LOG_TYPE_ENUM } from '@/features/usage-logs/constants'
import type { UsageLog } from '@/features/usage-logs/data/schema'
import { requireServerSuccess } from '@/lib/server-error-message'

import { getUptimeStatus, getUserQuotaDates } from '../api'
import { PERIOD_SHAPE, type OverviewPeriod } from './overview'

// The overview starts every read at once (see `OverviewDashboard`); panels
// that show the same data read the same cache entries. A failed read shows a
// toast and leaves its block in its fallback state rather than opening the
// 500 page.

/**
 * The signed-in user's hourly usage rows between two Unix seconds, for a
 * window of `period` (or the one before it).
 */
export function overviewUsageQueryOptions(
  period: OverviewPeriod,
  range: { start: number; end: number }
) {
  return queryOptions({
    queryKey: [
      'dashboard',
      'overview',
      'usage',
      period,
      range.start,
      range.end,
    ],
    queryFn: async () =>
      requireServerSuccess(
        await getUserQuotaDates(
          {
            start_timestamp: range.start,
            end_timestamp: range.end,
          },
          false,
          PERIOD_SHAPE[period].days
        )
      ).data ?? [],
    staleTime: 60 * 1000,
    // The previous rows stay until the next window's arrive, so neither the
    // clock moving the window on nor switching the period flashes the
    // loading state.
    placeholderData: (previous) => previous,
    meta: { redirectOn500: false },
  })
}

/**
 * Whether a read has yet to give its first answer. A read that failed once
 * stops holding the blocks that wait for it; they show their fallback while it
 * retries.
 */
export function firstAnswerPending(query: {
  isLoading: boolean
  failureCount: number
}): boolean {
  return query.isLoading && query.failureCount === 0
}

export const RECENT_REQUEST_COUNT = 5

export const recentRequestsQueryOptions = queryOptions({
  queryKey: ['dashboard', 'overview', 'recent-requests'],
  queryFn: async () =>
    (requireServerSuccess(
      await getUserLogs({
        p: 1,
        page_size: RECENT_REQUEST_COUNT,
        type: LOG_TYPE_ENUM.CONSUME,
      })
    ).data?.items ?? []) as UsageLog[],
  meta: { redirectOn500: false },
})

export const channelCountQueryOptions = queryOptions({
  queryKey: ['dashboard', 'overview', 'channel-count'],
  queryFn: async () =>
    requireServerSuccess(await getChannels({ p: 1, page_size: 1 })).data
      ?.total ?? 0,
  meta: { redirectOn500: false },
})

export const apiKeyCountQueryOptions = queryOptions({
  queryKey: ['dashboard', 'overview', 'api-key-count'],
  queryFn: async () =>
    requireServerSuccess(await getApiKeys({ p: 1, size: 1 })).data?.total ?? 0,
  meta: { redirectOn500: false },
})

/** Models the catalog lists with no metadata, exact or by a name rule. */
export const modelsWithoutMetadataCountQueryOptions = queryOptions({
  queryKey: ['dashboard', 'overview', 'models-without-metadata'],
  queryFn: async () =>
    requireServerSuccess(await getMissingModels({ matchRules: true })).data
      ?.length ?? 0,
  meta: { redirectOn500: false },
})

export const uptimeQueryOptions = queryOptions({
  queryKey: ['dashboard', 'uptime'],
  queryFn: async () => requireServerSuccess(await getUptimeStatus()).data,
  staleTime: 60_000,
  retry: false,
  meta: { redirectOn500: false },
})

export const PERFORMANCE_WINDOW_HOURS = 24

export const performanceSummaryQueryOptions = queryOptions({
  queryKey: ['dashboard-perf-metrics-summary', PERFORMANCE_WINDOW_HOURS],
  queryFn: async () =>
    requireServerSuccess(
      await getDashboardPerfMetricsSummary(PERFORMANCE_WINDOW_HOURS)
    ),
  staleTime: 60 * 1000,
  retry: false,
  meta: { redirectOn500: false },
})
