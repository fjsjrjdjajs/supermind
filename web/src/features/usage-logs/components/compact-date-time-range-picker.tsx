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
import { CalendarDotsIcon } from '@phosphor-icons/react'
import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { FieldError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { toIntlLocale } from '@/i18n/languages'
import dayjs from '@/lib/dayjs'
import { formatUptime } from '@/lib/format'
import { PERIOD_LABEL_KEYS } from '@/lib/time'
import { cn } from '@/lib/utils'

interface CompactDateTimeRangePickerProps {
  start?: Date
  end?: Date
  onChange: (range: { start?: Date; end?: Date }) => void
  className?: string
}

function toInputValue(date?: Date): string {
  return date ? dayjs(date).format('YYYY-MM-DDTHH:mm:ss') : ''
}

// A repeated local time can have two UTC offsets. Date's local setters
// choose the earlier occurrence; the following day's offset yields the
// later candidate, including zones that move by less than an hour.
function repeatedLocalTimes(date?: Date): Date[] {
  if (!date) return []
  const early = new Date(date)
  early.setHours(date.getHours())
  const tomorrow = new Date(early)
  tomorrow.setDate(early.getDate() + 1)
  const shift = tomorrow.getTimezoneOffset() - early.getTimezoneOffset()
  if (shift <= 0) return []
  const late = new Date(early.getTime() + shift * 60_000)
  return toInputValue(late) === toInputValue(early) ? [early, late] : []
}

function displayTime(date?: Date): string {
  if (!date) return '-'
  const format = repeatedLocalTimes(date).length
    ? 'YYYY-MM-DD HH:mm:ss [UTC]Z'
    : 'YYYY-MM-DD HH:mm:ss'
  return dayjs(date).format(format)
}

function LocalTimeField(props: {
  label: string
  offsetLabel: string
  errorId?: string
  date?: Date
  onChange: (date?: Date) => void
}) {
  const choices = repeatedLocalTimes(props.date)
  return (
    <div className='min-w-0 space-y-1.5'>
      <div className='text-muted-foreground text-xs'>{props.label}</div>
      <Input
        type='datetime-local'
        step={1}
        value={toInputValue(props.date)}
        aria-label={props.label}
        aria-invalid={props.errorId ? true : undefined}
        aria-describedby={props.errorId}
        onChange={(event) => {
          const value = new Date(event.target.value)
          if (Number.isNaN(value.getTime())) {
            props.onChange(undefined)
            return
          }
          const matchingOffset = repeatedLocalTimes(value).find(
            (time) =>
              time.getTimezoneOffset() === props.date?.getTimezoneOffset()
          )
          props.onChange(matchingOffset ?? value)
        }}
        className='h-8 text-sm leading-5 tabular-nums'
      />
      {choices.length > 0 && (
        <NativeSelect
          size='sm'
          aria-label={props.offsetLabel}
          aria-invalid={props.errorId ? true : undefined}
          aria-describedby={props.errorId}
          value={props.date?.getTime()}
          onChange={(event) =>
            props.onChange(new Date(Number(event.target.value)))
          }
        >
          {choices.map((time) => (
            <NativeSelectOption key={time.getTime()} value={time.getTime()}>
              {dayjs(time).format('[UTC]Z')}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      )}
    </div>
  )
}

export function CompactDateTimeRangePicker({
  start,
  end,
  onChange,
  className,
}: CompactDateTimeRangePickerProps) {
  const { t, i18n } = useTranslation()
  const [open, setOpen] = useState(false)
  const [draftStart, setDraftStart] = useState(start)
  const [draftEnd, setDraftEnd] = useState(end)
  const rangeErrorId = useId()
  const reversedRange = !!draftStart && !!draftEnd && draftEnd < draftStart

  const exactRange = useMemo(() => {
    if (!start && !end) return undefined
    return `${displayTime(start)} ~ ${displayTime(end)}`
  }, [end, start])

  const summary = useMemo(() => {
    if (
      (!start && !end) ||
      Number.isNaN(start?.getTime()) ||
      Number.isNaN(end?.getTime())
    ) {
      return t('Date Range')
    }
    const locale = toIntlLocale(i18n.language)
    const dates = new Intl.DateTimeFormat(locale, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    })
    if (!start) return t('Until {{date}}', { date: dates.format(end) })
    if (!end) return t('From {{date}}', { date: dates.format(start) })

    if (start.toDateString() === end.toDateString()) {
      const date = dates.format(start)
      const from = dayjs(start)
      const until = dayjs(end)
      if (
        from.valueOf() === from.startOf('day').valueOf() &&
        until.unix() === until.endOf('day').unix()
      ) {
        return date
      }
      // Across a clock change, local times alone can suggest a negative
      // duration. The picker and the full description retain both offsets.
      if (
        end > start &&
        start.getTimezoneOffset() !== end.getTimezoneOffset()
      ) {
        return `${date} · ${formatUptime(until.diff(from, 'second'), locale, 'second')}`
      }
      return `${date} · ${from.format('HH:mm')}–${until.format('HH:mm')}`
    }
    if (end < start) return `${dates.format(start)} – ${dates.format(end)}`
    return dates.formatRange(start, end)
  }, [start, end, i18n.language, t])

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      setDraftStart(start)
      setDraftEnd(end)
    }
    setOpen(nextOpen)
  }

  const applyDraft = () => {
    if (reversedRange) return
    onChange({
      start: draftStart,
      end: draftEnd,
    })
    setOpen(false)
  }

  const applyPreset = (kind: 'today' | '7d' | 'week' | '30d' | 'month') => {
    const now = dayjs()
    const presets = {
      today: {
        start: now.startOf('day').toDate(),
        end: now.endOf('day').toDate(),
      },
      '7d': {
        start: now.subtract(6, 'day').startOf('day').toDate(),
        end: now.endOf('day').toDate(),
      },
      week: {
        start: now.startOf('week').toDate(),
        end: now.endOf('week').toDate(),
      },
      '30d': {
        start: now.subtract(29, 'day').startOf('day').toDate(),
        end: now.endOf('day').toDate(),
      },
      month: {
        start: now.startOf('month').toDate(),
        end: now.endOf('month').toDate(),
      },
    }
    const range = presets[kind]
    onChange(range)
    setOpen(false)
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger
        render={
          <Button
            type='button'
            variant='outline'
            title={exactRange}
            className={cn(
              'w-full min-w-0 gap-2 px-2.5 text-xs font-normal tabular-nums md:justify-start',
              !start && !end && 'text-muted-foreground',
              className
            )}
          />
        }
      >
        <CalendarDotsIcon className='text-muted-foreground size-4 shrink-0' />
        <span className='truncate'>{summary}</span>
      </PopoverTrigger>
      <PopoverContent
        aria-label={t('Date Range')}
        align='start'
        className='w-[min(520px,calc(100vw-2rem))] p-3'
      >
        <div className='min-w-0 space-y-3'>
          <div className='grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:items-end'>
            <LocalTimeField
              label={t('Start Time')}
              offsetLabel={t('Start time UTC offset')}
              date={draftStart}
              onChange={setDraftStart}
            />
            <span className='text-muted-foreground hidden pb-2 text-xs sm:block'>
              ~
            </span>
            <LocalTimeField
              label={t('End Time')}
              offsetLabel={t('End time UTC offset')}
              date={draftEnd}
              errorId={reversedRange ? rangeErrorId : undefined}
              onChange={setDraftEnd}
            />
          </div>

          {reversedRange && (
            <FieldError id={rangeErrorId}>
              {t('End time cannot be earlier than start time')}
            </FieldError>
          )}

          <div className='grid grid-cols-2 gap-1.5 sm:flex sm:flex-wrap max-sm:[&>button:last-child]:col-span-full'>
            <Button
              type='button'
              variant='secondary'
              size='sm'
              className='h-7 flex-1 px-2 text-xs'
              onClick={() => applyPreset('today')}
            >
              {t('Today')}
            </Button>
            <Button
              type='button'
              variant='secondary'
              size='sm'
              className='h-7 flex-1 px-2 text-xs'
              onClick={() => applyPreset('7d')}
            >
              {t(PERIOD_LABEL_KEYS[7])}
            </Button>
            <Button
              type='button'
              variant='secondary'
              size='sm'
              className='h-7 flex-1 px-2 text-xs'
              onClick={() => applyPreset('week')}
            >
              {t('This week')}
            </Button>
            <Button
              type='button'
              variant='secondary'
              size='sm'
              className='h-7 flex-1 px-2 text-xs'
              onClick={() => applyPreset('30d')}
            >
              {t(PERIOD_LABEL_KEYS[30])}
            </Button>
            <Button
              type='button'
              variant='secondary'
              size='sm'
              className='h-7 flex-1 px-2 text-xs'
              onClick={() => applyPreset('month')}
            >
              {t('Current month')}
            </Button>
          </div>

          <div className='flex justify-end'>
            <Button
              size='sm'
              className='h-8 max-sm:w-full'
              disabled={reversedRange}
              onClick={applyDraft}
            >
              {t('Apply')}
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
