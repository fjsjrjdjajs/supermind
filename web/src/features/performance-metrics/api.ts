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
import {
  queryOptions,
  type QueryClient,
  type UseQueryResult,
} from '@tanstack/react-query'

import { api } from '@/lib/api'
import {
  getServerErrorStatus,
  requireServerSuccess,
} from '@/lib/server-error-message'

import type { PerformanceMetricsData, PerfSummaryAllData } from './types'

const dashboardKey = 'dashboard-perf-metrics-summary'
const catalogKeys = ['perf-metrics', 'perf-metrics-summary'] as const
type MetricsKey = typeof dashboardKey | (typeof catalogKeys)[number]

// Refresh once at the end of a manual test or batch, even when a provider
// returned a measured failure. Inactive catalog pages refetch on the next visit.
export function invalidateChannelMeasurements(client: QueryClient) {
  for (const key of [dashboardKey, ...catalogKeys, 'pricing']) {
    void client.invalidateQueries({ queryKey: [key] })
  }
}

export type MetricsQuery = UseQueryResult<
  PerformanceMetricsData | PerfSummaryAllData | null
>

// A denied request also clears sibling queries. They have no error object
// of their own, but must still offer a retry instead of showing an empty chart.
export function hasMetricsError(query: Pick<MetricsQuery, 'data' | 'isError'>) {
  return (
    query.isError ||
    query.data === null ||
    Boolean(query.data?.data?.channel_tests_unavailable)
  )
}

export function performanceQueryOptions<T>(
  queryKey: readonly [MetricsKey, ...unknown[]],
  read: (signal: AbortSignal) => Promise<T>
) {
  return queryOptions({
    queryKey,
    queryFn: async ({
      client,
      signal,
      queryKey: activeKey,
    }): Promise<T | null> => {
      try {
        return requireServerSuccess(await read(signal))
      } catch (error) {
        const status = getServerErrorStatus(error)
        if (!signal.aborted && (status === 401 || status === 403)) {
          // A later network failure must not bring a denied sample back.
          // Cards and model details share access, including cached pages.
          const scope =
            queryKey[0] === dashboardKey ? [dashboardKey] : catalogKeys
          const keys = status === 401 ? [dashboardKey, ...catalogKeys] : scope
          for (const key of keys) {
            // A response started before the denial cannot restore the snapshot.
            void client.cancelQueries(
              {
                queryKey: [key],
                predicate: (query) => query.queryKey !== activeKey,
              },
              { silent: true }
            )
            client.setQueriesData({ queryKey: [key] }, null, { updatedAt: 0 })
          }
        }
        throw error
      }
    },
    staleTime: 60_000,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    retry: false,
    meta: { redirectOn500: false, errorToast: false },
  })
}

export async function getDashboardPerfMetricsSummary(
  hours = 24,
  signal?: AbortSignal
): Promise<PerfSummaryAllData> {
  const res = await api.get<PerfSummaryAllData>(
    '/api/data/perf-metrics/summary',
    {
      params: { hours },
      signal,
      disableDuplicate: true,
    }
  )
  return res.data
}

export async function getPerfMetricsSummary(
  hours = 24,
  recentModels?: string[],
  signal?: AbortSignal,
  group?: string
): Promise<PerfSummaryAllData> {
  const res = await api.get<PerfSummaryAllData>('/api/perf-metrics/summary', {
    params: { hours, recent_model: recentModels, ...(group && { group }) },
    signal,
    disableDuplicate: true,
    paramsSerializer: { indexes: null },
  })
  return res.data
}

export async function getPerfMetrics(
  modelName: string,
  hours = 24,
  signal?: AbortSignal,
  group?: string
): Promise<PerformanceMetricsData> {
  const res = await api.get<PerformanceMetricsData>('/api/perf-metrics', {
    signal,
    disableDuplicate: true,
    params: {
      model: modelName,
      hours,
      ...(group && { group }),
    },
  })
  return res.data
}
