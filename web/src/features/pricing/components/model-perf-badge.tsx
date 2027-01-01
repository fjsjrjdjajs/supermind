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

import { HelpPopover } from '@/components/help-popover'
import { StatusBadge, type StatusVariant } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import {
  formatLatency,
  formatThroughputValue,
  getSuccessRateDotClass,
  getSuccessRateLevel,
  measurementClock,
  type SuccessRateLevel,
} from '@/features/performance-metrics/lib/format'
import type { SuccessRatePoint } from '@/features/performance-metrics/types'
import { toIntlLocale } from '@/i18n/languages'
import { formatPercent, formatTimestamp } from '@/lib/format'
import { cn } from '@/lib/utils'

export type ModelPerfBadgeData = {
  channelTest?: boolean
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
  error?: boolean
  hasAvailability?: boolean
}

const STATUS_SAMPLE_LIMIT = 24
const STATUS_TONES = {
  excellent: 'success',
  good: 'success',
  warning: 'warning',
  critical: 'danger',
  unknown: 'neutral',
} as const satisfies Record<SuccessRateLevel, StatusVariant>

function HourlyRates({ samples }: { samples: SuccessRatePoint[] }) {
  const { i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const hour = measurementClock(locale)
  return (
    <ul className='grid gap-1 tabular-nums'>
      {samples.map((sample) => (
        <li key={sample.ts} className='flex flex-wrap justify-between gap-x-3'>
          <time
            dateTime={new Date(sample.ts * 1000).toISOString()}
            title={formatTimestamp(sample.ts)}
            className='text-muted-foreground'
          >
            {hour.format(sample.ts * 1000)}
          </time>
          <span className='font-mono'>
            {formatPercent(sample.success_rate, locale, 2)}
          </span>
        </li>
      ))}
    </ul>
  )
}

export const ModelPerfBadge = memo(function ModelPerfBadge(
  props: ModelPerfBadgeProps
) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const latencyText = formatLatency(props.perf?.avg_latency_ms ?? 0, locale)
  const throughputText = formatThroughputValue(
    props.perf?.avg_tps ?? 0,
    locale,
    props.perf?.channelTest
  )
  const successRate = props.perf?.success_rate
  const hasSuccessRate =
    successRate != null &&
    Number.isFinite(successRate) &&
    successRate >= 0 &&
    successRate <= 100
  // Only an idle card has a separate strip for earlier activity. Bars above
  // a measured percentage always describe its own reporting window.
  const windowStart = hasSuccessRate ? props.perf?.window_start : undefined
  const windowEnd = props.perf?.window_end
  // A rolling day of tests can include two partial hours plus 23 full ones.
  const sampleLimit = props.perf?.channelTest
    ? STATUS_SAMPLE_LIMIT + 1
    : STATUS_SAMPLE_LIMIT
  const statusSamples = useMemo(
    () =>
      (props.perf?.recent_success_series ?? [])
        .filter(
          (point) =>
            Number.isFinite(point.ts) &&
            Number.isFinite(new Date(point.ts * 1000).getTime()) &&
            (windowStart == null || point.ts >= windowStart) &&
            (windowEnd == null || point.ts <= windowEnd) &&
            Number.isFinite(point.success_rate) &&
            point.success_rate >= 0 &&
            point.success_rate <= 100
        )
        .sort((a, b) => a.ts - b.ts)
        .slice(-sampleLimit),
    [props.perf?.recent_success_series, windowStart, windowEnd, sampleLimit]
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
  const noSamples =
    (props.hasAvailability || hasHistory) && !hasSuccessRate && !hasMeasurements
  const successLabel = props.perf?.channelTest
    ? t('Test success rate')
    : t('Success rate')
  const historyLabel = noSamples
    ? t('Hourly success rates over the last 7 days')
    : successLabel
  let historyTitle = noSamples ? historyLabel : t('Success rate (last 24h)')
  let rateLabel = props.hasAvailability ? t('Request success') : t('Status')
  if (props.perf?.channelTest) {
    historyTitle = t('Test success rate (last 24h)')
    rateLabel = t('Success')
  }
  const history = hasHistory && (
    <HelpPopover
      label={historyTitle}
      trigger={
        <Button
          variant='ghost'
          size='xs'
          aria-label={historyTitle}
          className={cn(
            'bg-muted/40 text-muted-foreground text-2xs h-auto min-h-6 max-w-full min-w-0 gap-2 rounded-md border px-2 py-1 focus-visible:outline-offset-0',
            noSamples && 'justify-start @max-[14rem]/perf:flex-wrap'
          )}
        >
          <span>{noSamples ? t('Success over 7 days') : t('24h')}</span>
          <span
            role='img'
            aria-label={historyLabel}
            className='flex h-3 min-w-0 items-center gap-px'
          >
            {statusSamples.map((sample) => (
              <span
                key={sample.ts}
                aria-hidden
                className={cn(
                  'h-3 w-0.5 min-w-px rounded-xs @min-[18rem]/perf:w-[3px]',
                  getSuccessRateDotClass(sample.success_rate)
                )}
              />
            ))}
          </span>
        </Button>
      }
    >
      <div className='mb-2 font-medium'>{historyTitle}</div>
      <HourlyRates samples={statusSamples} />
    </HelpPopover>
  )
  return (
    <div
      role='group'
      aria-label={
        noSamples && hasHistory
          ? t('Request history')
          : t('Performance metrics for the last 24 hours')
      }
      className={cn(
        '@container/perf flex min-h-12 w-full min-w-0 flex-wrap items-center justify-between gap-1',
        props.className
      )}
    >
      <div className='flex min-w-0 flex-1 flex-col gap-1'>
        {!noSamples && (props.perf?.channelTest || history) && (
          <dl className='flex w-full min-w-0 flex-wrap items-center gap-2 pb-1'>
            <dt className='text-muted-foreground min-w-14 text-xs font-medium'>
              {props.perf?.channelTest ? t('Tests') : t('Requests')}
            </dt>
            <dd className='text-muted-foreground min-w-0 text-xs'>
              {history || t('24h')}
            </dd>
          </dl>
        )}
        {noSamples ? (
          <div className='text-muted-foreground flex min-w-0 flex-1 flex-col items-start gap-1 text-xs'>
            {props.error || props.loading ? (
              emptyHint
            ) : (
              <span>{t('No measurements in 24h')}</span>
            )}
            {!props.error && !props.loading && history}
          </div>
        ) : (
          <dl className='flex min-w-0 flex-1 flex-wrap items-center gap-1 text-center text-xs tabular-nums @min-[18rem]/perf:gap-1.5 @min-[20rem]/perf:gap-3'>
            <div
              className={cn(
                'flex shrink-0 flex-col items-center gap-1',
                hasMeasurements || hasHistory
                  ? 'min-w-18 @min-[18rem]/perf:min-w-21'
                  : 'flex-row gap-2'
              )}
            >
              <dt
                title={
                  props.perf?.channelTest
                    ? t('Test success rate (last 24h)')
                    : t(
                        'Success rate excludes business rejections and includes the current partial hour.'
                      )
                }
                className={cn(
                  'text-muted-foreground',
                  hasMeasurements && 'text-2xs'
                )}
              >
                <span>{rateLabel}</span>
                {!hasHistory && (hasSuccessRate || hasMeasurements) && (
                  <span> · {t('24h')}</span>
                )}
              </dt>
              <dd className='flex flex-col items-center gap-1'>
                {hasHistory && !rateText ? (
                  <span className='text-muted-foreground'>—</span>
                ) : (
                  <StatusBadge
                    variant={statusTone}
                    label={rateText ?? emptyLabel}
                    title={rateText ? successLabel : emptyHint}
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
                className='flex min-w-13 flex-col gap-1 @min-[18rem]/perf:min-w-0'
              >
                <dt className='text-muted-foreground text-2xs flex items-center justify-center whitespace-nowrap'>
                  {t('Latency short')}
                </dt>
                <dd className='@max-[18rem]/perf:text-2xs flex min-h-5 items-center justify-center whitespace-nowrap'>
                  {latencyText}
                </dd>
              </div>
            )}
            {throughputText !== '—' && (
              <div
                title={t('Throughput')}
                className='flex min-w-13 flex-col gap-1 @min-[18rem]/perf:min-w-0'
              >
                <dt className='text-muted-foreground text-2xs flex items-center justify-center whitespace-nowrap'>
                  {t('Throughput short')}
                </dt>
                <dd className='@max-[18rem]/perf:text-2xs flex min-h-5 items-center justify-center whitespace-nowrap'>
                  {throughputText}
                </dd>
              </div>
            )}
          </dl>
        )}
      </div>
      {props.children}
    </div>
  )
})
