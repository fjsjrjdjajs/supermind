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
  CaretLeftIcon,
  CaretRightIcon,
  GaugeIcon,
  HeartbeatIcon,
  TimerIcon,
} from '@phosphor-icons/react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  StaticDataTable,
  staticDataTableClassNames as tableStyles,
} from '@/components/data-table'
import { GroupBadge } from '@/components/group-badge'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { hasMetricsError } from '@/features/performance-metrics/api'
import { MeasurementSource } from '@/features/performance-metrics/components/measurement-source'
import { ModelMetricsWarning } from '@/features/performance-metrics/components/model-metrics-warning'
import {
  formatLatency,
  formatThroughputValue,
  formatUptimePct,
  getSuccessRateTextClass,
  measurementClock,
} from '@/features/performance-metrics/lib/format'
import type {
  PerformanceSeriesPoint,
  SuccessRatePoint,
} from '@/features/performance-metrics/types'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import { useModelPerformance } from '../hooks/use-model-performance'
import type { UptimeSample } from '../lib/mock-stats'
import type { PricingModel } from '../types'
import { LatencyTrendChart, UptimeTrendChart } from './model-details-charts'
import { UptimeSparkline } from './model-details-uptime-sparkline'

function StatCard(props: {
  icon: React.ComponentType<{ className?: string }>
  label: string
  value: React.ReactNode
  hint?: string
  valueClassName?: string
}) {
  const Icon = props.icon
  return (
    <div className='bg-background flex flex-col gap-1 rounded-lg border p-3'>
      <span className='text-muted-foreground text-2xs inline-flex items-center gap-1.5 font-medium tracking-wider uppercase'>
        <Icon className='size-3' />
        {props.label}
      </span>
      <span
        className={cn(
          'text-foreground font-mono text-lg font-semibold tabular-nums',
          props.valueClassName
        )}
      >
        {props.value}
      </span>
      {props.hint && (
        <span className='text-subtle-foreground text-2xs'>{props.hint}</span>
      )}
    </div>
  )
}

type PerformanceRow = {
  group: string
  avg_ttft_ms: number
  avg_latency_ms: number
  success_rate: number
  avg_tps: number
}

function toUptimePct(value: number): number {
  if (!Number.isFinite(value)) return 0
  const clamped = Math.min(100, Math.max(0, value))
  return Math.round(clamped * 100) / 100
}

function toLatencySeries(series: PerformanceSeriesPoint[]) {
  return series
    .filter((point) => point.avg_ttft_ms > 0)
    .map((point) => ({
      timestamp: new Date(point.ts * 1000).toISOString(),
      group: 'latency',
      ttft_ms: point.avg_ttft_ms,
    }))
}

function toUptimeSeries(series: SuccessRatePoint[]): UptimeSample[] {
  return series
    .filter((point) => Number.isFinite(point.success_rate))
    .map((point) => ({
      date: new Date(point.ts * 1000).toISOString(),
      uptime_pct: toUptimePct(point.success_rate),
    }))
}

export function ModelDetailsPerformance(props: {
  model: PricingModel
  selectedGroup?: string
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const metricsQuery = useModelPerformance(
    props.model.model_name,
    props.selectedGroup
  )
  const traffic = metricsQuery.data?.data
  const tests = traffic?.channel_tests
  const [preferredSource, setPreferredSource] = useState('traffic')
  const hasTraffic = Boolean(traffic?.groups?.length)
  const hasTests = (tests?.sample_count ?? 0) > 0
  const showTests = hasTests && (!hasTraffic || preferredSource === 'tests')
  const metrics = showTests ? tests : traffic
  const groups = useMemo(() => metrics?.groups ?? [], [metrics])
  const summary = metrics?.summary
  const [selectedHour, setSelectedHour] = useState<number>()
  const series = useMemo(() => metrics?.series ?? [], [metrics])
  // A full day of minute samples can produce more than six points per pixel.
  // Keep the weighted day view and zoom both charts to the same measured hour.
  const hours = useMemo(() => {
    if (!metrics?.hourly_series?.length) return []
    // Keep the offset only when the clock changes within the displayed day.
    // The two occurrences of a repeated local hour must remain distinct.
    const firstOffset = new Date(
      metrics.hourly_series[0].ts * 1000
    ).getTimezoneOffset()
    const offsetChanges = metrics.hourly_series.some(
      ({ ts }) => new Date(ts * 1000).getTimezoneOffset() !== firstOffset
    )
    const clock = measurementClock(locale, offsetChanges)
    return metrics.hourly_series.map(({ ts }) => ({
      value: ts,
      label: clock.format(ts * 1000),
    }))
  }, [locale, metrics?.hourly_series])
  const hourIndex = hours.findIndex((hour) => hour.value === selectedHour)
  const hour = hours[hourIndex]
  const chartSeries = useMemo(() => {
    if (!hour) {
      return metrics?.hourly_series?.length ? metrics.hourly_series : series
    }
    return series.filter(({ ts }) => ts >= hour.value && ts < hour.value + 3600)
  }, [hour, metrics?.hourly_series, series])
  const performances = useMemo<PerformanceRow[]>(
    () =>
      groups.map((group) => ({
        group: group.group,
        avg_ttft_ms: group.avg_ttft_ms,
        avg_latency_ms: group.avg_latency_ms,
        success_rate: group.success_rate,
        avg_tps: group.avg_tps,
      })),
    [groups]
  )
  const latencySeries = useMemo(
    () => toLatencySeries(chartSeries),
    [chartSeries]
  )
  const uptimeSeries = useMemo(() => toUptimeSeries(chartSeries), [chartSeries])
  const uptimeByGroup = useMemo(
    () =>
      new Map(
        groups.map((group) => [
          group.group,
          toUptimeSeries(group.hourly_success_series ?? group.series),
        ])
      ),
    [groups]
  )

  const warning = <ModelMetricsWarning query={metricsQuery} />
  if (hasMetricsError(metricsQuery) && !performances.length) return warning
  if (metricsQuery.isPending) {
    return (
      <Skeleton
        role='status'
        aria-label={t('Loading')}
        className='h-24 w-full'
      />
    )
  }
  if (performances.length === 0) {
    return (
      <div className='text-muted-foreground rounded-lg border p-6 text-center text-sm'>
        {t(
          'No measurements in the last 24 hours. Model requests and channel tests provide measurements. Provider lists show which models are offered.'
        )}
      </div>
    )
  }

  const chartWindow = {
    windowStart: hour?.value ?? metrics?.window_start,
    windowEnd: hour
      ? Math.min(hour.value + 3600, metrics?.window_end ?? Infinity)
      : metrics?.window_end,
    bucketSeconds: !hour && hours.length ? 3600 : metrics?.bucket_seconds,
  }
  const successLabel = showTests ? t('Test success rate') : t('Success rate')
  const dailySuccessLabel = showTests
    ? t('Test success rate (last 24h)')
    : t('Success rate (last 24h)')
  const successRateHint = hour
    ? t('Business rejections are not counted.')
    : t(
        'Success rate excludes business rejections and includes the current partial hour.'
      )
  const avgTps = summary?.avg_tps ?? 0
  const avgLatency = summary?.avg_latency_ms ?? 0
  const successRate = summary?.success_rate ?? Number.NaN
  // The API aggregates requests by interval. It does not measure incidents
  // or the duration of a provider outage.
  const failedIntervals = series.filter(
    (point) => Number.isFinite(point.success_rate) && point.success_rate < 100
  ).length

  return (
    <div className='@container/charts flex flex-col gap-4'>
      {warning}
      {hasTests && (
        <div className='flex flex-wrap items-center gap-2'>
          {hasTraffic ? (
            <MeasurementSource
              value={preferredSource}
              onChange={(source) => {
                setPreferredSource(source)
                setSelectedHour(undefined)
              }}
            />
          ) : (
            <span className='text-ui font-semibold'>{t('Tests')}</span>
          )}
          {showTests && (
            <span className='text-muted-foreground text-xs'>
              {t('Samples: {{number}}', {
                number: formatNumber(tests?.sample_count ?? 0, locale),
              })}
            </span>
          )}
        </div>
      )}
      <div className='grid grid-cols-1 gap-2 sm:grid-cols-3'>
        <StatCard
          icon={GaugeIcon}
          label={t('Throughput short')}
          value={formatThroughputValue(avgTps, locale, showTests)}
          hint={
            showTests
              ? t('Estimated output tokens per second')
              : t('Average output tokens per second')
          }
        />
        <StatCard
          icon={TimerIcon}
          label={t('Average latency')}
          value={formatLatency(avgLatency, locale)}
        />
        <StatCard
          icon={HeartbeatIcon}
          label={successLabel}
          value={formatUptimePct(successRate, locale)}
          hint={
            uptimeSeries.length
              ? t('Intervals with errors in 24h: {{number}}', {
                  number: formatNumber(failedIntervals, locale),
                })
              : undefined
          }
          valueClassName={getSuccessRateTextClass(successRate)}
        />
      </div>

      <section>
        <SectionHeader
          icon={HeartbeatIcon}
          title={t('Per-group performance')}
        />
        <StaticDataTable
          className='rounded-lg'
          tableClassName='text-sm'
          headerRowClassName={tableStyles.compactHeaderRow}
          data={performances}
          getRowKey={(perf) => perf.group}
          columns={[
            {
              id: 'group',
              header: t('Group'),
              className: tableStyles.compactHeaderCell,
              cellClassName: tableStyles.compactCell,
              cell: (perf) => <GroupBadge group={perf.group} size='sm' />,
            },
            {
              id: 'tps',
              hasContent: (perf) =>
                Number.isFinite(perf.avg_tps) && perf.avg_tps > 0,
              mobileHalf: true,
              header: t('Throughput short'),
              className: tableStyles.compactHeaderCellRight,
              cellClassName: tableStyles.compactNumericCell,
              cell: (perf) =>
                formatThroughputValue(perf.avg_tps, locale, showTests),
            },
            {
              id: 'ttft',
              hasContent: (perf) =>
                Number.isFinite(perf.avg_ttft_ms) && perf.avg_ttft_ms > 0,
              mobileHalf: true,
              header: t('First response chunk'),
              className: tableStyles.compactHeaderCellRight,
              cellClassName: tableStyles.compactNumericCell,
              cell: (perf) => formatLatency(perf.avg_ttft_ms, locale),
            },
            {
              id: 'latency',
              hasContent: (perf) =>
                Number.isFinite(perf.avg_latency_ms) && perf.avg_latency_ms > 0,
              mobileHalf: true,
              header: t('Average latency'),
              className: tableStyles.compactHeaderCellRight,
              cellClassName: tableStyles.compactMutedNumericCell,
              cell: (perf) => formatLatency(perf.avg_latency_ms, locale),
            },
            {
              id: 'success',
              mobileHalf: true,
              header: successLabel,
              className: cn(tableStyles.compactHeaderCell, 'min-w-[180px]'),
              cellClassName: tableStyles.compactCell,
              cell: (perf) => (
                <UptimeSparkline
                  periodLabel={dailySuccessLabel}
                  size='sm'
                  series={uptimeByGroup.get(perf.group) ?? []}
                  overallSuccessRate={perf.success_rate}
                />
              ),
            },
          ]}
        />
      </section>

      {hours.length > 0 && (
        <div className='flex flex-wrap items-center justify-between gap-2 @min-[37rem]/charts:justify-start @min-[37rem]/charts:gap-3'>
          <span className='text-muted-foreground text-xs'>
            {t('Time Granularity')}
          </span>
          <ToggleGroup
            variant='outline'
            size='sm'
            aria-label={t('Time Granularity')}
            value={[hour ? 'interval' : 'hour']}
            onValueChange={(values) => {
              if (values[0] === 'hour') setSelectedHour(undefined)
              if (values[0] === 'interval') setSelectedHour(hours.at(-1)?.value)
            }}
            className='[&>button[aria-pressed=true]]:bg-brand-subtle [&>button[aria-pressed=true]]:text-signal [&>button]:h-8'
          >
            <ToggleGroupItem value='hour'>{t('By hour')}</ToggleGroupItem>
            <ToggleGroupItem value='interval'>
              {t('By interval')}
            </ToggleGroupItem>
          </ToggleGroup>
          {hour && (
            <div
              role='group'
              aria-label={t('All intervals')}
              className='flex w-full min-w-0 items-center justify-center gap-1.5 @min-[37rem]/charts:ms-auto @min-[37rem]/charts:w-72 @min-[37rem]/charts:justify-end'
            >
              {hours.length === 1 ? (
                <span className='text-muted-foreground text-xs tabular-nums'>
                  {hour.label}
                </span>
              ) : (
                <>
                  <Button
                    size='icon'
                    variant='outline'
                    aria-label={t('Previous hour with measurements')}
                    disabled={hourIndex === 0}
                    onClick={() => setSelectedHour(hours[hourIndex - 1].value)}
                  >
                    <CaretLeftIcon />
                  </Button>
                  <Select
                    items={hours}
                    value={hour.value}
                    onValueChange={(value) => {
                      if (value !== null) setSelectedHour(value)
                    }}
                  >
                    <SelectTrigger
                      aria-label={t('Hour')}
                      className='min-w-0 flex-1 text-xs tabular-nums'
                    >
                      <SelectValue />
                    </SelectTrigger>
                    {/* Fit up to ten 1.5rem rows inside the popup's two borders. */}
                    <SelectContent className='max-h-[min(15rem,var(--available-height))] supports-[height:round(1rem,1rem)]:max-h-[calc(round(down,min(15rem,var(--available-height)-2px),1.5rem)+2px)]'>
                      <SelectGroup className='py-0'>
                        {hours.map(({ value, label }) => (
                          <SelectItem
                            className='text-xs tabular-nums'
                            key={value}
                            value={value}
                          >
                            {label}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                  <Button
                    size='icon'
                    variant='outline'
                    aria-label={t('Next hour with measurements')}
                    disabled={hourIndex === hours.length - 1}
                    onClick={() => setSelectedHour(hours[hourIndex + 1].value)}
                  >
                    <CaretRightIcon />
                  </Button>
                </>
              )}
            </div>
          )}
        </div>
      )}
      {latencySeries.length > 0 && (
        <section>
          <SectionHeader
            icon={TimerIcon}
            title={
              hour
                ? t('Time to first response chunk')
                : t('Time to first response chunk (last 24h)')
            }
            description={t('Measured for streaming requests only')}
          />
          <LatencyTrendChart series={latencySeries} {...chartWindow} />
        </section>
      )}

      <section>
        <SectionHeader
          icon={HeartbeatIcon}
          title={hour ? successLabel : dailySuccessLabel}
          description={showTests ? undefined : successRateHint}
        />
        <UptimeTrendChart
          successLabel={successLabel}
          series={uptimeSeries}
          {...chartWindow}
        />
      </section>
    </div>
  )
}

function SectionHeader(props: {
  icon: React.ComponentType<{ className?: string }>
  title: string
  description?: string
}) {
  const Icon = props.icon
  return (
    <div className='mb-2 flex flex-wrap items-center justify-between gap-2'>
      <div className='flex min-w-0 items-center gap-2'>
        <Icon className='text-subtle-foreground size-3.5 shrink-0' />
        <div className='min-w-0'>
          <div className='text-foreground text-sm font-semibold'>
            {props.title}
          </div>
          {props.description && (
            <p className='text-subtle-foreground text-xs'>
              {props.description}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
