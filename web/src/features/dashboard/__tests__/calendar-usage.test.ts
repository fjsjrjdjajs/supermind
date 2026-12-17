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
import { QueryClient } from '@tanstack/react-query'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { computeTimeRange, getPeriodRange } from '@/lib/time'

import { getFlowQuotaDates, getUserQuotaDates } from '../api'
import { overviewWindow } from '../lib/overview'
import { overviewUsageQueryOptions } from '../lib/overview-queries'

const zone = process.env.TZ
beforeEach(() => {
  process.env.TZ = 'Europe/Berlin'
})
afterEach(() => {
  if (zone === undefined) delete process.env.TZ
  else process.env.TZ = zone
  vi.restoreAllMocks()
})

function period(days: number, when = '2026-10-25T23:30:00') {
  const { start, end } = getPeriodRange(days, new Date(when))
  return computeTimeRange(days, start, end)
}

function cappedServer(days: number) {
  return vi.spyOn(api, 'get').mockImplementation(async (_, request) => {
    const range = request?.params as ReturnType<typeof period>
    const { start_timestamp: start, end_timestamp: end } = range
    if (end - start > days * 86400) return { data: { success: false } }
    const data = []
    for (let hour = Math.ceil(start / 3600) * 3600; hour <= end; hour += 3600) {
      data.push({ created_at: hour, quota: 1 })
    }
    return { data: { success: true, data } }
  })
}

it.each([7, 14, 30])(
  'keeps every hour of %i fall-back days in both charts',
  async (days) => {
    const range = period(days)
    const get = cappedServer(days)
    for (const read of [getUserQuotaDates, getFlowQuotaDates]) {
      const response = await read(range)
      expect(response.success).toBe(true)
      expect(response.data).toHaveLength(days * 24 + 1)
      const [first, last] = get.mock.calls.map(
        ([, options]) => options?.params as ReturnType<typeof period>
      )
      expect(first.start_timestamp).toBe(range.start_timestamp)
      expect(first.end_timestamp + 1).toBe(last.start_timestamp)
      expect(last.end_timestamp).toBe(range.end_timestamp)
      get.mockClear()
    }
  }
)

it.each(['7d', '30d'] as const)(
  'also reads the full preceding %s comparison window',
  async (value) => {
    const range = overviewWindow(value, period(7).end_timestamp)
    const days = Number.parseInt(value, 10)
    cappedServer(days)
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    for (const window of [range.previous, range]) {
      const rows = await client.fetchQuery(
        overviewUsageQueryOptions(value, window)
      )
      expect(rows.map((row) => row.created_at)).toEqual(
        Array.from(
          {
            length:
              Math.floor(window.end / 3600) -
              Math.ceil(window.start / 3600) +
              1,
          },
          (_, index) => (Math.ceil(window.start / 3600) + index) * 3600
        )
      )
    }
    client.clear()
  }
)

it('preserves arbitrary range limits, smaller caps, spring and admin requests', async () => {
  const get = cappedServer(7)
  const range = period(7)
  const custom = { ...range, start_timestamp: range.start_timestamp - 1 }
  expect((await getUserQuotaDates(custom)).success).toBe(false)
  expect((await getUserQuotaDates(period(14))).success).toBe(false)
  expect(
    (await getUserQuotaDates(period(7, '2026-03-29T23:30:00'))).data
  ).toHaveLength(167)
  await getFlowQuotaDates(range, true)
  expect(get).toHaveBeenCalledTimes(4)
  expect(get).toHaveBeenLastCalledWith('/api/data/flow', { params: range })
})

it('does not present partial totals when the last hour fails', async () => {
  const get = cappedServer(7)
  get.mockResolvedValueOnce({ data: { success: true, data: [{ quota: 1 }] } })
  get.mockResolvedValueOnce({ data: { success: false, message: 'offline' } })
  expect(await getFlowQuotaDates(period(7))).toEqual({
    success: false,
    message: 'offline',
  })
})
