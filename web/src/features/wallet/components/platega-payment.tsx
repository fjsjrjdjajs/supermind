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
import { requireServerSuccess } from '@/lib/server-error-message'

import { getStatusConfig } from '../lib/billing'
import {
  estimatePlategaQuota,
  getPlategaKopeckLimit,
  quotePlategaUSD,
} from '../lib/payment'
import type { TopupInfo, TopupStatus } from '../types'

type Settings = NonNullable<TopupInfo['platega']>

export function PlategaPayment({ settings }: { settings: Settings }) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const client = useQueryClient()
  const [usd, setUSD] = useState(Boolean(settings.usd_checkout))
  const [value, setValue] = useState(usd ? '10' : String(settings.minimum))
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
  const quote = usd ? quotePlategaUSD(value, settings.rate, units) : null
  const rubles = Number(value)
  const kopecks = usd ? quote?.kopecks : rubles * 100
  const inRange =
    kopecks !== undefined &&
    Number.isSafeInteger(kopecks) &&
    kopecks >= settings.minimum * 100 &&
    kopecks <= (usd ? maximumKopecks : maximumRubles * 100)
  let quota: number | null = null
  if (inRange) {
    if (usd) {
      quota = quote?.quota ?? null
    } else if (/^\d+$/.test(value)) {
      quota = estimatePlategaQuota(rubles, settings.rate, units)
    }
  }
  const overLimit = usd
    ? Number(value.replace(',', '.')) > MAX_WALLET_OPERATION_USD
    : rubles > maximumRubles
  let hint = t('Invalid top-up amount')
  if (overLimit) {
    quota = null
    hint = t('The maximum amount per operation is {{amount}}.', {
      amount: usd
        ? `${formatNumber(MAX_WALLET_OPERATION_USD, locale)} USD`
        : `${formatNumber(maximumRubles, locale)} ₽`,
    })
  } else if (quota !== null && kopecks !== undefined) {
    const credit = formatWalletAmount(quota, locale)
    hint = usd
      ? t('Wallet credit {{credit}} · Pay {{amount}} ₽', {
          credit,
          amount: formatNumber(kopecks / 100),
        })
      : t('Estimated wallet credit {{credit}}', { credit })
  } else if (!usd) {
    hint = t('Enter whole rubles from {{min}} to {{max}}', {
      min: settings.minimum,
      max: maximumRubles,
    })
  } else if (quote) {
    hint = t('Payment must be between {{min}} and {{max}} RUB', {
      min: settings.minimum,
      max: formatNumber(maximumKopecks / 100, locale),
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
      void client.invalidateQueries({ queryKey: ['wallet-topup-info'] })
      handleServerError(
        err,
        t('Could not create the Platega payment link. Try again')
      )
    },
  })
  return (
    <div className='flex flex-col gap-2.5'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <Label htmlFor='platega-amount'>
          {usd ? t('Wallet credit in USD') : t('Platega payment in RUB')}
        </Label>
        {settings.usd_checkout && (
          <Button
            type='button'
            variant='link'
            size='sm'
            disabled={pay.isPending}
            onClick={() => {
              setValue(usd ? String(settings.minimum) : '10')
              setUSD(!usd)
            }}
          >
            {usd ? t('Enter payment in RUB') : t('Enter credit in USD')}
          </Button>
        )}
      </div>
      <div className='flex flex-wrap gap-2'>
        <Input
          id='platega-amount'
          className='min-w-32 flex-1'
          type={usd ? 'text' : 'number'}
          inputMode={usd ? 'decimal' : 'numeric'}
          min={usd ? undefined : settings.minimum}
          max={usd ? undefined : maximumRubles}
          step={usd ? undefined : 1}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-invalid={quota === null}
          aria-describedby='platega-credit'
          disabled={pay.isPending}
        />
        <Button
          type='button'
          onClick={() => pay.mutate()}
          disabled={quota === null || pay.isPending}
        >
          {t('Pay with Platega')}
        </Button>
      </div>
      <p
        id='platega-credit'
        aria-live='polite'
        className={
          quota === null
            ? 'text-destructive text-sm wrap-anywhere'
            : 'text-muted-foreground text-sm wrap-anywhere'
        }
      >
        {hint}
        {' · '}
        {t('1 USD = {{rate}} ₽', { rate: settings.rate })}
      </p>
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
