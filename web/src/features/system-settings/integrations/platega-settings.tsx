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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { PasswordInput } from '@/components/password-input'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { api } from '@/lib/api'
import { formatTimestamp } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { requireServerSuccess } from '@/lib/server-error-message'

import { SettingsPageFormActions } from '../components/settings-page-context'

type Settings = {
  auto_rate: boolean
  cbr_valid: boolean
  cbr: { rate: string; date: string; checked_at: number }
  enabled: boolean
  merchant_id: string
  configured: boolean
  rate: string
  minimum: number
}

const path = '/api/option/platega'
const queryKey = ['platega-settings']

export function PlategaSettings() {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [draft, setDraft] = useState<Partial<Settings>>({})
  const [secret, setSecret] = useState('')
  const query = useQuery<Settings>({
    queryKey,
    refetchInterval: (query) => (query.state.data?.auto_rate ? 60000 : false),
    queryFn: async ({ signal }) =>
      requireServerSuccess(
        (await api.get<{ data: Settings }>(path, { signal })).data
      ).data,
  })
  const values = { ...query.data, ...draft }
  const save = useMutation({
    mutationFn: async () =>
      requireServerSuccess(
        (
          await api.post<{ data: Settings }>(path, {
            enabled: values.enabled,
            auto_rate: values.auto_rate ?? false,
            merchant_id: values.merchant_id,
            secret,
            rate: values.rate?.replace(',', '.'),
            minimum: values.minimum,
          })
        ).data
      ).data,
    onSuccess: (settings) => {
      client.setQueryData(queryKey, settings)
      setSecret('')
      setDraft({})
      void client.invalidateQueries({ queryKey: ['wallet-topup-info'] })
      toast.success(t('Platega settings saved'))
    },
    onError: (err) =>
      handleServerError(err, t('Failed to save Platega settings')),
  })
  if (!query.data) {
    return (
      <p role='status'>
        {query.isError ? t('Failed to load Platega settings') : t('Loading...')}
      </p>
    )
  }
  let rateStatus = t(
    'The rate will be checked when you enable Platega and save.'
  )
  if (values.cbr_valid && values.cbr) {
    rateStatus = t('Bank of Russia rate on {{date}} · 1 USD = {{rate}} ₽', {
      date: values.cbr.date,
      rate: values.cbr.rate,
    })
  } else if (query.data.auto_rate && query.data.enabled) {
    rateStatus = t('New payments are paused until the rate is available.')
  }
  return (
    <fieldset disabled={save.isPending} className='flex min-w-0 flex-col gap-5'>
      <SettingsPageFormActions
        onSave={() => save.mutate()}
        isSaving={save.isPending}
        saveLabel='Save Platega settings'
      />
      <div className='flex items-center justify-between gap-3'>
        <Label htmlFor='platega-enable'>
          {t('Enable Platega wallet payments')}
        </Label>
        <Switch
          id='platega-enable'
          checked={values.enabled}
          onCheckedChange={(enabled) => setDraft({ ...draft, enabled })}
        />
      </div>
      <div className='grid gap-4 md:grid-cols-2'>
        <div className='flex flex-col gap-2'>
          <Label htmlFor='platega-merchant'>{t('Merchant ID')}</Label>
          <Input
            id='platega-merchant'
            autoComplete='off'
            placeholder='UUID'
            value={values.merchant_id}
            onChange={(e) =>
              setDraft({ ...draft, merchant_id: e.target.value })
            }
          />
        </div>
        <div className='flex flex-col gap-2'>
          <Label htmlFor='platega-key'>{t('Platega API key')}</Label>
          <PasswordInput
            id='platega-key'
            autoComplete='new-password'
            placeholder={
              values.configured
                ? t('Leave blank to keep the current key')
                : 'X-Secret'
            }
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
          />
        </div>
      </div>
      <div className='flex items-center justify-between gap-3'>
        <Label htmlFor='platega-auto'>
          {t('Use the Bank of Russia USD rate')}
        </Label>
        <Switch
          id='platega-auto'
          checked={values.auto_rate ?? false}
          onCheckedChange={(auto_rate) => setDraft({ ...draft, auto_rate })}
        />
      </div>
      {values.auto_rate && (
        <p className='text-muted-foreground text-sm'>
          {t(
            'Checked hourly. After 24 hours without a successful check, new Platega payments pause. Existing orders keep their price.'
          )}
        </p>
      )}
      <div className='grid gap-4 md:grid-cols-2'>
        {values.auto_rate ? (
          <p role='status' className='text-sm'>
            {rateStatus}
            {!!values.cbr?.checked_at && (
              <span className='text-muted-foreground block'>
                {t('Last successful check · {{time}}', {
                  time: formatTimestamp(values.cbr.checked_at),
                })}
              </span>
            )}
          </p>
        ) : (
          <div className='flex flex-col gap-2'>
            <Label htmlFor='platega-rate'>
              {t('RUB per USD of wallet balance')}
            </Label>
            <Input
              id='platega-rate'
              inputMode='decimal'
              value={values.rate}
              onChange={(e) => setDraft({ ...draft, rate: e.target.value })}
            />
          </div>
        )}
        <div className='flex flex-col gap-2'>
          <Label htmlFor='platega-min'>{t('Minimum payment in RUB')}</Label>
          <Input
            id='platega-min'
            type='number'
            min={1}
            max={1000000}
            step={1}
            value={values.minimum || ''}
            onChange={(e) =>
              setDraft({ ...draft, minimum: Number(e.target.value) })
            }
          />
        </div>
      </div>
      <div className='flex flex-col gap-2'>
        <Label htmlFor='platega-url'>{t('Callback URL')}</Label>
        <Input
          id='platega-url'
          readOnly
          value={`${window.location.origin}/api/platega/webhook`}
          onFocus={(e) => e.target.select()}
        />
        <p className='text-muted-foreground text-sm'>
          {t(
            'Enter this URL in Platega under Callback URLs. Use the public HTTPS domain of your API.'
          )}
        </p>
      </div>
    </fieldset>
  )
}
