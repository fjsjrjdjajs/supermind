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
import { render } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'

import {
  LatencyTrendChart,
  UptimeTrendChart,
} from '../components/model-details-charts'

type ChartSpec = {
  xField: string
  yField: string
  data: { values: Record<string, number | string>[] }[]
  tooltip: {
    mark: { title: { value: (point: { time: number }) => string } }
  }
  axes: {
    orient: string
    type: string
    min: number
    max: number
    tick?: { tickMode: () => number[] }
  }[]
  invalidType?: string
}

const chart = vi.hoisted(() => vi.fn((_props: { spec: ChartSpec }) => null))
vi.mock('@/lib/vchart', () => ({ VChart: chart }))
vi.mock('@/lib/use-chart-theme', () => ({
  useChartTheme: () => ({ themeReady: true, colors: {} }),
}))

const hour = 3600_000
const start = Date.UTC(2026, 8, 14)
const windowBounds = {
  windowStart: start / 1000,
  windowEnd: (start + 23.5 * hour) / 1000,
}

beforeEach(() => {
  chart.mockClear()
})

function renderTrend(
  metric: string,
  offsets: number[],
  bounds?: Partial<typeof windowBounds> & { bucketSeconds?: number }
) {
  const dates = offsets.map((offset) =>
    new Date(start + offset * hour).toISOString()
  )
  if (metric === 'success') {
    render(
      <UptimeTrendChart
        series={dates.map((date) => ({ date, uptime_pct: 0 }))}
        {...bounds}
      />
    )
  } else {
    render(
      <LatencyTrendChart
        series={dates.map((timestamp) => ({
          timestamp,
          group: 'default',
          ttft_ms: 150,
        }))}
        {...bounds}
      />
    )
  }
  const spec = chart.mock.lastCall?.[0].spec
  if (!spec) throw new Error('Expected the chart to render')
  return spec
}

it.each(['ttft', 'success'])(
  '%s distinguishes both occurrences of a repeated local hour in tooltips',
  (metric) => {
    const previousTimezone = process.env.TZ
    process.env.TZ = 'America/New_York'
    try {
      const first = Date.UTC(2026, 10, 1, 5)
      const offset = (first - start) / hour
      const spec = renderTrend(metric, [offset, offset + 1])
      const title = spec.tooltip.mark.title.value
      expect(title({ time: first })).toContain('GMT-4')
      expect(title({ time: first + hour })).toContain('GMT-5')
    } finally {
      if (previousTimezone === undefined) delete process.env.TZ
      else process.env.TZ = previousTimezone
    }
  }
)

it.each(['ttft', 'success'])(
  '%s keeps a single observation inside the 24-hour axis',
  (metric) => {
    const spec = renderTrend(metric, [0], windowBounds)
    expect(spec.data[0].values).toHaveLength(1)
    expect(spec.data[0].values[0][spec.xField]).toBe(start)
    expect(spec.data[0].values[0][spec.yField]).toBe(
      metric === 'success' ? 0 : 150
    )
    const axis = spec.axes.find((axis) => axis.orient === 'bottom')
    expect(axis?.type).toBe('linear')
    expect(axis?.min).toBeLessThan(start)
    expect(axis?.max).toBeGreaterThanOrEqual(windowBounds.windowEnd * 1000)
  }
)

it.each(['ttft', 'success'])(
  '%s includes both partial hours of a day even with only one measured test',
  (metric) => {
    const end = start + 24.75 * hour
    const spec = renderTrend(metric, [12], {
      windowStart: start / 1000,
      windowEnd: end / 1000,
    })
    const axis = spec.axes.find((item) => item.orient === 'bottom')
    expect(axis?.min).toBeLessThan(start)
    expect(axis?.max).toBeGreaterThan(end)
    expect(spec.data[0].values).toHaveLength(1)
  }
)

it.each(['ttft', 'success'])(
  '%s leaves unmeasured hours blank between samples',
  (metric) => {
    const spec = renderTrend(metric, [0, 1, 18])
    const values = spec.data[0].values
    expect(
      values
        .filter((row) => row[spec.yField] != null)
        .map((row) => row[spec.xField])
    ).toEqual([start, start + hour, start + 18 * hour])
    expect(
      values.some(
        (row) =>
          row[spec.xField] === start + 2 * hour && row[spec.yField] == null
      )
    ).toBe(true)
    expect(spec.invalidType).toBe('break')
    const axis = spec.axes.find((axis) => axis.orient === 'bottom')
    expect(axis?.min).toBeLessThanOrEqual(start)
    expect(axis?.max).toBeGreaterThanOrEqual(start + 18 * hour)
  }
)

it.each(['ttft', 'success'])(
  '%s keeps a lone five-minute observation at 13:05',
  (metric) => {
    const offset = 13 + 5 / 60
    const spec = renderTrend(metric, [offset], {
      ...windowBounds,
      bucketSeconds: 300,
    })
    expect(spec.data[0].values).toHaveLength(1)
    expect(spec.data[0].values[0][spec.xField]).toBe(
      start + 13 * hour + 300_000
    )
    const axis = spec.axes.find((item) => item.orient === 'bottom')
    expect(axis?.type).toBe('linear')
    expect(axis?.min).toBeLessThan(start + offset * hour)
    expect(axis?.max).toBeGreaterThan(start + offset * hour)
    expect(axis?.tick?.tickMode().length).toBeLessThanOrEqual(5)
  }
)

it.each([
  { bucketSeconds: 300, minutes: [0, 5, 10, 25], breaks: [15] },
  { bucketSeconds: 60, minutes: [0, 1, 5], breaks: [2] },
  { bucketSeconds: 3600, minutes: [0, 60, 65, 75], breaks: [5, 70] },
])(
  'preserves timestamp distances and gaps with bucketSeconds=$bucketSeconds',
  ({ bucketSeconds, minutes, breaks }) => {
    const spec = renderTrend(
      'success',
      minutes.map((m) => m / 60),
      { ...windowBounds, bucketSeconds }
    )
    const values = spec.data[0].values
    expect(
      values
        .filter((point) => point[spec.yField] != null)
        .map((point) => point[spec.xField])
    ).toEqual(minutes.map((m) => start + m * 60_000))
    expect(
      values
        .filter((point) => point[spec.yField] == null)
        .map((point) => point[spec.xField])
    ).toEqual(breaks.map((m) => start + m * 60_000))
  }
)

it('ignores a malformed time window without allocating an axis entry per interval', () => {
  const spec = renderTrend('success', [0], {
    windowStart: 0,
    windowEnd: 1e17,
    bucketSeconds: 60,
  })
  const axis = spec.axes.find((item) => item.orient === 'bottom')
  expect(axis?.min).toBeGreaterThan(start - hour)
  expect(axis?.max).toBeLessThan(start + hour)
  expect(axis?.tick?.tickMode()).toEqual([start])
  expect(spec.data[0].values).toHaveLength(1)
})
