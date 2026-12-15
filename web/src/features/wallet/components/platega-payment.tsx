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
import { api } from '@/lib/api'
import { formatQuotaWithCurrency, getCurrencyDisplay } from '@/lib/currency'
import { handleServerError } from '@/lib/handle-server-error'
import { requireServerSuccess } from '@/lib/server-error-message'

import { getStatusConfig } from '../lib/billing'
import { estimatePlategaQuota } from '../lib/payment'
import type { TopupInfo, TopupStatus } from '../types'

type Settings = NonNullable<TopupInfo['platega']>

export function PlategaPayment({ settings }: { settings: Settings }) {
  const { t } = useTranslation()
  const [value, setValue] = useState(String(settings.minimum))
  const previous = useRef<{
    rubles: number
    rate: string
    request_id: string
  } | null>(null)
  const rubles = Number(value)
  const inRange =
    /^\d+$/.test(value) &&
    Number.isSafeInteger(rubles) &&
    rubles >= settings.minimum &&
    rubles <= settings.maximum
  const quota = inRange
    ? estimatePlategaQuota(
        rubles,
        settings.rate,
        getCurrencyDisplay().config.quotaPerUnit
      )
    : null
  let hint = t('Invalid top-up amount')
  if (!inRange) {
    hint = t('Enter whole rubles from {{min}} to {{max}}', {
      min: settings.minimum,
      max: settings.maximum,
    })
  } else if (quota !== null) {
    hint = t('Estimated wallet credit {{credit}}', {
      credit: formatQuotaWithCurrency(quota, { abbreviate: false }),
    })
  }
  const pay = useMutation({
    retry: false,
    mutationFn: async () => {
      if (
        previous.current?.rubles !== rubles ||
        previous.current.rate !== settings.rate
      ) {
        previous.current = {
          rubles,
          rate: settings.rate,
          request_id: crypto.randomUUID(),
        }
      }
      const result = requireServerSuccess(
        (
          await api.post<{ data: { checkout_url: string } }>(
            '/api/user/platega/pay',
            previous.current
          )
        ).data
      )
      const target = new URL(result.data.checkout_url)
      if (target.protocol !== 'https:' || target.username || target.password) {
        throw new Error(t('Invalid payment link'))
      }
      window.location.assign(target.href)
    },
    onError: (err) =>
      handleServerError(
        err,
        t('Could not create the Platega payment link. Try again')
      ),
  })
  return (
    <div className='flex flex-col gap-2.5'>
      <Label htmlFor='platega-rubles'>{t('Platega payment in RUB')}</Label>
      <div className='flex flex-wrap gap-2'>
        <Input
          id='platega-rubles'
          className='min-w-32 flex-1'
          type='number'
          inputMode='numeric'
          min={settings.minimum}
          max={settings.maximum}
          step={1}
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
        className='text-muted-foreground text-sm'
      >
        {hint}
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
