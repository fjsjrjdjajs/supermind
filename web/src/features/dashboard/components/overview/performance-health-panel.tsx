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

import { ErrorState } from '@/components/error-state'
import { IconBadge, type IconBadgeTone } from '@/components/ui/icon-badge'
import { Skeleton } from '@/components/ui/skeleton'
import { performanceSummaryQueryOptions } from '@/features/dashboard/lib/overview-queries'
import {
  formatLatency,
  formatThroughput,
  formatUptimePct,
  getSuccessRateDotClass,
  getSuccessRateTextClass,
} from '@/features/performance-metrics/lib/format'
import { toIntlLocale } from '@/i18n/languages'
import { cn } from '@/lib/utils'

const TOP_MODEL_LIMIT = 6

export function PerformanceHealthPanel() {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const metricsQuery = useQuery(performanceSummaryQueryOptions)

  const models = useMemo(
    () => metricsQuery.data?.data.models ?? [],
    [metricsQuery.data]
  )

  const summary = metricsQuery.data?.data.summary

  const topModels = useMemo(() => models.slice(0, TOP_MODEL_LIMIT), [models])
  const loading = metricsQuery.isLoading
  const hasData = models.length > 0

  return (
    <section
      aria-busy={loading}
      className='bg-card h-full overflow-hidden rounded-lg border'
    >
      <div className='flex flex-wrap items-center gap-2 border-b px-4 py-3 sm:px-5'>
        <IconBadge tone='neutral' size='sm'>
          <HeartbeatIcon />
        </IconBadge>
        <h2 className='text-ui font-semibold'>{t('Performance health')}</h2>
        <span className='text-muted-foreground basis-full text-xs sm:ml-auto sm:basis-auto'>
          {t('Performance metrics for the last 24 hours')}
        </span>
      </div>

      {metricsQuery.isError ? (
        <div role='alert'>
          <ErrorState
            className='min-h-32'
            title={t('Failed to load')}
            onRetry={() => void metricsQuery.refetch()}
          />
        </div>
      ) : (
        <div className='grid gap-5 p-4 sm:p-5 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]'>
          <div className='grid grid-cols-1 gap-2 sm:grid-cols-3'>
            <MetricCell
              icon={HeartbeatIcon}
              label={t('Success rate')}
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
              value={formatThroughput(summary?.avg_tps ?? 0, locale)}
              loading={loading}
              tone='neutral'
            />
          </div>
          {!loading && !hasData && (
            <p
              role='status'
              className='text-muted-foreground self-center py-2 text-sm'
            >
              {t('No performance data available')}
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
                <span className='text-muted-foreground text-2xs mb-1 block font-medium'>
                  {t('Top models by traffic')}
                </span>
                <div className='grid grid-cols-1 gap-x-4 sm:grid-cols-2'>
                  {topModels.map((model) => (
                    <div
                      key={model.model_name}
                      className='flex items-center justify-between gap-2 rounded px-1.5 py-1'
                    >
                      <span className='text-2xs min-w-0 flex-1 truncate font-mono'>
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
    <div className='bg-muted/35 flex min-w-0 items-center justify-between gap-2 rounded-lg px-3 py-2.5 sm:flex-col sm:items-start sm:justify-center'>
      <div className='text-muted-foreground text-2xs flex items-center gap-1.5 font-medium'>
        <IconBadge tone={props.tone} size='xs'>
          <Icon />
        </IconBadge>
        <span>{props.label}</span>
      </div>
      {props.loading ? (
        <Skeleton className='mt-1.5 h-5 w-16' />
      ) : (
        <div
          className={cn(
            'font-mono text-lg tracking-tight font-semibold tabular-nums',
            props.valueClassName
          )}
        >
          {props.value}
        </div>
      )}
    </div>
  )
}
