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
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import dayjs from '@/lib/dayjs'
import {
  addTimeToDate,
  formatChartTime,
  getPeriodRange,
  getPeriodStart,
} from '@/lib/time'

// 2026-12-08 18:40:20 local time
const NOW = dayjs('2026-12-08T18:40:20').unix()
const local = (unix: number) => dayjs.unix(unix).format('YYYY-MM-DD HH:mm:ss')

describe('expiration presets', () => {
  it.each([
    ['2027-01-31', '2027-02-28'],
    ['2028-01-31', '2028-02-29'],
    ['2027-04-15', '2027-05-15'],
    ['2027-12-31', '2028-01-31'],
  ])('adds one calendar month to %s without overflowing', (from, to) => {
    const base = new Date(`${from}T12:34:56`)
    const result = addTimeToDate(1, 0, 0, base)
    expect(result).toEqual(new Date(`${to}T12:34:56`))
    expect(base).toEqual(new Date(`${from}T12:34:56`))
  })
  it('keeps no expiry distinct from a short expiry', () => {
    const base = new Date(2027, 0, 31, 23)
    expect(addTimeToDate(0, 0, 0, base)).toBeUndefined()
    expect(addTimeToDate(0, 0, 1, base)).toEqual(new Date(2027, 1, 1))
  })
})

describe('getPeriodStart', () => {
  it('counts 24 hours as 24 whole hours, the current one still open', () => {
    expect(local(getPeriodStart(1, NOW))).toBe('2026-12-07 19:00:00')
  })

  it.each([
    [7, '2026-12-02'],
    [14, '2026-11-25'],
    [30, '2026-11-09'],
  ])(
    'counts %i days as whole days from midnight, today included',
    (days, firstDay) => {
      expect(local(getPeriodStart(days, NOW))).toBe(`${firstDay} 00:00:00`)
    }
  )

  // Measured from now, "7 days" reached into an eighth day: the chart drew a
  // short first bar and its total was not the overview's.
  it.each([
    [7, 7],
    [30, 30],
  ])('gives a %i-day chart %i daily bars', (days, bars) => {
    const labels = new Set<string>()
    for (let t = getPeriodStart(days, NOW); t <= NOW; t += 3600) {
      labels.add(formatChartTime(t, 'day'))
    }
    expect(labels.size).toBe(bars)
  })
})

describe('getPeriodRange', () => {
  it('ends at the given moment', () => {
    const now = new Date(NOW * 1000)
    const { start, end } = getPeriodRange(7, now)

    expect(end.getTime()).toBe(now.getTime())
    expect(local(start.getTime() / 1000)).toBe('2026-12-02 00:00:00')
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
    expect(getPeriodStart(1, utc('2026-12-08T13:40:20'))).toBe(
      utc('2026-12-07T14:00:00')
    )
  })

  it('starts the days at local midnight', () => {
    expect(getPeriodStart(7, utc('2026-12-08T13:40:20'))).toBe(
      utc('2026-12-01T18:30:00')
    )
  })
})
