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
import type { UseQueryResult } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { IconBadge, type IconBadgeTone } from '@/components/ui/icon-badge'
import { Skeleton } from '@/components/ui/skeleton'
import { hasMetricsError } from '@/features/performance-metrics/api'
import { MeasurementSource } from '@/features/performance-metrics/components/measurement-source'
import { ModelMetricsWarning } from '@/features/performance-metrics/components/model-metrics-warning'
import {
  formatLatency,
  formatThroughput,
  formatUptimePct,
  getSuccessRateDotClass,
  getSuccessRateTextClass,
} from '@/features/performance-metrics/lib/format'
import type { PerfSummaryAllData } from '@/features/performance-metrics/types'
import { toIntlLocale } from '@/i18n/languages'
import { cn } from '@/lib/utils'

const TOP_MODEL_LIMIT = 6

export function PerformanceHealthPanel(props: {
  query: UseQueryResult<PerfSummaryAllData | null>
  emptyMessage?: string
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const metricsQuery = props.query

  const traffic = metricsQuery.data?.data
  const [preferredSource, setPreferredSource] = useState('traffic')
  const hasTraffic = Boolean(traffic?.summary || traffic?.models?.length)
  const hasTests = Boolean(traffic?.channel_tests?.models?.length)
  const showTests = hasTests && (!hasTraffic || preferredSource === 'tests')
  const metrics = showTests ? traffic?.channel_tests : traffic
  const models = useMemo(() => metrics?.models ?? [], [metrics])

  const summary = metrics?.summary

  const topModels = useMemo(() => models.slice(0, TOP_MODEL_LIMIT), [models])
  const loading = metricsQuery.isPending
  const hasData = models.length > 0

  return (
    <section
      aria-label={t('Performance health')}
      aria-busy={loading}
      className='bg-card @container/performance h-full overflow-hidden rounded-lg border'
    >
      <div className='flex flex-wrap items-center gap-2 border-b px-4 py-3 sm:px-5'>
        <IconBadge tone='neutral' size='sm'>
          <HeartbeatIcon />
        </IconBadge>
        <h2 className='text-ui min-w-0 font-semibold wrap-anywhere max-sm:flex-1'>
          {t('Performance health')}
        </h2>
        <div className='flex basis-full flex-wrap items-center justify-between gap-2 sm:ms-auto sm:basis-auto sm:gap-4'>
          <span className='text-muted-foreground text-xs text-pretty'>
            {showTests && !hasTraffic && (
              <span className='font-medium'>{t('Tests')} · </span>
            )}
            {t('Performance metrics for the last 24 hours')}
          </span>
          {hasTraffic && hasTests && (
            <MeasurementSource
              value={preferredSource}
              onChange={setPreferredSource}
            />
          )}
        </div>
      </div>

      <ModelMetricsWarning query={metricsQuery} />
      {(!hasMetricsError(metricsQuery) || metrics) && (
        <div className='grid gap-5 p-4 sm:p-5 @min-[76rem]/performance:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]'>
          <div className='@container/metrics grid auto-rows-fr grid-cols-1 gap-2 @min-[40rem]/performance:grid-cols-3'>
            <MetricCell
              icon={HeartbeatIcon}
              label={showTests ? t('Test success rate') : t('Success rate')}
              value={formatUptimePct(
                summary?.success_rate ?? Number.NaN,
                locale
              )}
              loading={loading}
              valueClassName={getSuccessRateTextClass(
                summary?.success_rate ?? Number.NaN
              )}
              tone='neutral'
            />
            <MetricCell
              icon={TimerIcon}
              label={t('Average latency')}
              value={formatLatency(summary?.avg_latency_ms ?? 0, locale)}
              loading={loading}
              tone='neutral'
            />
            <MetricCell
              icon={GaugeIcon}
              label={t('Throughput')}
              value={formatThroughput(summary?.avg_tps ?? 0, locale, showTests)}
              valueClassName='text-balance'
              loading={loading}
              tone='neutral'
            />
          </div>
          {!loading && !hasData && !summary && (
            <p
              role='status'
              className='text-muted-foreground self-center py-2 text-sm'
            >
              {props.emptyMessage ?? t('No performance data available')}
            </p>
          )}

          {loading ? (
            <div className='space-y-1'>
              {['success', 'latency', 'throughput'].map((key) => (
                <Skeleton key={key} className='h-5 w-full rounded' />
              ))}
            </div>
          ) : (
            hasData && (
              <div>
                <span className='text-muted-foreground text-2xs mb-1 block font-medium text-balance'>
                  {showTests
                    ? t('Test success rates by model')
                    : t('Success rates for the most-used models')}
                </span>
                <div className='grid grid-cols-1 gap-x-4 @min-[40rem]/performance:grid-cols-2'>
                  {topModels.map((model) => (
                    <div
                      key={model.model_name}
                      className='flex min-w-0 items-baseline justify-between gap-2 rounded px-1.5 py-1'
                    >
                      <span className='text-2xs min-w-0 flex-1 font-mono wrap-anywhere'>
                        {model.model_name}
                      </span>
                      <span className='inline-flex shrink-0 items-center gap-1'>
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
                    </div>
                  ))}
                </div>
              </div>
            )
          )}
        </div>
      )}
    </section>
  )
}

function MetricCell(props: {
  icon: React.ComponentType<{ className?: string }>
  label: string
  value: string
  loading: boolean
  valueClassName?: string
  tone: IconBadgeTone
}) {
  const Icon = props.icon
  return (
    <div className='bg-muted/35 grid min-h-12 min-w-0 grid-cols-[minmax(min-content,1fr)_auto] content-center items-center gap-2 rounded-lg px-3 py-2.5 @max-[17rem]/performance:grid-cols-1 @max-[17rem]/performance:gap-1 @min-[40rem]/performance:grid-cols-1'>
      <div className='text-muted-foreground text-2xs flex items-center gap-1.5 font-medium'>
        <IconBadge tone={props.tone} size='xs'>
          <Icon />
        </IconBadge>
        <span>{props.label}</span>
      </div>
      {props.loading ? (
        <Skeleton className='h-5 w-16' />
      ) : (
        <div
          className={cn(
            'min-w-0 text-end font-mono text-sm tracking-tight font-semibold tabular-nums @max-[17rem]/performance:text-start @min-[40rem]/performance:text-start @min-[45rem]/metrics:text-lg',
            props.valueClassName
          )}
        >
          {props.value}
        </div>
      )}
    </div>
  )
}
