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
import { memo, useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import {
  formatLatency,
  formatThroughput,
  getSuccessRateDotClass,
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
}

const STATUS_SAMPLE_LIMIT = 24

export const ModelPerfBadge = memo(function ModelPerfBadge(
  props: ModelPerfBadgeProps
) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const latencyText = formatLatency(props.perf?.avg_latency_ms ?? 0, locale)
  const throughputText = formatThroughput(props.perf?.avg_tps ?? 0, locale)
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
  const hasHistory = statusSamples.length > 0

  return (
    <div
      aria-label={t('Performance metrics for the last 24 hours')}
      className={cn(
        'flex w-full min-w-0 flex-wrap items-center justify-between gap-2',
        props.className
      )}
    >
      <dl className='flex min-w-0 flex-wrap items-start gap-x-3 gap-y-2 text-xs tabular-nums'>
        <div className='min-w-24 shrink-0'>
          <dt
            title={t(
              'Success rate excludes business rejections and includes the current partial hour.'
            )}
            className='text-muted-foreground text-2xs flex items-center justify-between gap-1'
          >
            <span>{t('Status')}</span>
            {hasHistory && (
              <span className='text-foreground font-mono'>
                {rateText ?? '—'}
              </span>
            )}
          </dt>
          <dd className='mt-1'>
            {hasHistory && (
              <span
                role='img'
                aria-label={t('Success rate')}
                title={t('Success rate')}
                className='flex h-3 w-24 items-center gap-px'
              >
                {statusSamples.map((sample) => (
                  <span
                    key={sample.ts}
                    aria-hidden
                    className={cn(
                      'h-full w-[3px] shrink-0 rounded-xs',
                      getSuccessRateDotClass(sample.success_rate)
                    )}
                  />
                ))}
              </span>
            )}
            {!hasHistory && rateText && (
              <span className='font-mono'>{rateText}</span>
            )}
            {!hasHistory && !rateText && (
              <span
                className='text-muted-foreground'
                title={t('No performance data available')}
              >
                {t('No data')}
              </span>
            )}
          </dd>
        </div>
        {/* A metric without a measurement is left out instead of showing a
            unit with no number: a model whose answers carry no output
            tokens, such as an embedding model, reports no throughput, and a
            model nobody called reports neither. */}
        {latencyText !== '—' && (
          <div title={t('Average latency')} className='max-w-full'>
            <dt className='text-muted-foreground text-2xs'>
              {t('Latency short')}
            </dt>
            <dd className='mt-1 font-mono wrap-anywhere'>{latencyText}</dd>
          </div>
        )}
        {throughputText !== '—' && (
          <div title={t('Throughput')} className='max-w-full'>
            <dt className='text-muted-foreground text-2xs'>
              {t('Throughput short')}
            </dt>
            <dd className='mt-1 font-mono wrap-anywhere'>{throughputText}</dd>
          </div>
        )}
      </dl>
      {props.children}
    </div>
  )
})
