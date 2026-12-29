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
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { DraftNumberInput } from '@/components/draft-number-input'
import { Combobox } from '@/components/ui/combobox'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  COMMON_TIMEZONES,
  TIME_FUNCS,
} from '@/features/pricing/lib/billing-expr'
import type { VisualComparison } from '@/features/pricing/lib/billing-expression/visual'
import { toIntlLocale } from '@/i18n/languages'
import { cn } from '@/lib/utils'

const PROBE_LABELS = {
  hour: 'Hour of day',
  minute: 'Minute',
  weekday: 'Weekday',
  month: 'Month number',
  day: 'Day of month',
  p: 'Billable input tokens',
  c: 'Billable output tokens',
  len: 'Full input length',
} as const

export function BillingTimeProbeFields(props: {
  probe: VisualComparison['probe']
  timezone: string
  includeTokens?: boolean
  invalidTimezone?: boolean
  onChange: (probe: VisualComparison['probe'], timezone: string) => void
}) {
  const { t } = useTranslation()
  const probeId = useId()
  const timezoneId = useId()
  const probes: VisualComparison['probe'][] = [...TIME_FUNCS]
  if (props.includeTokens) probes.push('len', 'p', 'c')
  const isTime = (TIME_FUNCS as readonly string[]).includes(props.probe)
  const zones = COMMON_TIMEZONES.map((zone) => ({
    value: zone.value,
    label: zone.value,
  }))
  if (!zones.some((zone) => zone.value === props.timezone)) {
    zones.push({ value: props.timezone, label: props.timezone || 'UTC' })
  }
  return (
    <div
      className={cn(
        'col-span-full grid min-w-0 grid-cols-1 items-start gap-3',
        isTime && '@min-[23rem]/condition:grid-cols-2'
      )}
    >
      <Field className='min-w-0 gap-1.5'>
        <FieldLabel htmlFor={probeId}>{t('Condition input')}</FieldLabel>
        <Select
          items={probes.map((probe) => ({
            value: probe,
            label: t(PROBE_LABELS[probe]),
          }))}
          value={props.probe}
          onValueChange={(probe) =>
            probe && props.onChange(probe, props.timezone || 'UTC')
          }
        >
          <SelectTrigger id={probeId} className='w-full'>
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            {probes.map((probe) => (
              <SelectItem key={probe} value={probe}>
                {t(PROBE_LABELS[probe])}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {isTime && (
        <Field className='min-w-0 gap-1.5'>
          <FieldLabel htmlFor={timezoneId}>{t('Timezone')}</FieldLabel>
          <Combobox
            id={timezoneId}
            aria-label={t('Timezone')}
            aria-invalid={props.invalidTimezone || undefined}
            aria-describedby={
              props.invalidTimezone ? `${timezoneId}-error` : undefined
            }
            options={zones}
            value={props.timezone}
            allowCustomValue
            onValueChange={(timezone) =>
              timezone !== null && props.onChange(props.probe, timezone)
            }
            className='w-full'
          />
          {props.invalidTimezone && (
            <FieldError id={`${timezoneId}-error`} className='text-xs'>
              {t('Choose a valid IANA timezone.')}
            </FieldError>
          )}
        </Field>
      )}
    </div>
  )
}

/** String drafts keep incomplete bounds visible instead of silently changing them to zero. */
export function BillingConditionValueInput(props: {
  id?: string
  value: string
  onChange: (value: string) => void
  label?: string
  error?: string
  normalizeNumberDrafts?: boolean
  probe?: VisualComparison['probe']
}) {
  const { t, i18n } = useTranslation()
  const errorId = useId()
  const label = props.label ?? t('Condition value')
  if (props.normalizeNumberDrafts) {
    return (
      <DraftNumberInput
        id={props.id}
        aria-label={label}
        value={props.value}
        onValueChange={(value) => props.onChange(String(value))}
        className='w-full'
      />
    )
  }
  const inputProps = {
    id: props.id,
    className: 'w-full',
    'aria-label': label,
    'aria-invalid': props.error ? true : undefined,
    'aria-describedby': props.error ? errorId : undefined,
  }
  let input: ReactNode
  if (
    props.probe === 'weekday' &&
    (props.value === '' || /^[0-6]$/.test(props.value))
  ) {
    const formatter = new Intl.DateTimeFormat(
      toIntlLocale(i18n.resolvedLanguage || i18n.language),
      { weekday: 'long', timeZone: 'UTC' }
    )
    const days = Array.from({ length: 7 }, (_, day) => ({
      value: String(day),
      label: formatter.format(new Date(Date.UTC(2026, 0, 4 + day))),
    }))
    input = (
      <Select
        items={days}
        value={props.value}
        onValueChange={(value) => value !== null && props.onChange(value)}
      >
        <SelectTrigger {...inputProps}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false}>
          {days.map((day) => (
            <SelectItem key={day.value} value={day.value}>
              {day.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    )
  } else {
    input = (
      <Input
        {...inputProps}
        type='text'
        inputMode='numeric'
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
      />
    )
  }
  return (
    <>
      {input}
      <FieldError id={errorId} className='col-span-full text-xs'>
        {props.error}
      </FieldError>
    </>
  )
}

export function BillingTimeRangeFields(props: {
  start: string
  end: string
  startOperator?: ReactNode
  endOperator?: ReactNode
  startError?: string
  endError?: string
  normalizeNumberDrafts?: boolean
  probe?: VisualComparison['probe']
  onChange: (start: string, end: string) => void
}) {
  const { t } = useTranslation()
  const startId = useId()
  const endId = useId()
  const startLabel = props.probe === 'weekday' ? t('Start weekday') : t('Start')
  const endLabel = props.probe === 'weekday' ? t('End weekday') : t('End')
  return (
    <div className='col-span-full grid min-w-0 grid-cols-1 items-start gap-3 @min-[29rem]/condition:grid-cols-2'>
      <Field className='min-w-0 gap-1.5'>
        <FieldLabel htmlFor={startId}>{startLabel}</FieldLabel>
        <div
          className={cn(
            'grid min-w-0 gap-2',
            props.startOperator && 'grid-cols-[4.25rem_minmax(0,1fr)]'
          )}
        >
          {props.startOperator}
          <BillingConditionValueInput
            id={startId}
            label={startLabel}
            probe={props.probe}
            normalizeNumberDrafts={props.normalizeNumberDrafts}
            error={props.startError}
            value={props.start}
            onChange={(start) => props.onChange(start, props.end)}
          />
        </div>
      </Field>
      <Field className='min-w-0 gap-1.5'>
        <FieldLabel htmlFor={endId}>{endLabel}</FieldLabel>
        <div
          className={cn(
            'grid min-w-0 gap-2',
            props.endOperator && 'grid-cols-[4.25rem_minmax(0,1fr)]'
          )}
        >
          {props.endOperator}
          <BillingConditionValueInput
            id={endId}
            label={endLabel}
            probe={props.probe}
            normalizeNumberDrafts={props.normalizeNumberDrafts}
            error={props.endError}
            value={props.end}
            onChange={(end) => props.onChange(props.start, end)}
          />
        </div>
      </Field>
    </div>
  )
}
