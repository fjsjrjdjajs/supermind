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
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { selfQueryOptions } from '@/hooks/use-self-query'
import { toIntlLocale } from '@/i18n/languages'
import { api } from '@/lib/api'
import { getCurrencyDisplay } from '@/lib/currency'
import {
  formatNumber,
  formatWalletAmount,
  MAX_WALLET_OPERATION_USD,
} from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import {
  getServerErrorSources,
  requireServerSuccess,
} from '@/lib/server-error-message'

import { formatOrderPayment, getStatusConfig } from '../lib/billing'
import {
  estimatePlategaQuota,
  getPlategaKopeckLimit,
  getPlategaUSDPrice,
  MAX_PLATEGA_RUB,
  quotePlategaUSD,
} from '../lib/payment'
import type { TopupInfo, TopupStatus } from '../types'

type Settings = NonNullable<TopupInfo['platega']>

export function PlategaPayment({ settings }: { settings: Settings }) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const client = useQueryClient()
  const previous = useRef<{ key: string; id: string } | null>(null)
  const units = getCurrencyDisplay().config.quotaPerUnit
  const maximumKopecks = Math.min(
    settings.maximum_kopecks ?? settings.maximum * 100,
    getPlategaKopeckLimit(settings.rate)
  )
  const maximumRubles = Math.min(
    settings.maximum,
    Math.floor(maximumKopecks / 100)
  )
  const [usd, setUSD] = useState(() => {
    if (!settings.usd_checkout) return false
    const suggested = quotePlategaUSD('10', settings.rate, units)
    return (
      suggested !== null &&
      suggested.kopecks >= settings.minimum * 100 &&
      suggested.kopecks <= maximumKopecks
    )
  })
  const [value, setValue] = useState(usd ? '10' : String(settings.minimum))
  const quote = usd ? quotePlategaUSD(value, settings.rate, units) : null
  const rubles = Number(value)
  const kopecks = usd
    ? (quote ?? getPlategaUSDPrice(value, settings.rate))?.kopecks
    : rubles * 100
  const limit = usd ? maximumKopecks : maximumRubles * 100
  const inRange =
    kopecks !== undefined &&
    Number.isSafeInteger(kopecks) &&
    kopecks >= settings.minimum * 100 &&
    kopecks <= limit
  let quota: number | null = null
  if (inRange) {
    if (usd) {
      quota = quote?.quota ?? null
    } else if (/^\d+$/.test(value)) {
      quota = estimatePlategaQuota(rubles, settings.rate, units)
    }
  }
  const range = t('Payment must be between {{min}} and {{max}} RUB', {
    min: formatNumber(settings.minimum, locale),
    max: formatNumber(limit / 100, locale),
  })
  let hint = t('Invalid top-up amount')
  if (quota !== null) {
    hint = t('Estimated wallet credit {{credit}}', {
      credit: formatWalletAmount(quota, locale),
    })
  } else if (
    usd &&
    maximumKopecks < MAX_PLATEGA_RUB * 100 &&
    Number(value.replace(',', '.')) > MAX_WALLET_OPERATION_USD
  ) {
    hint = t('The maximum amount per operation is {{amount}}.', {
      amount: `${formatNumber(MAX_WALLET_OPERATION_USD, locale)} USD`,
    })
  } else if (kopecks !== undefined && kopecks > limit) {
    hint = t('The maximum amount per operation is {{amount}}.', {
      amount: `${formatNumber(limit / 100, locale)} ₽`,
    })
  } else if (usd && kopecks !== undefined && kopecks < settings.minimum * 100) {
    hint = t('Minimum {{amount}}', {
      amount: `${formatNumber(settings.minimum, locale)} ₽`,
    })
  } else if (!usd) {
    hint = t('Enter whole rubles from {{min}} to {{max}}', {
      min: formatNumber(settings.minimum, locale),
      max: formatNumber(maximumRubles, locale),
    })
  }
  const pay = useMutation({
    retry: false,
    mutationFn: async () => {
      if (quota === null || (usd && !quote)) {
        throw new Error(t('Invalid top-up amount'))
      }
      const amount = quote
        ? { usd_cents: quote.cents, expected_kopecks: quote.kopecks }
        : { rubles }
      const key = JSON.stringify([amount, settings.rate])
      if (previous.current?.key !== key) {
        previous.current = { key, id: crypto.randomUUID() }
      }
      const result = requireServerSuccess(
        (
          await api.post<{ data: { checkout_url: string } }>(
            '/api/user/platega/pay',
            { ...amount, rate: settings.rate, request_id: previous.current.id }
          )
        ).data
      )
      const target = new URL(result.data.checkout_url)
      if (target.protocol !== 'https:' || target.username || target.password) {
        throw new Error(t('Invalid payment link'))
      }
      window.location.assign(target.href)
    },
    onError: (err) => {
      if (
        getServerErrorSources(err).some(
          (source) => source.code === 'PLATEGA_NEW_ORDER_REQUIRED'
        )
      ) {
        previous.current = null
      }
      void client.invalidateQueries({ queryKey: ['wallet-topup-info'] })
      handleServerError(
        err,
        t('Could not create the Platega payment link. Try again')
      )
    },
  })
  return (
    <div className='grid min-w-0 gap-4 @2xl/funds:grid-cols-[minmax(0,1.3fr)_minmax(16rem,1fr)] @2xl/funds:gap-6'>
      <div className='flex min-w-0 flex-col justify-center gap-2.5'>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <Label htmlFor='platega-amount'>
            {usd ? t('Wallet credit in USD') : t('Platega payment in RUB')}
          </Label>
          {settings.usd_checkout && (
            <ToggleGroup
              variant='outline'
              size='sm'
              aria-label={t('Currency')}
              disabled={pay.isPending}
              value={[usd ? 'USD' : 'RUB']}
              onValueChange={([next]) => {
                if (!next) return
                setValue(next === 'USD' ? '10' : String(settings.minimum))
                setUSD(next === 'USD')
              }}
            >
              <ToggleGroupItem
                value='USD'
                aria-label={t('Enter credit in USD')}
              >
                USD
              </ToggleGroupItem>
              <ToggleGroupItem
                value='RUB'
                aria-label={t('Enter payment in RUB')}
              >
                RUB
              </ToggleGroupItem>
            </ToggleGroup>
          )}
        </div>
        <Input
          id='platega-amount'
          className='w-full font-mono'
          type={usd ? 'text' : 'number'}
          inputMode={usd ? 'decimal' : 'numeric'}
          min={usd ? undefined : settings.minimum}
          max={usd ? undefined : maximumRubles}
          step={usd ? undefined : 1}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-invalid={quota === null}
          aria-describedby='platega-credit platega-range'
          disabled={pay.isPending}
        />
        <div
          id='platega-range'
          className='text-muted-foreground flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs'
        >
          <span>{range}</span>{' '}
          <span className='font-mono tabular-nums'>
            {t('1 USD = {{rate}} ₽', {
              rate: new Intl.NumberFormat(locale, {
                maximumFractionDigits: 6,
              }).format(Number(settings.rate)),
            })}
          </span>
        </div>
      </div>
      <div className='bg-muted flex min-w-0 flex-col justify-center gap-2 rounded-md p-3'>
        <div
          className='flex flex-wrap items-center justify-between gap-x-3 gap-y-1'
          aria-live='polite'
        >
          <span className='text-muted-foreground text-ui'>
            {t('Amount due')}
          </span>
          <strong className='font-mono text-xl font-semibold tabular-nums'>
            {quota !== null && kopecks !== undefined
              ? formatOrderPayment(kopecks / 100, 'RUB', locale)
              : '—'}
          </strong>
        </div>
        <p
          id='platega-credit'
          aria-live='polite'
          className={
            quota === null
              ? 'text-destructive text-xs wrap-anywhere'
              : 'text-muted-foreground text-xs wrap-anywhere'
          }
        >
          {hint}
        </p>
        <Button
          className='w-full'
          type='button'
          onClick={() => pay.mutate()}
          disabled={quota === null || pay.isPending}
        >
          {t('Pay with Platega')}
        </Button>
      </div>
    </div>
  )
}

export function PlategaCheck({
  trade,
  refresh,
}: {
  trade: string
  refresh: () => void
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const check = useMutation({
    mutationFn: async () =>
      requireServerSuccess(
        (
          await api.post<{ data: { status: TopupStatus } }>(
            '/api/user/platega/check',
            { trade_no: trade }
          )
        ).data
      ).data.status,
    onSuccess: (status) => {
      toast.info(t(getStatusConfig(status).label))
      refresh()
      void client.invalidateQueries({ queryKey: selfQueryOptions.queryKey })
    },
    onError: (err) =>
      handleServerError(err, t('Could not verify Platega payment')),
  })
  return (
    <Button
      type='button'
      size='sm'
      variant='outline'
      disabled={check.isPending}
      onClick={() => check.mutate()}
    >
      {t('Check payment')}
    </Button>
  )
}
