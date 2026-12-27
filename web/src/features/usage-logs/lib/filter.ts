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
/**
 * Utility functions for usage logs filters
 */
import { useMemo } from 'react'

import { LOG_CATEGORY_LABELS } from '../constants'
import type {
  CommonFilters,
  LogCategory,
  LogFilters,
  CommonLogFilters,
  DrawingLogFilters,
  TaskLogFilters,
} from '../types'
import { getDefaultTimeRange } from './utils'

// ============================================================================
// Filter Building Functions
// ============================================================================

export function useLogFilterTimeRange(
  category: LogCategory,
  { startTime, endTime }: CommonFilters
) {
  return useMemo(() => {
    if (!startTime && !endTime) return getDefaultTimeRange(category)
    return { start: startTime, end: endTime }
  }, [startTime, endTime, category])
}

/**
 * A typed filter value without the spaces a pasted id often carries. The
 * server matches ids exactly, so " abc" would find nothing.
 */
function filterText(value: string | undefined): string | undefined {
  const trimmed = value?.trim()
  return trimmed || undefined
}

/**
 * Build search params from filters based on log category
 */
export function buildSearchParams(
  filters: LogFilters,
  logCategory: LogCategory
): Record<string, unknown> {
  const channel = filterText(filters.channel)
  const baseParams: Record<string, unknown> = {
    ...(filters.startTime && { startTime: filters.startTime.getTime() }),
    ...(filters.endTime && { endTime: filters.endTime.getTime() }),
    ...(channel && { channel }),
  }

  switch (logCategory) {
    case 'common': {
      const commonFilters = filters as CommonLogFilters
      const text = {
        model: filterText(commonFilters.model),
        token: filterText(commonFilters.token),
        group: filterText(commonFilters.group),
        username: filterText(commonFilters.username),
        requestId: filterText(commonFilters.requestId),
        upstreamRequestId: filterText(commonFilters.upstreamRequestId),
      }
      return {
        ...baseParams,
        ...Object.fromEntries(
          Object.entries(text).filter(([, value]) => value !== undefined)
        ),
      }
    }
    case 'drawing': {
      const mjId = filterText((filters as DrawingLogFilters).mjId)
      return { ...baseParams, ...(mjId && { filter: mjId }) }
    }
    case 'task': {
      const taskId = filterText((filters as TaskLogFilters).taskId)
      return { ...baseParams, ...(taskId && { filter: taskId }) }
    }
    default:
      return baseParams
  }
}

/**
 * Get log category display name
 */
export function getLogCategoryLabel(category: LogCategory): string {
  return LOG_CATEGORY_LABELS[category]
}
