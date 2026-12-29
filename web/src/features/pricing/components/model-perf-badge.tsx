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
import type { UseQueryResult } from '@tanstack/react-query'
import { memo, useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { StatusBadge, type StatusVariant } from '@/components/status-badge'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  formatLatency,
  formatThroughputValue,
  getSuccessRateDotClass,
  getSuccessRateLevel,
  type SuccessRateLevel,
} from '@/features/performance-metrics/lib/format'
import type { SuccessRatePoint } from '@/features/performance-metrics/types'
import { toIntlLocale } from '@/i18n/languages'
import { formatPercent } from '@/lib/format'
import { cn } from '@/lib/utils'

export type ModelPerfBadgeData = {
  window_start?: number
  window_end?: number
  avg_latency_ms: number
  success_rate: number
  avg_tps: number
  recent_success_series?: SuccessRatePoint[]
}

export interface ModelPerfBadgeProps extends React.HTMLAttributes<HTMLDivElement> {
  perf: ModelPerfBadgeData | undefined
  loading?: boolean
}

const STATUS_SAMPLE_LIMIT = 24
const STATUS_TONES = {
  excellent: 'success',
  good: 'success',
  warning: 'warning',
  critical: 'danger',
  unknown: 'neutral',
} as const satisfies Record<SuccessRateLevel, StatusVariant>

export const ModelPerfBadge = memo(function ModelPerfBadge(
  props: ModelPerfBadgeProps
) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const latencyText = formatLatency(props.perf?.avg_latency_ms ?? 0, locale)
  const throughputText = formatThroughputValue(props.perf?.avg_tps ?? 0, locale)
  const successRate = props.perf?.success_rate
  const hasSuccessRate =
    successRate != null &&
    Number.isFinite(successRate) &&
    successRate >= 0 &&
    successRate <= 100
  const statusSamples = useMemo(
    () =>
      (props.perf?.recent_success_series ?? [])
        .filter(
          (point) =>
            Number.isFinite(point.ts) &&
            Number.isFinite(point.success_rate) &&
            point.success_rate >= 0 &&
            point.success_rate <= 100
        )
        .sort((a, b) => a.ts - b.ts)
        .slice(-STATUS_SAMPLE_LIMIT),
    [props.perf?.recent_success_series]
  )
  const rateText = hasSuccessRate ? formatPercent(successRate, locale, 2) : null
  const statusTone = hasSuccessRate
    ? STATUS_TONES[getSuccessRateLevel(successRate)]
    : 'neutral'
  const hasHistory = statusSamples.length > 0
  const hasMeasurements = latencyText !== '—' || throughputText !== '—'
  const emptyLabel = props.loading ? t('Loading') : t('No data')
  const emptyHint = props.loading
    ? t('Loading')
    : t('No performance data available')
  return (
    <div
      aria-label={t('Performance metrics for the last 24 hours')}
      className={cn(
        '@container/perf flex min-h-10 w-full min-w-0 flex-wrap items-center justify-between gap-1.5',
        props.className
      )}
    >
      <dl className='flex min-w-0 flex-1 flex-wrap items-center gap-1.5 text-center text-xs tabular-nums @min-[20rem]/perf:gap-3'>
        <div
          className={cn(
            'flex shrink-0 flex-col items-center gap-1',
            hasMeasurements || hasHistory
              ? 'min-w-[4.75rem] @min-[18rem]/perf:min-w-21'
              : 'flex-row gap-2'
          )}
        >
          <dt
            title={t(
              'Success rate excludes business rejections and includes the current partial hour.'
            )}
            className={cn(
              'text-muted-foreground',
              hasMeasurements && 'text-2xs',
              hasHistory && 'sr-only'
            )}
          >
            {t('Status')}
          </dt>
          <dd className='flex flex-col items-center gap-1'>
            {hasHistory && (
              <span
                role='img'
                aria-label={t('Success rate')}
                title={t('Success rate')}
                className='flex h-4 max-w-full items-center gap-px'
              >
                {statusSamples.map((sample) => (
                  <span
                    key={sample.ts}
                    aria-hidden
                    className={cn(
                      'h-3 w-0.5 shrink-0 rounded-xs @min-[18rem]/perf:w-[3px]',
                      getSuccessRateDotClass(sample.success_rate)
                    )}
                  />
                ))}
              </span>
            )}
            {hasHistory && !rateText ? (
              <span className='text-muted-foreground'>—</span>
            ) : (
              <StatusBadge
                variant={statusTone}
                label={rateText ?? emptyLabel}
                title={rateText ? t('Success rate') : emptyHint}
                copyable={false}
                showDot={hasSuccessRate || !hasMeasurements}
                className={cn(
                  'max-w-none shrink-0 rounded-full',
                  hasMeasurements && '@max-[18rem]/perf:text-2xs',
                  rateText ? 'font-mono' : 'border-border text-foreground',
                  !hasMeasurements && !hasHistory && 'h-6 gap-1.5 px-2'
                )}
              />
            )}
          </dd>
        </div>
        {latencyText !== '—' && (
          <div
            title={t('Average latency')}
            className='flex-auto @min-[18rem]/perf:flex-none'
          >
            <dt className='text-muted-foreground text-2xs whitespace-nowrap'>
              {t('Latency short')}
            </dt>
            <dd className='@max-[18rem]/perf:text-2xs mt-1 flex min-h-5 items-center justify-center whitespace-nowrap'>
              {latencyText}
            </dd>
          </div>
        )}
        {throughputText !== '—' && (
          <div
            title={t('Throughput')}
            className='flex-auto @min-[18rem]/perf:flex-none'
          >
            <dt className='text-muted-foreground text-2xs whitespace-nowrap'>
              {t('Throughput short')}
            </dt>
            <dd className='@max-[18rem]/perf:text-2xs mt-1 flex min-h-5 items-center justify-center whitespace-nowrap'>
              {throughputText}
            </dd>
          </div>
        )}
      </dl>
      {props.children}
    </div>
  )
})

export function ModelMetricsWarning(props: {
  query: Pick<UseQueryResult, 'data' | 'isError' | 'isFetching' | 'refetch'>
}) {
  const { t } = useTranslation()
  if (!props.query.isError) return null
  return (
    <Alert
      tone='warning'
      className='flex flex-wrap items-center justify-between gap-2'
    >
      <AlertTitle>
        {props.query.data
          ? t(
              'Could not refresh performance metrics. Showing the last available data.'
            )
          : t('Could not load performance metrics.')}
      </AlertTitle>
      <Button
        variant='outline'
        size='sm'
        disabled={props.query.isFetching}
        onClick={() => void props.query.refetch()}
      >
        {t('Retry')}
      </Button>
    </Alert>
  )
}
