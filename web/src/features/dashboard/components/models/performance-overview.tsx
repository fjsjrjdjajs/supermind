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
import { GaugeIcon, HeartbeatIcon, TimerIcon } from '@phosphor-icons/react'
import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { IconBadge, type IconBadgeTone } from '@/components/ui/icon-badge'
import { Skeleton } from '@/components/ui/skeleton'
import { performanceSummaryQueryOptions } from '@/features/dashboard/lib/overview-queries'
import { hasMetricsError } from '@/features/performance-metrics/api'
import { ModelMetricsWarning } from '@/features/performance-metrics/components/model-metrics-warning'
import {
  formatLatency,
  formatThroughput,
  formatUptimePct,
  getSuccessRateDotClass,
  getSuccessRateTextClass,
} from '@/features/performance-metrics/lib/format'
import type { PerfModelSummary } from '@/features/performance-metrics/types'
import { toIntlLocale } from '@/i18n/languages'
import { cn } from '@/lib/utils'

const TOP_MODEL_LIMIT = 6

export function PerformanceOverview() {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const metricsQuery = useQuery(performanceSummaryQueryOptions)

  const metrics = metricsQuery.data?.data
  const models = useMemo(() => metrics?.models ?? [], [metrics])
  const summary = metrics?.summary
  const topModels = useMemo(() => models.slice(0, TOP_MODEL_LIMIT), [models])
  const loading = metricsQuery.isLoading
  const hasData = models.length > 0

  const warning = <ModelMetricsWarning query={metricsQuery} />
  if (hasMetricsError(metricsQuery) && !metrics) return warning

  return (
    <div
      aria-label={t('Performance health')}
      role='group'
      aria-busy={loading}
      className='bg-card overflow-hidden rounded-lg border'
    >
      {warning}
      <div className='flex flex-wrap items-center gap-x-5 gap-y-2.5 px-4 py-2.5 sm:px-5 sm:py-3'>
        {/* Title */}
        <div className='flex items-center gap-1.5'>
          <IconBadge tone='neutral' size='xs'>
            <HeartbeatIcon />
          </IconBadge>
          <span className='text-xs font-semibold'>
            {t('Performance metrics for the last 24 hours')}
          </span>
        </div>

        {/* 3 KPI inline metrics */}
        {loading && (
          <div className='flex flex-wrap items-center gap-x-5 gap-y-2'>
            {['success', 'latency', 'throughput'].map((key) => (
              <div key={key} className='flex items-center gap-1.5'>
                <Skeleton className='h-3 w-14' />
                <Skeleton className='h-4 w-16' />
              </div>
            ))}
          </div>
        )}
        {!loading && !hasData && !summary && (
          <p role='status' className='text-muted-foreground text-xs'>
            {t(
              'No measurements yet. Check that model performance metrics are enabled, then send a model request.'
            )}
          </p>
        )}
        {!loading && (hasData || summary) && (
          <div className='flex flex-wrap items-center gap-x-5 gap-y-2'>
            <InlineMetric
              icon={HeartbeatIcon}
              label={t('Success rate')}
              value={formatUptimePct(
                summary?.success_rate ?? Number.NaN,
                locale
              )}
              valueClassName={getSuccessRateTextClass(
                summary?.success_rate ?? Number.NaN
              )}
              tone='neutral'
            />
            <InlineMetric
              icon={TimerIcon}
              label={t('Average latency')}
              value={formatLatency(summary?.avg_latency_ms ?? 0, locale)}
              tone='neutral'
            />
            <InlineMetric
              icon={GaugeIcon}
              label={t('Throughput')}
              value={formatThroughput(summary?.avg_tps ?? 0, locale)}
              tone='neutral'
            />
          </div>
        )}

        {!loading && hasData && (
          <div className='flex flex-wrap items-center gap-1.5 lg:border-l lg:pl-5'>
            {topModels.map((model) => (
              <ModelBadge key={model.model_name} model={model} />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

function InlineMetric(props: {
  icon: React.ComponentType<{ className?: string }>
  label: string
  value: string
  valueClassName?: string
  tone: IconBadgeTone
}) {
  const Icon = props.icon

  return (
    <div className='flex items-center gap-1.5'>
      <IconBadge tone={props.tone} size='xs'>
        <Icon />
      </IconBadge>
      <span className='text-muted-foreground text-2xs'>{props.label}</span>
      <span
        className={cn(
          'font-mono text-xs font-semibold tabular-nums',
          props.valueClassName
        )}
      >
        {props.value}
      </span>
    </div>
  )
}

function ModelBadge(props: { model: PerfModelSummary }) {
  const { i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const model = props.model

  return (
    <span className='bg-muted/50 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1'>
      <span className='text-2xs max-w-[10rem] truncate font-mono'>
        {model.model_name}
      </span>
      <span
        className={cn(
          'size-1.5 rounded-full',
          getSuccessRateDotClass(model.success_rate)
        )}
        aria-hidden='true'
      />
      <span
        className={cn(
          'font-mono text-2xs font-semibold tabular-nums',
          getSuccessRateTextClass(model.success_rate)
        )}
      >
        {formatUptimePct(model.success_rate, locale)}
      </span>
    </span>
  )
}
