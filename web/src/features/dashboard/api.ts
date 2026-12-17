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
import { api } from '@/lib/api'
import { getPeriodStart } from '@/lib/time'

import { TIME_RANGE_PRESETS } from './constants'
import type {
  FlowQuotaDataItem,
  QuotaDataItem,
  UptimeGroupResult,
} from './types'

// ============================================================================
// Dashboard APIs
// ============================================================================

// ----------------------------------------------------------------------------
// Quota & Usage Data
// ----------------------------------------------------------------------------

type UsageRange = {
  start_timestamp: number
  end_timestamp: number
  default_time?: string
  username?: string
}

type UsageResult<T> = { success: boolean; data?: T[]; message?: string }

// Calendar days can include a repeated hour. Keep both pieces within the
// server's fixed-day limit. Its SQL bounds are inclusive. The overview's
// preceding comparison window has the same duration but no midnight start.
async function readUsage<T>(
  endpoint: string,
  params: UsageRange,
  isAdmin: boolean,
  overviewDays?: number
) {
  const { start_timestamp: start, end_timestamp: end } = params
  const days =
    overviewDays ??
    TIME_RANGE_PRESETS.find(
      (p) =>
        p.days > 1 &&
        end - start > p.days * 86400 &&
        start === getPeriodStart(p.days, end)
    )?.days
  const read = async (range: UsageRange) =>
    (await api.get<UsageResult<T>>(endpoint, { params: range })).data
  if (isAdmin || !days || end - start <= days * 86400) return read(params)

  const boundary = start + days * 86400
  const first = await read({ ...params, end_timestamp: boundary - 1 })
  if (!first.success) return first
  const last = await read({ ...params, start_timestamp: boundary })
  if (!last.success) return last
  return { ...first, data: [...(first.data ?? []), ...(last.data ?? [])] }
}

export function getUserQuotaDates(
  params: UsageRange,
  isAdmin = false,
  overviewDays?: number
) {
  return readUsage<QuotaDataItem>(
    isAdmin ? '/api/data' : '/api/data/self',
    params,
    isAdmin,
    overviewDays
  )
}

// ----------------------------------------------------------------------------
// System Monitoring
// ----------------------------------------------------------------------------

export async function getUserQuotaDataByUsers(params: {
  start_timestamp: number
  end_timestamp: number
}) {
  const res = await api.get<{ success: boolean; data: QuotaDataItem[] }>(
    '/api/data/users',
    { params }
  )
  return res.data
}

export function getFlowQuotaDates(params: UsageRange, isAdmin = false) {
  return readUsage<FlowQuotaDataItem>(
    isAdmin ? '/api/data/flow' : '/api/data/flow/self',
    params,
    isAdmin
  )
}

// Get uptime monitoring status for all services
export async function getUptimeStatus() {
  const res = await api.get<{ success: boolean; data: UptimeGroupResult[] }>(
    '/api/uptime/status'
  )
  return res.data
}
