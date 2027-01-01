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
import { Toolbar } from '@base-ui/react/toolbar'
import {
  PulseIcon,
  WarningCircleIcon,
  CheckCircleIcon,
} from '@phosphor-icons/react'
import { useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import {
  getSuccessRateDotClass,
  getSuccessRateTextClass,
} from '@/features/performance-metrics/lib/format'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber, formatPercent } from '@/lib/format'
import { cn } from '@/lib/utils'

import {
  aggregateUptime,
  type UptimeDayPoint,
  type UptimeSample,
} from '../lib/mock-stats'

type SparklineSize = 'sm' | 'md'

type UptimeSparklineProps = {
  series: (UptimeSample | UptimeDayPoint)[]
  periodLabel?: string
  overallSuccessRate?: number
  size?: SparklineSize
  showOverall?: boolean
  emptyLabel?: string
  className?: string
}

function heightFor(uptime: number): string {
  if (uptime >= 99.9) return 'h-full'
  if (uptime >= 99.0) return 'h-[88%]'
  if (uptime >= 95.0) return 'h-[72%]'
  if (uptime >= 90.0) return 'h-[55%]'
  return 'h-[40%]'
}

export function UptimeSparkline(props: UptimeSparklineProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const id = useId()
  const [triggerId, setTriggerId] = useState<string | null>(null)
  const touch = useRef(false)
  const points = useMemo(() => {
    const day = new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium',
      timeZone: 'UTC',
    })
    const hour = new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
    })
    const seenHours = new Set<string>()
    const repeatedHours = new Set<string>()
    const points = props.series.map((point) => {
      const date = new Date(point.date)
      const formatter = point.date.length === 10 ? day : hour
      const label = Number.isFinite(date.getTime())
        ? formatter.format(date)
        : point.date
      if (formatter === hour && Number.isFinite(date.getTime())) {
        if (seenHours.has(label)) repeatedHours.add(label)
        seenHours.add(label)
      }
      const rate = formatPercent(point.uptime_pct, locale, 2)
      const outage =
        'outage_minutes' in point && point.outage_minutes > 0
          ? `${formatNumber(point.outage_minutes, locale)} ${t('min downtime')}`
          : ''
      return {
        id: `${id}-${point.date}`,
        date,
        label,
        rate,
        outage,
        uptime: point.uptime_pct,
      }
    })
    if (repeatedHours.size) {
      // The clock repeats an hour when daylight saving time ends.
      const offset = new Intl.DateTimeFormat(locale, {
        timeZoneName: 'shortOffset',
      })
      for (const point of points) {
        if (!repeatedHours.has(point.label)) continue
        const zone = offset
          .formatToParts(point.date)
          .find((part) => part.type === 'timeZoneName')
        if (zone) point.label += ` (${zone.value})`
      }
    }
    return points
  }, [props.series, locale, id, t])
  const active = points.find((point) => point.id === triggerId)
  const size = props.size ?? 'md'
  const showOverall = props.showOverall ?? true

  if (props.series.length === 0) {
    return (
      <span className={cn('text-muted-foreground text-xs', props.className)}>
        {props.emptyLabel ?? '—'}
      </span>
    )
  }

  const overall =
    props.overallSuccessRate ??
    props.series.reduce((s, p) => s + p.uptime_pct, 0) / props.series.length

  const containerHeight = size === 'sm' ? 'h-3.5' : 'h-5'
  const overallLabel = Number.isFinite(overall)
    ? formatPercent(overall, locale, 2)
    : '—'

  return (
    <div className={cn('flex flex-wrap items-center gap-x-2', props.className)}>
      <Tooltip
        open={Boolean(active)}
        triggerId={active?.id ?? null}
        onOpenChange={(open, details) => {
          // A tap produces a synthetic mouseleave after click on Chromium.
          if (!open && touch.current && details.reason === 'trigger-hover') {
            details.cancel()
            return
          }
          setTriggerId(open ? (details.trigger?.id ?? null) : null)
        }}
      >
        <Toolbar.Root
          aria-label={`${props.periodLabel ?? t('Success rate')}, ${overallLabel}`}
          className='flex max-w-full items-center'
          onKeyDown={(event) => {
            touch.current = false
            if (event.key !== 'Home' && event.key !== 'End') return
            event.preventDefault()
            const edge = event.key === 'Home' ? 'first' : 'last'
            event.currentTarget
              .querySelector<HTMLButtonElement>(`button:${edge}-child`)
              ?.focus()
          }}
        >
          {points.map((point) => (
            <TooltipTrigger
              key={point.id}
              id={point.id}
              render={<Toolbar.Button />}
              aria-label={[point.label, point.rate, point.outage]
                .filter(Boolean)
                .join(', ')}
              onPointerEnter={(event) => {
                touch.current = event.pointerType === 'touch'
              }}
              onPointerDown={(event) => {
                touch.current = event.pointerType === 'touch'
              }}
              closeOnClick={false}
              onClick={() => setTriggerId(point.id)}
              className={cn(
                'flex min-h-6 min-w-0 cursor-help items-center rounded-sm hover:opacity-80 data-popup-open:opacity-80',
                size === 'sm' ? 'w-1 pr-px' : 'w-1.5 pr-0.5'
              )}
            >
              <span
                aria-hidden
                className={cn('flex w-full items-end', containerHeight)}
              >
                <span
                  className={cn(
                    'w-full rounded-sm',
                    getSuccessRateDotClass(point.uptime),
                    heightFor(point.uptime)
                  )}
                />
              </span>
            </TooltipTrigger>
          ))}
        </Toolbar.Root>
        {active && (
          <TooltipContent
            role='tooltip'
            side='top'
            className='font-mono text-xs'
          >
            <span className='font-medium'>{active.label}</span>
            <span>{active.rate}</span>
            {active.outage && <span>{active.outage}</span>}
          </TooltipContent>
        )}
      </Tooltip>
      {showOverall && (
        <span
          className={cn(
            'font-mono text-sm font-semibold whitespace-nowrap tabular-nums',
            getSuccessRateTextClass(overall)
          )}
        >
          {overallLabel}
        </span>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Uptime status row — sparkline + summary text + status icon
// ---------------------------------------------------------------------------

export function UptimeStatusRow(props: {
  series: UptimeDayPoint[]
  className?: string
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const summary = useMemo(() => aggregateUptime(props.series), [props.series])
  const status = useMemo(() => {
    if (summary.uptime_pct >= 99.9) return 'operational'
    if (summary.uptime_pct >= 99.0) return 'minor'
    if (summary.uptime_pct >= 95.0) return 'degraded'
    return 'major'
  }, [summary.uptime_pct])

  let StatusIcon = WarningCircleIcon
  let statusColour = 'text-destructive'
  let statusLabel = t('Significant outages detected')
  if (status === 'operational') {
    StatusIcon = CheckCircleIcon
    statusColour = 'text-success'
    statusLabel = t('All systems operational')
  } else if (status === 'minor') {
    StatusIcon = PulseIcon
    statusColour = 'text-success'
    statusLabel = t('Minor blips in the last 30 days')
  } else if (status === 'degraded') {
    statusColour = 'text-warning-text'
    statusLabel = t('Degraded performance recently')
  }

  return (
    <div
      className={cn(
        'bg-muted/30 flex flex-wrap items-center gap-3 rounded-lg border px-3 py-2 sm:gap-4 sm:px-4',
        props.className
      )}
    >
      <div className='flex items-center gap-2'>
        <StatusIcon className={cn('size-4 shrink-0', statusColour)} />
        <span className='text-sm font-medium'>{t('Last 30 days uptime')}</span>
      </div>

      <UptimeSparkline
        periodLabel={t('Last 30 days uptime')}
        series={props.series}
        className='ml-auto'
      />

      <div className='flex items-center gap-3 text-xs'>
        <span className={cn('font-medium', statusColour)}>{statusLabel}</span>
        {summary.incidents > 0 && (
          <span className='text-muted-foreground'>
            {summary.incidents}{' '}
            {summary.incidents === 1 ? t('incident') : t('incidents')}
          </span>
        )}
        {summary.outage_minutes > 0 && (
          <span className='text-muted-foreground'>
            {summary.outage_minutes} {t('min downtime')}
          </span>
        )}
        <span className='text-muted-foreground hidden sm:inline'>
          {formatPercent(summary.uptime_pct, locale, 2)} {t('overall')}
        </span>
      </div>
    </div>
  )
}
