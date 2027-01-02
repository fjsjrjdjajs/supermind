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
  ChartLineUpIcon,
  TrendUpIcon,
  TrendDownIcon,
  CalculatorIcon,
  ArrowRightIcon,
  ClockIcon,
} from '@phosphor-icons/react'
import { lazy, Suspense, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import {
  InputGroup,
  InputGroupInput,
  InputGroupAddon,
} from '@/components/ui/input-group'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import {
  getPlategaKopeckLimit,
  quotePlategaUSD,
} from '@/features/wallet/lib/payment'
import { toIntlLocale } from '@/i18n/languages'
import { getCurrencyDisplay } from '@/lib/currency'
import { formatNumber } from '@/lib/format'
import { PERIOD_LABEL_KEYS } from '@/lib/time'

import type { RatePoint } from './platega-rate-chart'

const RateChart = lazy(() => import('./platega-rate-chart'))

export type RateHistory = {
  rates: RatePoint[] | null
  checked_at: number
  effective_date: string
  cached: boolean
}

function useRateFormat() {
  const { i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const price = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 4,
    maximumFractionDigits: 6,
  })
  const percent = new Intl.NumberFormat(locale, {
    style: 'percent',
    signDisplay: 'exceptZero',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
  return { locale, price, percent }
}

export function PlategaRates(props: {
  history?: RateHistory
  loading: boolean
  retry: () => void
  fallback?: { rate: string; date: string; checked_at: number }
}) {
  const { t } = useTranslation()
  const { locale, price, percent } = useRateFormat()
  const [days, setDays] = useState(30)
  const points = props.history?.rates?.slice(-days) ?? []
  const latest = points.at(-1) ?? props.fallback
  const date = props.history?.effective_date || props.fallback?.date
  const checked = props.history?.checked_at || props.fallback?.checked_at
  const prices = points.map((p) => Number(p.rate))
  const change =
    latest && prices.length > 1 ? Number(latest.rate) / prices[0] - 1 : null
  return (
    <Card className='min-w-0 gap-3 px-5 py-5'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <h2 className='text-title flex items-center gap-2 font-semibold'>
          <ChartLineUpIcon className='text-signal size-5' />
          {t('Bank of Russia · USD / RUB')}
        </h2>
        <ToggleGroup
          size='sm'
          variant='outline'
          value={[String(days)]}
          onValueChange={(v) => {
            if (v.length) setDays(Number(v[0]))
          }}
          aria-label={t('Rate history')}
        >
          {([7, 30] as const).map((d) => (
            <ToggleGroupItem key={d} value={String(d)}>
              {t(PERIOD_LABEL_KEYS[d])}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      {latest && (
        <div className='flex flex-wrap items-center gap-x-3 gap-y-1'>
          <strong className='font-mono text-3xl font-semibold tracking-tight'>
            {price.format(Number(latest.rate))} ₽
          </strong>
          {change !== null && (
            <Badge
              tone={change >= 0 ? 'success' : 'danger'}
              className='font-mono'
            >
              {change > 0 && <TrendUpIcon />}
              {change < 0 && <TrendDownIcon />}
              {percent.format(change)}
            </Badge>
          )}
          {props.history?.cached && (
            <Badge tone='warning'>{t('Cached rate')}</Badge>
          )}
          {date && (
            <span className='text-muted-foreground text-xs'>
              {t('Effective {{day}}', {
                day: new Intl.DateTimeFormat(locale, {
                  day: 'numeric',
                  month: 'long',
                  year: 'numeric',
                  timeZone: 'UTC',
                }).format(new Date(date)),
              })}
            </span>
          )}
        </div>
      )}
      {points.length > 1 ? (
        <div
          className='h-36 min-w-0'
          role='img'
          aria-label={t('USD to RUB rate history')}
        >
          <Suspense fallback={<Skeleton className='size-full' />}>
            <RateChart points={points} />
          </Suspense>
        </div>
      ) : (
        <div
          className='text-muted-foreground flex min-h-36 grow flex-col items-center justify-center gap-3 text-sm'
          role='status'
        >
          {props.loading
            ? t('Loading exchange rates…')
            : t('Rate history is unavailable')}
          {!props.loading && (
            <Button
              type='button'
              variant='outline'
              size='sm'
              onClick={props.retry}
            >
              {t('Try again')}
            </Button>
          )}
        </div>
      )}
      <div className='text-muted-foreground mt-auto flex flex-wrap items-center gap-x-5 gap-y-1 border-t pt-3 text-xs'>
        {prices.length > 0 && (
          <>
            <span>
              {t('Period low')}{' '}
              <b className='text-foreground font-mono font-medium'>
                {price.format(Math.min(...prices))} ₽
              </b>
            </span>
            <span>
              {t('Period high')}{' '}
              <b className='text-foreground font-mono font-medium'>
                {price.format(Math.max(...prices))} ₽
              </b>
            </span>
          </>
        )}
        {!!checked && (
          <span className='ms-auto flex items-center gap-1'>
            <ClockIcon className='size-3.5' />
            {t('Checked {{time}}', {
              time: new Intl.DateTimeFormat(locale, {
                day: 'numeric',
                month: 'short',
                hour: '2-digit',
                minute: '2-digit',
              }).format(checked * 1000),
            })}
          </span>
        )}
      </div>
    </Card>
  )
}

export function PlategaCalculator(props: {
  rate?: string
  reference?: string
  minimum: number
  previewOnly: boolean
  edited: boolean
}) {
  const { t } = useTranslation()
  const { locale, price, percent } = useRateFormat()
  const [input, setInput] = useState('10')
  const rate = props.rate ?? ''
  const units = getCurrencyDisplay().config.quotaPerUnit
  const quote = quotePlategaUSD(input, rate, units)
  const maximum = getPlategaKopeckLimit(rate)
  function inRange(kopecks?: number) {
    return (
      kopecks !== undefined &&
      Number.isInteger(props.minimum) &&
      props.minimum >= 1 &&
      kopecks >= props.minimum * 100 &&
      kopecks <= maximum
    )
  }
  const difference =
    props.rate && props.reference
      ? Number(props.rate) / Number(props.reference) - 1
      : null
  const money = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
  let source = t('Store rate')
  if (props.previewOnly) source = t('CBR estimate')
  else if (props.edited) source = t('Draft rate')
  let message = t('Enter a valid exchange rate')
  if (props.rate && props.minimum * 100 > maximum) {
    message = t('Invalid Platega rate or minimum')
  } else if (props.rate) {
    message = quote
      ? t('Payment must be between {{min}} and {{max}} RUB', {
          min: formatNumber(props.minimum, locale),
          max: formatNumber(maximum / 100, locale),
        })
      : t('Invalid top-up amount')
  }
  return (
    <Card className='min-w-0 gap-4 px-5 py-5'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <h2 className='text-title flex items-center gap-2 font-semibold'>
          <CalculatorIcon className='text-signal size-5' />
          {t('Top-up calculator')}
        </h2>
        <Badge tone={props.previewOnly ? 'neutral' : 'brand'}>{source}</Badge>
      </div>
      <div className='flex flex-col gap-2'>
        <Label htmlFor='platega-credit-preview'>
          {t('Wallet credit in USD')}
        </Label>
        <InputGroup>
          <InputGroupInput
            id='platega-credit-preview'
            className='font-mono'
            inputMode='decimal'
            value={input}
            onChange={(e) => setInput(e.target.value)}
          />
          <InputGroupAddon align='inline-end'>USD</InputGroupAddon>
        </InputGroup>
        <div className='grid grid-cols-4 gap-2'>
          {[5, 10, 25, 50].map((n) => (
            <Button
              type='button'
              size='sm'
              variant='outline'
              disabled={
                !inRange(quotePlategaUSD(String(n), rate, units)?.kopecks)
              }
              aria-pressed={String(n) === input}
              className='aria-pressed:border-brand aria-pressed:bg-brand-subtle aria-pressed:text-signal font-mono'
              key={n}
              onClick={() => setInput(String(n))}
            >
              ${n}
            </Button>
          ))}
        </div>
      </div>
      <div
        className='bg-muted flex flex-wrap items-center justify-between gap-2 rounded-md p-3'
        aria-live='polite'
      >
        <span className='text-muted-foreground text-ui flex items-center gap-2'>
          {t('Amount due')}
          <ArrowRightIcon className='size-4' />
        </span>
        {quote && inRange(quote.kopecks) ? (
          <strong className='font-mono text-2xl font-semibold'>
            {money.format(quote.kopecks / 100)} ₽
          </strong>
        ) : (
          <span className='text-warning-text text-xs'>{message}</span>
        )}
      </div>
      <dl className='text-muted-foreground mt-auto flex flex-col gap-1.5 text-xs'>
        <div className='flex justify-between gap-2'>
          <dt>{t('Rate used for preview')}</dt>
          <dd className='text-foreground font-mono'>
            {props.rate
              ? t('1 USD = {{rate}} ₽', {
                  rate: price.format(Number(props.rate)),
                })
              : '—'}
          </dd>
        </div>
        <div className='flex justify-between gap-2'>
          <dt>{t('Difference from CBR')}</dt>
          <dd className='text-foreground font-mono'>
            {difference === null ? '—' : percent.format(difference)}
          </dd>
        </div>
      </dl>
    </Card>
  )
}
