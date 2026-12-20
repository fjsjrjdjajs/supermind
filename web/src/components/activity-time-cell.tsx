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
  CalendarPlusIcon,
  ClockCounterClockwiseIcon,
} from '@phosphor-icons/react'
import { useTranslation } from 'react-i18next'

import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { toIntlLocale } from '@/i18n/languages'
import {
  formatTimestampRelative,
  formatTimestampToDate,
  isJustNow,
} from '@/lib/format'
import { cn } from '@/lib/utils'

interface TimestampCellProps {
  timestamp: number
  now?: number
  format?: 'relative' | 'absolute'
  locale?: string
  short?: boolean
  justNowLabel: string
  className?: string
}

export function TimestampCell(props: TimestampCellProps) {
  if (!props.timestamp || props.timestamp === -1) {
    return <span className='text-muted-foreground'>-</span>
  }

  const timestampMs = props.timestamp * 1000
  const absoluteTime = formatTimestampToDate(props.timestamp)
  if (props.format === 'absolute') {
    const [date, time] = absoluteTime.split(' ')
    return (
      <time
        dateTime={new Date(timestampMs).toISOString()}
        className={cn(
          'block whitespace-nowrap tabular-nums @max-[54rem]/table:flex @max-[54rem]/table:flex-col',
          props.className
        )}
      >
        <span>{date}</span> <span>{time}</span>
      </time>
    )
  }

  const now = props.now ?? Date.now()
  const relativeTime = isJustNow(timestampMs, now)
    ? props.justNowLabel
    : formatTimestampRelative(
        props.timestamp,
        'seconds',
        props.locale,
        props.short ? 'short' : 'long',
        now
      )
  const [relativePrefix, relativeNumber, relativeSuffix] = relativeTime.split(
    /(\p{Number}+(?:[.,\u00a0\u202f]\p{Number}+)*)/u
  )

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <time
            dateTime={new Date(timestampMs).toISOString()}
            tabIndex={0}
            className={cn('block truncate', props.className)}
          />
        }
      >
        {relativePrefix}
        {relativeNumber && (
          <span className='tabular-nums'>{relativeNumber}</span>
        )}
        {relativeSuffix}
        {/* The tooltip is visual only; a screen reader gets the date here. */}
        <span className='sr-only'>, {absoluteTime}</span>
      </TooltipTrigger>
      <TooltipContent>
        <span className='tabular-nums'>{absoluteTime}</span>
      </TooltipContent>
    </Tooltip>
  )
}

// Only compact the labels inside a narrow table. Cards and wide tables
// keep the words, and both layouts expose the same names to screen readers.
function ActivityLabel({
  label,
  created,
}: {
  label: string
  created?: boolean
}) {
  const Icon = created ? CalendarPlusIcon : ClockCounterClockwiseIcon
  return (
    <Tooltip>
      <TooltipTrigger
        render={<span tabIndex={0} />}
        className='text-muted-foreground flex min-h-6 items-center rounded-md @max-[86rem]/table:justify-center'
      >
        <span className='@max-[86rem]/table:sr-only'>{label}</span>
        <Icon className='hidden size-3.5 @max-[86rem]/table:block' />
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

export function ActivityTimeCell(props: {
  createdAt: number
  lastAt: number
  lastLabel: string
  lastClassName?: string
  now?: number
  format?: 'relative' | 'absolute'
  layout?: 'rows' | 'columns'
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  // Activity can arrive between table clock ticks. Each event has already
  // happened, unlike an expiry displayed by TimestampCell on its own.
  const now = props.now ?? Date.now()

  return (
    <div
      data-table-text='secondary'
      className={cn(
        'grid min-w-0 gap-y-1 text-xs font-normal',
        props.layout === 'columns'
          ? 'grid-flow-col grid-cols-2 grid-rows-[auto_1fr] items-start gap-x-3'
          : 'grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 gap-y-0 in-data-[slot=table-cell]:grid-cols-[max-content_max-content]'
      )}
    >
      <ActivityLabel created label={t('Created')} />
      <TimestampCell
        timestamp={props.createdAt}
        now={Math.max(now, props.createdAt * 1000)}
        format={props.format}
        short={props.layout !== 'columns'}
        locale={locale}
        justNowLabel={t('Just now')}
        className={cn(
          'text-muted-foreground',
          props.layout === 'columns' && 'whitespace-normal'
        )}
      />
      <ActivityLabel label={props.lastLabel} />
      <TimestampCell
        timestamp={props.lastAt}
        now={Math.max(now, props.lastAt * 1000)}
        format={props.format}
        short={props.layout !== 'columns'}
        locale={locale}
        justNowLabel={t('Just now')}
        className={cn(
          props.lastClassName ?? 'text-muted-foreground',
          props.layout === 'columns' && 'whitespace-normal'
        )}
      />
    </div>
  )
}
