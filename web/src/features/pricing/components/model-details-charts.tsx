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
} from '@/features/performance-metrics/lib/format'
import { toIntlLocale } from '@/i18n/languages'
import { formatDurationMs, formatNumber } from '@/lib/format'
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

function stripUptimePointSuffix(value: string): string {
  return value.replace(/__(start|end)$/, '')
}

// ---------------------------------------------------------------------------
// Latency trend chart (24h, multi-group point-line chart)
// ---------------------------------------------------------------------------

export function LatencyTrendChart(props: {
  series: LatencyTimePoint[]
  className?: string
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { resolvedTheme, themeName, themeReady, colors } = useChartTheme()

  const spec = useMemo(() => {
    if (props.series.length === 0) return null
    const clock = new Intl.DateTimeFormat(locale, { timeStyle: 'short' })
    const data = props.series.map((point) => ({
      time: point.timestamp,
      group: point.group,
      ttft: point.ttft_ms,
    }))
    return {
      type: 'line' as const,
      data: [{ id: 'latency', values: data }],
      xField: 'time',
      yField: 'ttft',
      seriesField: 'group',
      smooth: true,
      point: {
        visible: true,
        style: { size: 5, stroke: colors.surface, lineWidth: 1.5 },
      },
      line: {
        style: { lineWidth: 2 },
      },
      legends: { visible: false },
      tooltip: {
        mark: {
          title: {
            value: (d: { time: string }) => clock.format(new Date(d.time)),
          },
          content: [
            {
              key: t('Average TTFT'),
              value: (d: { ttft: number }) => formatDurationMs(d.ttft, locale),
            },
          ],
        },
      },
      axes: [
        {
          orient: 'bottom',
          label: {
            formatMethod: (time: string) => clock.format(new Date(time)),
            style: { fontSize: 10 },
          },
          tick: { visible: false },
        },
        {
          orient: 'left',
          label: {
            formatMethod: (val: number | string) =>
              t('{{value}} ms', { value: formatNumber(Number(val), locale) }),
            style: { fontSize: 10 },
          },
          grid: {
            visible: true,
            style: { lineDash: [3, 3] },
          },
        },
      ],
    }
  }, [colors, locale, props.series, t])

  if (props.series.length === 0) {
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

export function UptimeTrendChart(props: {
  series: UptimeSample[]
  className?: string
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { resolvedTheme, themeName, themeReady, colors } = useChartTheme()

  const spec = useMemo(() => {
    if (props.series.length === 0) return null

    const clock = new Intl.DateTimeFormat(locale, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
    const formatPointTime = (date: string) =>
      clock.format(new Date(stripUptimePointSuffix(date)))
    const rawData = props.series.map((point) => ({
      date: point.date,
      uptime: toUptimeChartValue(point.uptime_pct),
    }))
    const data =
      rawData.length === 1
        ? [
            { ...rawData[0], date: `${rawData[0].date}__start` },
            { ...rawData[0], date: `${rawData[0].date}__end` },
          ]
        : rawData
    const axisMin = getUptimeAxisMin(rawData.map((point) => point.uptime))

    return {
      type: 'line' as const,
      data: [{ id: 'uptime', values: data }],
      xField: 'date',
      yField: 'uptime',
      smooth: true,
      line: {
        style: { stroke: colors.success, lineWidth: 2 },
      },
      point: {
        visible: true,
        style: {
          size: 5,
          stroke: colors.surface,
          lineWidth: 1.5,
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
        mark: {
          title: {
            value: (d: { date: string }) => formatPointTime(d.date),
          },
          content: [
            {
              key: t('Success rate'),
              value: (d: { uptime: number }) =>
                formatUptimePct(d.uptime, locale),
            },
          ],
        },
      },
      axes: [
        {
          orient: 'bottom',
          label: {
            formatMethod: (val: number | string) =>
              formatPointTime(String(val)),
            style: { fontSize: 10 },
            autoLimit: true,
          },
          tick: { visible: false },
        },
        {
          orient: 'left',
          min: axisMin,
          max: UPTIME_AXIS_MAX,
          label: {
            formatMethod: (val: number | string) => `${val}%`,
            style: { fontSize: 10 },
          },
          grid: {
            visible: true,
            style: { lineDash: [3, 3] },
          },
        },
      ],
    }
  }, [colors, locale, props.series, t])

  if (props.series.length === 0) {
    return (
      <div
        className={cn(
          'text-muted-foreground flex h-48 items-center justify-center rounded-lg border text-xs',
          props.className
        )}
      >
        {t('No uptime data available')}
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
