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
import dayjs from 'dayjs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
  availableOverviewPeriods,
  nextWindowTick,
  overviewWindow,
  rankModelSpend,
  relativeChange,
  runwayDays,
  sumUsage,
} from '../overview'

// 2026-12-08 18:40:20 local time
const NOW = dayjs('2026-12-08T18:40:20').unix()

describe('overviewWindow', () => {
  it('covers 24 whole hours, the current one still open, and the same length before', () => {
    const window = overviewWindow('24h', NOW)

    expect(dayjs.unix(window.start).format('YYYY-MM-DD HH:mm:ss')).toBe(
      '2026-12-07 19:00:00'
    )
    expect(window.end).toBe(NOW)
    expect(window.granularity).toBe('hour')
    expect(window.previous.end).toBe(window.start - 1)
    expect(window.start - window.previous.start).toBe(NOW - window.start)
    expect(window.days).toBeCloseTo((23 * 3600 + 40 * 60 + 20) / 86400)
  })

  it.each([
    ['7d', '2026-12-02'],
    ['30d', '2026-11-09'],
  ] as const)('starts %s at the beginning of a day', (period, firstDay) => {
    const window = overviewWindow(period, NOW)

    expect(dayjs.unix(window.start).format('YYYY-MM-DD HH:mm:ss')).toBe(
      `${firstDay} 00:00:00`
    )
    expect(window.granularity).toBe('day')
    expect(window.start - window.previous.start).toBe(NOW - window.start)
  })
})

describe('availableOverviewPeriods', () => {
  it.each([
    [undefined, ['24h', '7d', '30d']],
    [365, ['24h', '7d', '30d']],
    [14, ['24h', '7d']],
    [1, ['24h']],
  ])('with a %s-day log range offers %j', (maxRangeDays, periods) => {
    expect(availableOverviewPeriods(maxRangeDays)).toEqual(periods)
  })
})

describe('usage figures', () => {
  it('sums spend, requests and tokens', () => {
    expect(
      sumUsage([
        { created_at: 1, quota: 100, count: 2, token_used: 30 },
        { created_at: 2, quota: 50, count: 1 },
      ])
    ).toEqual({ quota: 150, count: 3, tokens: 30 })
  })

  it('states a change only when there is something before to compare with', () => {
    expect(relativeChange(150, 100)).toBeCloseTo(0.5)
    expect(relativeChange(50, 100)).toBeCloseTo(-0.5)
    expect(relativeChange(10, 0)).toBeNull()
  })

  it('works out how many days the balance lasts at the daily spend', () => {
    expect(runwayDays(1000, 100, 2)).toBe(20)
    expect(runwayDays(-5, 100, 1)).toBe(0)
    expect(runwayDays(1000, 0, 1)).toBeNull()
    // A balance that could not be read has no runway.
    expect(runwayDays(Number.NaN, 100, 1)).toBeNull()
  })
})

describe('rankModelSpend', () => {
  it('ranks models by spend, keeps ties in name order and sums the rest', () => {
    const ranking = rankModelSpend(
      [
        { created_at: 1, model_name: 'b', quota: 30 },
        { created_at: 1, model_name: 'a', quota: 30 },
        { created_at: 2, model_name: 'c', quota: 60 },
        { created_at: 2, model_name: 'd', quota: 20 },
        { created_at: 3, model_name: 'e', quota: 0 },
      ],
      2
    )

    expect(ranking.total).toBe(140)
    expect(ranking.leaders.map((leader) => leader.model)).toEqual(['c', 'a'])
    expect(ranking.leaders[0].share).toBeCloseTo(60 / 140)
    // A model that spent nothing is not counted among the rest.
    expect(ranking.rest).toEqual({
      models: 2,
      quota: 50,
      share: 50 / 140,
    })
  })

  it('has no rest when the leaders are all there is', () => {
    expect(
      rankModelSpend([{ created_at: 1, model_name: 'a', quota: 5 }], 5).rest
    ).toBeNull()
  })
})

describe('in a time zone half an hour off UTC', () => {
  const utc = (time: string) => Date.parse(`${time}Z`) / 1000
  let zone: string | undefined

  beforeEach(() => {
    zone = process.env.TZ
    process.env.TZ = 'Asia/Kolkata'
  })

  afterEach(() => {
    if (zone === undefined) delete process.env.TZ
    else process.env.TZ = zone
  })

  it('starts the 24 hours on the UTC hour, where the server stamps its rows', () => {
    // 19:10:20 in India.
    const window = overviewWindow('24h', utc('2026-12-08T13:40:20'))

    expect(window.start).toBe(utc('2026-12-07T14:00:00'))
    expect(window.previous.end).toBe(utc('2026-12-07T13:59:59'))
  })

  it('starts the days at local midnight', () => {
    const window = overviewWindow('7d', utc('2026-12-08T13:40:20'))

    expect(window.start).toBe(utc('2026-12-01T18:30:00'))
  })

  it('moves on at the next UTC hour or local hour, whichever comes first', () => {
    expect(nextWindowTick(utc('2026-12-08T13:40:20'))).toBe(
      utc('2026-12-08T14:00:00')
    )
    expect(nextWindowTick(utc('2026-12-08T14:10:00'))).toBe(
      utc('2026-12-08T14:30:00')
    )
  })
})

it('schedules a future refresh during the second 1 AM after clocks move back', () => {
  const zone = process.env.TZ
  process.env.TZ = 'America/New_York'
  try {
    expect(nextWindowTick(Date.parse('2025-11-02T06:15Z') / 1000)).toBe(
      Date.parse('2025-11-02T07:00Z') / 1000
    )
  } finally {
    if (zone === undefined) delete process.env.TZ
    else process.env.TZ = zone
  }
})
