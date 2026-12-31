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
import { HeartbeatIcon, TimerIcon } from '@phosphor-icons/react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import {
  StaticDataTable,
  staticDataTableClassNames as tableStyles,
} from '@/components/data-table'
import { GroupBadge } from '@/components/group-badge'
import { Skeleton } from '@/components/ui/skeleton'
import { hasMetricsError } from '@/features/performance-metrics/api'
import { ModelMetricsWarning } from '@/features/performance-metrics/components/model-metrics-warning'
import {
  formatLatency,
  formatThroughput,
  formatUptimePct,
  getSuccessRateTextClass,
} from '@/features/performance-metrics/lib/format'
import type { PerformanceSeriesPoint } from '@/features/performance-metrics/types'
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

function toUptimeSeries(series: PerformanceSeriesPoint[]): UptimeSample[] {
  return series
    .filter((point) => Number.isFinite(point.success_rate))
    .map((point) => ({
      date: new Date(point.ts * 1000).toISOString(),
      uptime_pct: toUptimePct(point.success_rate),
    }))
}

export function ModelDetailsPerformance(props: { model: PricingModel }) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const metricsQuery = useModelPerformance(props.model.model_name)
  const metrics = metricsQuery.data?.data
  const groups = useMemo(() => metrics?.groups ?? [], [metrics])
  const summary = metrics?.summary
  const series = useMemo(() => metrics?.series ?? [], [metrics])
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
  const latencySeries = useMemo(() => toLatencySeries(series), [series])
  const uptimeSeries = useMemo(() => toUptimeSeries(series), [series])
  const uptimeByGroup = useMemo(
    () =>
      new Map(
        groups.map((group) => [group.group, toUptimeSeries(group.series)])
      ),
    [groups]
  )

  const warning = <ModelMetricsWarning query={metricsQuery} />
  if (hasMetricsError(metricsQuery) && !performances.length) return warning
  if (metricsQuery.isLoading) {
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
        {props.model.availability
          ? t(
              'No requests were measured in the last 24 hours. Provider checks do not count toward latency, throughput or success rate.'
            )
          : t('Performance data is not yet available for this model.')}
      </div>
    )
  }

  const avgTps = summary?.avg_tps ?? 0
  const avgLatency = summary?.avg_latency_ms ?? 0
  const successRate = summary?.success_rate ?? Number.NaN
  // The API aggregates requests by interval. It does not measure incidents
  // or the duration of a provider outage.
  const failedIntervals = series.filter(
    (point) => Number.isFinite(point.success_rate) && point.success_rate < 100
  ).length

  return (
    <div className='flex flex-col gap-4'>
      {warning}
      <div className='grid grid-cols-1 gap-2 sm:grid-cols-3'>
        <StatCard
          icon={TimerIcon}
          label='TPS'
          value={formatThroughput(avgTps, locale)}
          hint={t('Sustained tokens per second')}
        />
        <StatCard
          icon={TimerIcon}
          label={t('Average latency')}
          value={formatLatency(avgLatency, locale)}
        />
        <StatCard
          icon={HeartbeatIcon}
          label={t('Success rate')}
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
          description={t('Average latency, TTFT, TPS, and success rate')}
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
              header: 'TPS',
              className: tableStyles.compactHeaderCellRight,
              cellClassName: tableStyles.compactNumericCell,
              cell: (perf) => formatThroughput(perf.avg_tps, locale),
            },
            {
              id: 'ttft',
              hasContent: (perf) =>
                Number.isFinite(perf.avg_ttft_ms) && perf.avg_ttft_ms > 0,
              mobileHalf: true,
              header: t('Average TTFT'),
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
              header: t('Success rate'),
              className: cn(tableStyles.compactHeaderCell, 'min-w-[180px]'),
              cellClassName: tableStyles.compactCell,
              cell: (perf) => (
                <UptimeSparkline
                  periodLabel={t('Availability (last 24h)')}
                  size='sm'
                  series={uptimeByGroup.get(perf.group) ?? []}
                  overallSuccessRate={perf.success_rate}
                />
              ),
            },
          ]}
        />
      </section>

      <section>
        <SectionHeader
          icon={TimerIcon}
          title={t('Latency trend (last 24h)')}
          description={t('Average TTFT')}
        />
        <LatencyTrendChart series={latencySeries} />
      </section>

      <section>
        <SectionHeader
          icon={HeartbeatIcon}
          title={t('Success rate (last 24h)')}
          description={t(
            'Success rate excludes business rejections and includes the current partial hour.'
          )}
        />
        <UptimeTrendChart series={uptimeSeries} />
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
