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
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import {
  formatThroughput,
  formatUptimePct,
  getSuccessRateLevel,
  measurementClock,
} from '@/features/performance-metrics/lib/format'
import { toIntlLocale } from '@/i18n/languages'
import { formatDurationMs, formatPercent, formatTimeUnit } from '@/lib/format'
import { useThemeRadiusPx } from '@/lib/theme-radius'
import { useChartTheme } from '@/lib/use-chart-theme'
import { cn } from '@/lib/utils'
import { VChart } from '@/lib/vchart'

import type { LatencyTimePoint, UptimeSample } from '../lib/mock-stats'

const UPTIME_AXIS_MAX = 100
const UPTIME_FOCUSED_AXIS_MIN = 95
const UPTIME_MINOR_OUTAGE_AXIS_MIN = 90

function toUptimeChartValue(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(UPTIME_AXIS_MAX, Math.max(0, value))
}

function getUptimeAxisMin(values: number[]): number {
  const finiteValues = values.filter((value) => Number.isFinite(value))
  if (finiteValues.length === 0) return UPTIME_FOCUSED_AXIS_MIN

  const minValue = Math.max(0, Math.min(...finiteValues))
  if (minValue >= UPTIME_FOCUSED_AXIS_MIN) return UPTIME_FOCUSED_AXIS_MIN
  if (minValue >= UPTIME_MINOR_OUTAGE_AXIS_MIN) {
    return UPTIME_MINOR_OUTAGE_AXIS_MIN
  }

  return Math.max(0, Math.floor((minValue - 5) / 10) * 10)
}

type MeasurementWindow = {
  windowStart?: number
  windowEnd?: number
  bucketSeconds?: number
}

type TrendPoint = { time: number; group?: string }

// Standalone measurements have no line to anchor the eye.
function measurementMarkerSize(count: number) {
  if (count === 1) return 11
  return count > 48 ? 3 : 6
}

const HOUR_MS = 60 * 60 * 1000

function measurementTrend(
  points: TrendPoint[],
  windowStart: number | undefined,
  windowEnd: number | undefined,
  bucketSeconds: number | undefined,
  locale: string | undefined
) {
  const ordered = points
    .filter((point) => Number.isFinite(point.time))
    .sort((a, b) => a.time - b.time)
  if (ordered.length === 0) return null

  // Changing the bucket size leaves older observations on their original
  // grid. Use the finest grid evidenced by the timestamps or configuration
  // when deciding whether two observations can share a line.
  const step =
    [3600, 300, 60].find(
      (seconds) =>
        seconds <= (bucketSeconds ?? 3600) &&
        ordered.every((point) => point.time % (seconds * 1000) === 0)
    ) ?? 60
  const interval = step * 1000
  const values: TrendPoint[] = []
  const previous = new Map<string | undefined, number>()
  for (const point of ordered) {
    const last = previous.get(point.group)
    if (last !== undefined && point.time - last > interval) {
      // Only one mark without a y value is needed to break a gap of any length.
      values.push({ time: last + interval, group: point.group })
    }
    values.push(point)
    previous.set(point.group, point.time)
  }

  let start = ordered[0].time
  let end = ordered.at(-1)?.time ?? start
  if (
    windowStart !== undefined &&
    windowEnd !== undefined &&
    windowStart * 1000 <= start &&
    windowEnd * 1000 >= end &&
    // A rolling day of tests starts in a partially measured UTC hour.
    (windowEnd - windowStart) * 1000 < 25 * HOUR_MS
  ) {
    start = windowStart * 1000
    end = windowEnd * 1000
  }
  // Give edge markers room and keep the tick count bounded on small screens.
  const padding = Math.max((end - start) * 0.02, interval / 2)
  const tickUnit = end - start >= 4 * HOUR_MS ? HOUR_MS : interval
  const tickStep =
    Math.max(1, Math.ceil((end - start) / (4 * tickUnit))) * tickUnit
  const ticks = Array.from(
    { length: Math.floor((end - start) / tickStep) + 1 },
    (_, index) => start + index * tickStep
  )
  const clock = new Intl.DateTimeFormat(locale, { timeStyle: 'short' })
  return {
    values,
    axis: {
      orient: 'bottom',
      type: 'linear',
      zero: false,
      nice: false,
      min: start - padding,
      max: end + padding,
      label: {
        formatMethod: (time: number | string) => clock.format(Number(time)),
        style: { fontSize: 10 },
        autoHide: true,
      },
      tick: { visible: false, tickMode: () => ticks },
    },
  }
}

// ---------------------------------------------------------------------------
// Latency trend chart (24h, multi-group point-line chart)
// ---------------------------------------------------------------------------

export function LatencyTrendChart(
  props: MeasurementWindow & {
    series: LatencyTimePoint[]
    className?: string
  }
) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { resolvedTheme, themeName, themeReady, colors } = useChartTheme()

  const spec = useMemo(() => {
    if (props.series.length === 0) return null
    const clock = measurementClock(locale)
    const points = props.series.map((point) => ({
      time: Date.parse(point.timestamp),
      group: point.group,
      ttft: point.ttft_ms,
    }))
    const trend = measurementTrend(
      points,
      props.windowStart,
      props.windowEnd,
      props.bucketSeconds,
      locale
    )
    if (!trend) return null
    const inSeconds = points.some((point) => point.ttft >= 1000)
    return {
      type: 'line' as const,
      data: [{ id: 'latency', values: trend.values }],
      xField: 'time',
      yField: 'ttft',
      seriesField: 'group',
      invalidType: 'break',
      point: {
        visible: true,
        style: {
          size: measurementMarkerSize(points.length),
          stroke: colors.surface,
          lineWidth: points.length > 48 ? 0 : 1.5,
        },
      },
      line: {
        style: { lineWidth: 2 },
      },
      legends: { visible: false },
      tooltip: {
        activeType: 'mark',
        mark: {
          title: {
            value: (d: { time: number }) => clock.format(d.time),
          },
          content: [
            {
              key: t('First response chunk'),
              value: (d: { ttft: number }) => formatDurationMs(d.ttft, locale),
            },
          ],
        },
      },
      axes: [
        trend.axis,
        {
          orient: 'left',
          label: {
            formatMethod: (val: number | string) => {
              const value = Number(val)
              return inSeconds
                ? formatTimeUnit(
                    value / 1000,
                    'second',
                    value % 1000 === 0 ? 0 : 2,
                    locale
                  )
                : formatTimeUnit(
                    value,
                    'millisecond',
                    Number.isInteger(value) ? 0 : 1,
                    locale
                  )
            },
            style: { fontSize: 10 },
          },
          grid: {
            visible: true,
            style: { lineDash: [3, 3] },
          },
        },
      ],
    }
  }, [
    colors,
    locale,
    props.series,
    props.windowStart,
    props.windowEnd,
    props.bucketSeconds,
    t,
  ])

  if (!spec) {
    return (
      <div
        className={cn(
          'text-muted-foreground flex h-48 items-center justify-center rounded-lg border text-xs',
          props.className
        )}
      >
        {t('No latency data available')}
      </div>
    )
  }

  return (
    <div className={cn('h-64 sm:h-72', props.className)}>
      {themeReady && spec && (
        <VChart
          key={`latency-${resolvedTheme}`}
          spec={{
            ...spec,
            theme: themeName,
            background: 'transparent',
          }}
        />
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Uptime trend chart (24h, point-line chart)
// ---------------------------------------------------------------------------

export function UptimeTrendChart(
  props: MeasurementWindow & {
    series: UptimeSample[]
    successLabel?: string
    className?: string
  }
) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { resolvedTheme, themeName, themeReady, colors } = useChartTheme()

  const spec = useMemo(() => {
    if (props.series.length === 0) return null

    const clock = measurementClock(locale)
    const points = props.series.map((point) => ({
      time: Date.parse(point.date),
      uptime: toUptimeChartValue(point.uptime_pct),
    }))
    const trend = measurementTrend(
      points,
      props.windowStart,
      props.windowEnd,
      props.bucketSeconds,
      locale
    )
    if (!trend) return null
    const axisMin = getUptimeAxisMin(points.map((point) => point.uptime))

    return {
      type: 'line' as const,
      data: [{ id: 'uptime', values: trend.values }],
      xField: 'time',
      yField: 'uptime',
      invalidType: 'break',
      line: {
        style: { stroke: colors.success, lineWidth: 2 },
      },
      point: {
        visible: true,
        style: {
          size: measurementMarkerSize(points.length),
          stroke: colors.surface,
          lineWidth: points.length > 48 ? 0 : 1.5,
          fill: (datum: { uptime: number }) => {
            const level = getSuccessRateLevel(datum.uptime)
            if (level === 'critical') return colors.danger
            if (level === 'warning') return colors.warning
            if (level === 'unknown') return colors.other
            return colors.success
          },
        },
      },
      tooltip: {
        activeType: 'mark',
        mark: {
          title: {
            value: (d: { time: number }) => clock.format(d.time),
          },
          content: [
            {
              key: props.successLabel ?? t('Success rate'),
              value: (d: { uptime: number }) =>
                formatUptimePct(d.uptime, locale),
            },
          ],
        },
      },
      axes: [
        trend.axis,
        {
          orient: 'left',
          min: axisMin,
          max: UPTIME_AXIS_MAX,
          label: {
            formatMethod: (val: number | string) =>
              formatPercent(
                Number(val),
                locale,
                Number.isInteger(Number(val)) ? 0 : 1
              ),
            style: { fontSize: 10 },
          },
          grid: {
            visible: true,
            style: { lineDash: [3, 3] },
          },
        },
      ],
    }
  }, [
    colors,
    locale,
    props.series,
    props.windowStart,
    props.windowEnd,
    props.bucketSeconds,
    props.successLabel,
    t,
  ])

  if (!spec) {
    return (
      <div
        className={cn(
          'text-muted-foreground flex h-48 items-center justify-center rounded-lg border text-xs',
          props.className
        )}
      >
        {t('No performance data available')}
      </div>
    )
  }

  return (
    <div className={cn('h-56 sm:h-64', props.className)}>
      {themeReady && spec && (
        <VChart
          key={`uptime-trend-${resolvedTheme}`}
          spec={{
            ...spec,
            theme: themeName,
            background: 'transparent',
          }}
        />
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Throughput by group (horizontal bar)
// ---------------------------------------------------------------------------

export function ThroughputBarChart(props: {
  rows: { group: string; throughput_tps: number }[]
  className?: string
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { resolvedTheme, themeName, themeReady } = useChartTheme()
  const barRadius = useThemeRadiusPx('--radius-sm')

  const filtered = useMemo(
    () => props.rows.filter((r) => r.throughput_tps > 0),
    [props.rows]
  )

  const spec = useMemo(() => {
    if (filtered.length === 0) return null
    return {
      type: 'bar' as const,
      direction: 'horizontal' as const,
      data: [{ id: 'tput', values: filtered.map((r) => ({ ...r })) }],
      xField: 'throughput_tps',
      yField: 'group',
      bar: {
        style: barRadius == null ? {} : { cornerRadius: barRadius },
      },
      label: {
        visible: true,
        position: 'right',
        style: { fontSize: 11 },
        formatMethod: (text: string) => formatThroughput(Number(text), locale),
      },
      axes: [
        {
          orient: 'left',
          label: { style: { fontSize: 10 } },
          tick: { visible: false },
        },
        {
          orient: 'bottom',
          label: { style: { fontSize: 10 } },
          grid: {
            visible: true,
            style: { lineDash: [3, 3] },
          },
        },
      ],
      tooltip: {
        mark: {
          title: { value: (d: { group: string }) => d.group },
          content: [
            {
              key: t('Throughput'),
              value: (d: { throughput_tps: number }) =>
                formatThroughput(d.throughput_tps, locale),
            },
          ],
        },
      },
    }
  }, [barRadius, filtered, locale, t])

  if (filtered.length === 0) {
    return null
  }

  return (
    <div className={cn('h-48 sm:h-56', props.className)}>
      {themeReady && spec && (
        <VChart
          key={`tput-${resolvedTheme}`}
          spec={{
            ...spec,
            theme: themeName,
            background: 'transparent',
          }}
        />
      )}
    </div>
  )
}
