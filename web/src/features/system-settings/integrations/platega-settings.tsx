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
  PlugsConnectedIcon,
  SlidersHorizontalIcon,
  WarningCircleIcon,
  CheckCircleIcon,
} from '@phosphor-icons/react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { PasswordInput } from '@/components/password-input'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { FieldDescription, FieldError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { formatOrderPayment } from '@/features/wallet/lib/billing'
import {
  getPlategaKopeckLimit,
  MAX_PLATEGA_RUB,
} from '@/features/wallet/lib/payment'
import { toIntlLocale } from '@/i18n/languages'
import { api } from '@/lib/api'
import { resolveApiAddress } from '@/lib/api-address'
import { formatNumber, formatTimestamp } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { requireServerSuccess } from '@/lib/server-error-message'
import { trimUnicodeSpace } from '@/lib/text-length'
import { cn } from '@/lib/utils'

import { SettingsPageFormActions } from '../components/settings-page-context'
import { isValidTaskPublicAddress } from '../general/task-public-address'
import {
  PlategaCalculator,
  PlategaRates,
  type RateHistory,
} from './platega-rates'

type Settings = {
  server_address?: string
  return_url_valid?: boolean
  checkout_available?: boolean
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
const storeFieldClassName =
  'grid min-w-0 gap-2 @xl/settings:row-span-2 @xl/settings:grid-rows-subgrid'

export function PlategaSettings(props: {
  active: boolean
  onDirtyChange: (dirty: boolean) => void
}) {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const [draft, setDraft] = useState<Partial<Settings>>({})
  const [keyDraft, setKeyDraft] = useState<{
    merchantId: string
    value: string
  } | null>(null)
  const query = useQuery<Settings>({
    queryKey,
    enabled: props.active,
    refetchInterval: (query) => (query.state.data?.auto_rate ? 60000 : false),
    queryFn: async ({ signal }) =>
      requireServerSuccess(
        (await api.get<{ data: Settings }>(path, { signal })).data
      ).data,
  })
  const history = useQuery<RateHistory>({
    queryKey: ['platega-rate-history'],
    enabled: props.active,
    staleTime: 60000,
    refetchInterval: (q) =>
      q.state.data?.rates?.length && !q.state.data.cached ? 300000 : 60000,
    retry: false,
    queryFn: async ({ signal }) =>
      requireServerSuccess(
        (await api.get<{ data: RateHistory }>(`${path}?view=rates`, { signal }))
          .data
      ).data,
  })
  const saved = query.data
  useEffect(() => {
    if (!saved) return
    // Once a refresh confirms a field, later server edits should reach it.
    setDraft((current) => {
      const entries = Object.entries(current)
      const pending = entries.filter(
        ([key, value]) => value !== saved[key as keyof Settings]
      )
      return pending.length === entries.length
        ? current
        : Object.fromEntries(pending)
    })
  }, [saved])
  const values = { ...saved, ...draft }
  const merchantId = trimUnicodeSpace(values.merchant_id ?? '').toLowerCase()
  const keyConflict = keyDraft !== null && keyDraft.merchantId !== merchantId
  // A field changed back to its saved value must follow later server updates,
  // even when a different field in this tab is still being edited.
  function edit<K extends keyof Settings>(key: K, value: Settings[K]) {
    setDraft((previous) => {
      const next = { ...previous }
      if (value === query.data?.[key]) delete next[key]
      else next[key] = value
      return next
    })
  }
  const save = useMutation({
    mutationFn: async () =>
      requireServerSuccess(
        (
          await api.post<{ data: Settings }>(path, {
            enabled: values.enabled,
            auto_rate: values.auto_rate ?? false,
            merchant_id: keyDraft?.merchantId ?? values.merchant_id,
            secret: keyDraft?.value ?? '',
            rate: values.rate?.replace(',', '.'),
            minimum: values.minimum,
          })
        ).data
      ).data,
    onSuccess: async (settings) => {
      // Reopening this tab can start a refresh while a save is in flight.
      // Its older response must not overwrite the confirmed settings.
      await client.cancelQueries({ queryKey, exact: true })
      client.setQueryData(queryKey, settings)
      setKeyDraft(null)
      setDraft({})
      void client.invalidateQueries({ queryKey: ['wallet-topup-info'] })
      toast.success(t('Platega settings saved'))
    },
    onError: (err) =>
      handleServerError(err, t('Failed to save Platega settings')),
  })
  const dirty =
    keyDraft !== null ||
    (Object.keys(draft) as (keyof Settings)[]).some(
      (key) => draft[key] !== query.data?.[key]
    )
  const { onDirtyChange } = props
  useEffect(() => {
    onDirtyChange(dirty)
  }, [dirty, onDirtyChange])

  // Keep the draft in this tab only. Unmount its fields and Save action while
  // another gateway is visible so the key is masked again on return.
  if (!props.active) return null
  if (!query.data) {
    return (
      <p role='status'>
        {query.isError ? t('Failed to load Platega settings') : t('Loading...')}
      </p>
    )
  }
  const hasSavedKey =
    !keyConflict && values.configured && merchantId === query.data.merchant_id
  const reference =
    history.data?.rates?.at(-1)?.rate ||
    (values.cbr_valid ? values.cbr?.rate : undefined)
  const manual = values.rate?.trim().replace(',', '.')
  const validRate =
    manual && /^\d{1,6}(\.\d{1,6})?$/.test(manual) && Number(manual) > 0
      ? manual
      : undefined
  const activeAuto = query.data.enabled && query.data.auto_rate
  const ratePaused = activeAuto && !query.data.cbr_valid
  // A chart preview can be stale. Use only a valid official quote or the
  // actual manual rate here. The server checks again when saving.
  const rateForLimit = values.auto_rate
    ? values.enabled && values.cbr_valid && values.cbr?.rate
    : validRate
  const maximumKopecks = rateForLimit
    ? getPlategaKopeckLimit(rateForLimit)
    : MAX_PLATEGA_RUB * 100
  const maximum = Math.floor(maximumKopecks / 100)
  const minimum = values.minimum ?? 0
  const invalidMinimum =
    !Number.isInteger(minimum) || minimum < 1 || minimum > maximum
  let preview = validRate
  let previewOnly = false
  if (values.auto_rate && activeAuto && values.cbr_valid) {
    preview = values.cbr?.rate
  } else if (values.auto_rate || !manual) {
    preview = reference
    previewOnly = true
  }
  // Older servers omit server_address and used the current site for callbacks.
  const legacyAddress = values.server_address === undefined
  const address = legacyAddress
    ? window.location.origin
    : values.server_address || ''
  const secure =
    values.return_url_valid !== false &&
    /^https:\/\//i.test(address) &&
    isValidTaskPublicAddress(address)
  const available =
    query.data.checkout_available ?? (!ratePaused && (legacyAddress || secure))
  const paused = query.data.enabled && !available
  const callback =
    secure || legacyAddress
      ? `${resolveApiAddress(address)}/api/platega/webhook`
      : ''
  let rateStatus = t(
    'The rate will be checked when you enable Platega and save.'
  )
  if (activeAuto && values.cbr_valid && values.cbr) {
    rateStatus = t('Bank of Russia rate on {{date}} · 1 USD = {{rate}} ₽', {
      date: values.cbr.date,
      rate: values.cbr.rate,
    })
  } else if (ratePaused) {
    rateStatus = t('New payments are paused until the rate is available.')
  }
  return (
    <fieldset disabled={save.isPending} className='flex min-w-0 flex-col gap-5'>
      <SettingsPageFormActions
        onSave={() => save.mutate()}
        isSaveDisabled={
          invalidMinimum ||
          keyConflict ||
          (!values.auto_rate && !validRate) ||
          (values.enabled && !legacyAddress && !secure)
        }
        isSaving={save.isPending}
      />
      <div className='grid min-w-0 gap-4 @4xl/settings:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]'>
        <PlategaRates
          history={history.data}
          loading={history.isFetching}
          retry={() => void history.refetch()}
          fallback={values.cbr_valid ? values.cbr : undefined}
        />
        <PlategaCalculator
          rate={preview}
          minimum={values.minimum ?? 1}
          reference={reference}
          previewOnly={previewOnly}
          edited={
            values.rate !== query.data.rate ||
            values.auto_rate !== query.data.auto_rate ||
            values.minimum !== query.data.minimum
          }
        />
        <Card className='min-w-0 gap-4 px-5 py-5'>
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <h2 className='text-title flex items-center gap-2 font-semibold'>
              <PlugsConnectedIcon className='text-signal size-5' />
              {t('Store connection')}
            </h2>
            {values.enabled !== query.data.enabled && (
              <Badge tone='warning'>{t('Unsaved changes')}</Badge>
            )}
            {values.enabled === query.data.enabled && paused && (
              <Badge tone='warning'>{t('Payments paused')}</Badge>
            )}
            {values.enabled === query.data.enabled && !paused && (
              <Badge tone={query.data.enabled ? 'success' : 'neutral'}>
                {query.data.enabled
                  ? t('Payments enabled')
                  : t('Payments disabled')}
              </Badge>
            )}
          </div>
          <div className='flex items-center justify-between gap-3'>
            <Label htmlFor='platega-enable'>
              {t('Enable Platega wallet payments')}
            </Label>
            <Switch
              id='platega-enable'
              checked={values.enabled}
              onCheckedChange={(enabled) => edit('enabled', enabled)}
            />
          </div>
          <FieldDescription>
            {t(
              'Customers choose their payment method at Platega checkout. Platega receives their profile email or a stable address based on their user ID.'
            )}
          </FieldDescription>
          <div className='grid gap-4 @xl/settings:grid-cols-2 @xl/settings:gap-y-2'>
            <div className={storeFieldClassName}>
              <Label htmlFor='platega-merchant'>{t('Merchant ID')}</Label>
              <Input
                id='platega-merchant'
                autoComplete='off'
                placeholder='UUID'
                value={values.merchant_id}
                onChange={(e) => {
                  const value = e.target.value
                  edit('merchant_id', value)
                  // Either field may be entered first. Only an explicit edit
                  // can change the merchant associated with a draft key.
                  if (keyDraft && !keyConflict) {
                    setKeyDraft({
                      ...keyDraft,
                      merchantId: trimUnicodeSpace(value).toLowerCase(),
                    })
                  }
                }}
              />
            </div>
            <div className={storeFieldClassName}>
              <div className='flex flex-wrap items-center justify-between gap-1'>
                <Label htmlFor='platega-key'>{t('Platega API key')}</Label>
                {hasSavedKey && (
                  <span className='text-success flex items-center gap-1 text-xs'>
                    <CheckCircleIcon className='size-4 shrink-0' />
                    {t('Key saved')}
                  </span>
                )}
              </div>
              <div className='flex min-w-0 flex-col gap-2'>
                <PasswordInput
                  id='platega-key'
                  autoComplete='new-password'
                  placeholder='X-Secret'
                  aria-invalid={keyConflict}
                  aria-describedby={
                    keyConflict || hasSavedKey ? 'platega-key-hint' : undefined
                  }
                  value={keyDraft?.value ?? ''}
                  onChange={(e) => {
                    const value = e.target.value
                    setKeyDraft(
                      value
                        ? {
                            value,
                            merchantId: keyDraft?.merchantId ?? merchantId,
                          }
                        : null
                    )
                  }}
                />
                {keyConflict && (
                  <FieldError id='platega-key-hint'>
                    {t(
                      'The merchant ID changed. Restore the original ID or clear the field and enter the new API key.'
                    )}
                  </FieldError>
                )}
                {hasSavedKey && (
                  <FieldDescription id='platega-key-hint'>
                    {t('Leave blank to keep the current key')}
                  </FieldDescription>
                )}
              </div>
            </div>
          </div>
          <div className='flex flex-col gap-2'>
            <Label htmlFor='platega-url'>{t('Callback URL')}</Label>
            <div className='flex min-w-0 gap-2'>
              <Input
                id='platega-url'
                className='min-w-0 font-mono'
                readOnly
                value={callback}
                onFocus={(e) => e.target.select()}
              />
              {callback && (
                <CopyButton
                  variant='outline'
                  value={callback}
                  aria-label={t('Copy callback URL')}
                />
              )}
            </div>
            {secure ? (
              <p className='text-muted-foreground text-xs'>
                {t(
                  'Enter this URL in Platega under Callback URLs. The domain comes from the server address in Site settings.'
                )}
              </p>
            ) : (
              <p className='text-warning-text flex items-start gap-1.5 text-xs'>
                <WarningCircleIcon className='size-4 shrink-0' />
                {t(
                  'Set a public HTTPS server address in Site settings to accept Platega payments.'
                )}
              </p>
            )}
          </div>
          <Link
            to='/system-settings/site/$section'
            params={{ section: 'system-info' }}
            className={cn(buttonVariants({ variant: 'outline' }), 'w-full')}
          >
            {t('Documents and support settings')}
          </Link>
        </Card>
        <Card className='min-w-0 gap-4 px-5 py-5'>
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <h2 className='text-title flex items-center gap-2 font-semibold'>
              <SlidersHorizontalIcon className='text-signal size-5' />
              {t('Pricing and limits')}
            </h2>
            <Badge tone={values.auto_rate ? 'brand' : 'neutral'}>
              {values.auto_rate ? t('Automatic rate') : t('Manual rate')}
            </Badge>
          </div>
          <div className='flex items-center justify-between gap-3'>
            <Label htmlFor='platega-auto'>
              {t('Use the Bank of Russia USD rate')}
            </Label>
            <Switch
              id='platega-auto'
              checked={values.auto_rate ?? false}
              onCheckedChange={(enabled) => edit('auto_rate', enabled)}
            />
          </div>
          <div className='flex flex-col gap-4'>
            {values.auto_rate ? (
              <p role='status' className='text-sm'>
                {rateStatus}
                {activeAuto && !!values.cbr?.checked_at && (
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
                <div className='flex min-w-0 gap-2'>
                  <Input
                    id='platega-rate'
                    className='min-w-0 font-mono'
                    inputMode='decimal'
                    value={values.rate}
                    placeholder={reference || '0.00'}
                    aria-invalid={Boolean(manual && !validRate)}
                    onChange={(e) => edit('rate', e.target.value)}
                  />
                  <Button
                    variant='outline'
                    disabled={!reference}
                    type='button'
                    onClick={() => {
                      if (reference) edit('rate', reference)
                    }}
                  >
                    {t('Use current rate')}
                  </Button>
                </div>
              </div>
            )}
            <div className='flex flex-col gap-2'>
              <Label htmlFor='platega-min'>{t('Minimum payment in RUB')}</Label>
              <Input
                id='platega-min'
                type='number'
                min={1}
                max={maximum}
                aria-invalid={invalidMinimum}
                aria-describedby={
                  invalidMinimum ? 'platega-min-error' : undefined
                }
                step={1}
                value={values.minimum || ''}
                onChange={(e) => edit('minimum', Number(e.target.value))}
              />
              {!invalidMinimum && (
                <FieldDescription>
                  {t('The maximum amount per operation is {{amount}}.', {
                    amount: formatOrderPayment(
                      maximumKopecks / 100,
                      'RUB',
                      toIntlLocale(i18n.resolvedLanguage || i18n.language)
                    ),
                  })}
                </FieldDescription>
              )}
              {invalidMinimum && (
                <FieldError id='platega-min-error'>
                  {maximum < 1
                    ? t('Invalid Platega rate or minimum')
                    : t('Enter whole rubles from {{min}} to {{max}}', {
                        min: 1,
                        max: formatNumber(
                          maximum,
                          toIntlLocale(i18n.resolvedLanguage || i18n.language)
                        ),
                      })}
                </FieldError>
              )}
            </div>
          </div>
          <p className='text-muted-foreground text-xs'>
            {values.auto_rate
              ? t(
                  'Checked hourly. After 24 hours without a successful check, new Platega payments pause. Existing orders keep their price.'
                )
              : t(
                  'The manual rate stays fixed until you change it. Existing orders keep their price.'
                )}
          </p>
        </Card>
      </div>
    </fieldset>
  )
}
