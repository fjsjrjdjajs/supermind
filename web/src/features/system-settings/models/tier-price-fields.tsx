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
import { CaretDownIcon } from '@phosphor-icons/react'
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Label } from '@/components/ui/label'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import type { PricingCurrency } from '@/features/model-pricing/currency'
import { PricingAmountInput } from '@/features/model-pricing/pricing-amount-input'
import { BILLING_EXTRA_VARS } from '@/features/pricing/lib/billing-expr'
import type { VisualPrice } from '@/features/pricing/lib/billing-expression/visual'
import {
  CACHE_PRICING_MODES,
  getCachePriceLabels,
  type CachePricingMode,
} from '@/features/pricing/lib/cache-pricing'
import { cn } from '@/lib/utils'

const PRICE_FIELDS_GRID =
  'grid min-w-0 grid-cols-1 gap-3 @min-[23rem]/tier:grid-cols-2'
const PRICE_VARS = BILLING_EXTRA_VARS.map((variable) => ({
  ...variable,
  key: variable.key as VisualPrice['variable'],
}))
const CACHE_PRICE_VARS = PRICE_VARS.filter(
  (variable) => variable.group === 'cache' && variable.key !== 'img_cr'
)
const MEDIA_PRICE_ORDER = ['img', 'img_o', 'img_cr', 'ai', 'ao']
const MEDIA_PRICE_VARS = PRICE_VARS.filter(
  (variable) => variable.group === 'media' || variable.key === 'img_cr'
).sort(
  (left, right) =>
    MEDIA_PRICE_ORDER.indexOf(left.key) - MEDIA_PRICE_ORDER.indexOf(right.key)
)
type PriceFieldProps = {
  currency: PricingCurrency
  label: string
  hint?: string
  fullRow?: boolean
  value: number | string
  onChange: (next: string) => void
  included?: boolean
  onInclude?: (included: boolean) => void
  invalid?: boolean
}

function PriceField({
  label,
  hint,
  fullRow,
  value,
  onChange,
  currency,
  included,
  onInclude,
  invalid,
}: PriceFieldProps) {
  const id = useId()
  const { t } = useTranslation()
  return (
    <div
      className={cn(
        'min-w-0',
        fullRow && 'col-span-full',
        onInclude
          ? 'row-span-2 grid grid-rows-subgrid gap-y-1.5'
          : 'space-y-1.5'
      )}
    >
      <div className='flex min-w-0 items-center gap-1.5 self-end'>
        {onInclude && (
          <Checkbox
            aria-label={t('Include {{price}}', { price: label })}
            checked={included}
            onCheckedChange={(checked) => onInclude(checked === true)}
          />
        )}
        <Label htmlFor={id} className='text-muted-foreground text-xs'>
          {label}
        </Label>
      </div>
      <div className='min-w-0'>
        <PricingAmountInput
          id={id}
          currency={currency}
          aria-label={label}
          value={value}
          onChange={onChange}
          disabled={included === false}
          aria-invalid={invalid || undefined}
          className='h-8 w-full'
        />
        {hint && <p className='text-muted-foreground mt-1 text-xs'>{hint}</p>}
      </div>
    </div>
  )
}

type TierPriceFieldsProps = {
  imageCount?: boolean
  billingUnit?: 'token' | 'request'
  fixedPrice?: string
  onFixedPriceChange?: (value: string) => void
  currency: PricingCurrency
  prices: Partial<Record<VisualPrice['variable'], number | string>>
  onChange: (variable: VisualPrice['variable'], value: string) => void
  onInclude?: (variable: VisualPrice['variable'], included: boolean) => void
  cacheMode: CachePricingMode
  onCacheModeChange: (mode: CachePricingMode) => void
  invalidVariables?: string[]
}
export function TierPriceFields(props: TierPriceFieldsProps) {
  const { t } = useTranslation()
  const cacheModeId = useId()
  const [pendingCacheMode, setPendingCacheMode] =
    useState<CachePricingMode | null>(null)
  const removedPrices = pendingCacheMode
    ? CACHE_PRICE_VARS.filter(
        (variable) =>
          props.prices[variable.key] !== undefined &&
          !CACHE_PRICING_MODES[pendingCacheMode].variables.includes(
            variable.key
          )
      )
    : []
  const hasMediaPricing = MEDIA_PRICE_VARS.some((variable) =>
    props.onInclude
      ? props.prices[variable.key] !== undefined
      : Number(props.prices[variable.key] ?? 0) > 0
  )
  const [mediaOpen, setMediaOpen] = useState(hasMediaPricing)
  useEffect(() => {
    if (hasMediaPricing) setMediaOpen(true)
  }, [hasMediaPricing])
  const renderPriceVariable = (variable: {
    key: VisualPrice['variable']
    label: string
  }) => {
    const label = t(
      getCachePriceLabels(
        { ...variable, shortLabel: variable.label },
        props.cacheMode
      ).label
    )
    return (
      <PriceField
        key={variable.key}
        fullRow={
          variable.key === 'img_cr' ||
          (variable.key === 'cr' && props.cacheMode !== 'custom')
        }
        currency={props.currency}
        label={label}
        value={props.prices[variable.key] ?? 0}
        onChange={(value) => props.onChange(variable.key, value)}
        included={
          props.onInclude ? props.prices[variable.key] !== undefined : undefined
        }
        onInclude={
          props.onInclude
            ? (included) => props.onInclude?.(variable.key, included)
            : undefined
        }
        invalid={props.invalidVariables?.includes(variable.key)}
      />
    )
  }
  if (props.billingUnit === 'request') {
    return (
      <PriceField
        currency={props.currency}
        label={props.imageCount ? t('Price per image') : t('Price per request')}
        value={props.fixedPrice ?? ''}
        onChange={(value) => props.onFixedPriceChange?.(value)}
        hint={`${props.currency.symbol}/${props.imageCount ? t('image') : t('request')}`}
        invalid={props.invalidVariables?.includes('fixed')}
      />
    )
  }
  return (
    <>
      <div className='space-y-2'>
        <div className='flex items-center justify-between gap-3'>
          <Label className='font-semibold'>{t('Token prices')}</Label>
          <span className='bg-muted text-muted-foreground rounded-md px-2 py-1 text-xs'>
            {props.currency.symbol}/{t('1M token')}
          </span>
        </div>

        <div className='space-y-3'>
          <div className={PRICE_FIELDS_GRID}>
            {renderPriceVariable({ key: 'p', label: 'Input price' })}
            {renderPriceVariable({ key: 'c', label: 'Output price' })}
          </div>

          <div className='space-y-3'>
            <Field>
              <FieldLabel id={cacheModeId}>
                {t('Cache billing method')}
              </FieldLabel>
              <ToggleGroup
                aria-labelledby={cacheModeId}
                value={[props.cacheMode]}
                spacing={2}
                variant='outline'
                className='grid w-full auto-rows-fr grid-cols-1 items-stretch gap-x-3 gap-y-2 @min-[18.5rem]/tier:grid-cols-2 @min-[48rem]/tier:grid-cols-4'
                onValueChange={(values) => {
                  const mode = values[0] as CachePricingMode | undefined
                  if (!mode || mode === props.cacheMode) return
                  const removesPrices = CACHE_PRICE_VARS.some(
                    (variable) =>
                      props.prices[variable.key] !== undefined &&
                      !CACHE_PRICING_MODES[mode].variables.includes(
                        variable.key
                      )
                  )
                  if (removesPrices) setPendingCacheMode(mode)
                  else props.onCacheModeChange(mode)
                }}
              >
                {Object.entries(CACHE_PRICING_MODES).map(([mode, option]) => (
                  <ToggleGroupItem
                    key={mode}
                    value={mode}
                    aria-label={t(option.label)}
                    className='aria-pressed:border-brand aria-pressed:bg-brand-subtle h-full min-h-14 min-w-0 flex-col items-start gap-1 px-3 py-2 text-left wrap-anywhere whitespace-normal'
                  >
                    <span className='text-xs font-medium'>
                      {t(option.label)}
                    </span>
                    <span className='text-muted-foreground text-xs font-normal'>
                      {t(option.hint)}
                    </span>
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
              <FieldDescription>
                {t(CACHE_PRICING_MODES[props.cacheMode].description)}
              </FieldDescription>
            </Field>
            <div className={PRICE_FIELDS_GRID}>
              {CACHE_PRICE_VARS.filter((variable) =>
                CACHE_PRICING_MODES[props.cacheMode].variables.includes(
                  variable.key
                )
              ).map(renderPriceVariable)}
            </div>
            {props.cacheMode === 'generic' && (
              <Alert role='note'>
                <AlertTitle>{t('Explicit cache storage charges')}</AlertTitle>
                <AlertDescription>
                  {t(
                    'Gemini explicit cache storage is charged by cached tokens and retention time and must be accounted for separately.'
                  )}
                </AlertDescription>
              </Alert>
            )}
          </div>
        </div>
      </div>

      {/* Media prices */}
      <div className='space-y-1.5'>
        <Button
          type='button'
          variant='ghost'
          size='sm'
          className='h-7 px-2 text-xs'
          aria-expanded={mediaOpen}
          onClick={() => setMediaOpen((prev) => !prev)}
        >
          <CaretDownIcon
            className={cn(
              'mr-1 size-3 transition-transform',
              mediaOpen && 'rotate-180'
            )}
          />
          {t('Media pricing')}
        </Button>
        {mediaOpen && (
          <div className={PRICE_FIELDS_GRID}>
            {MEDIA_PRICE_VARS.map(renderPriceVariable)}
          </div>
        )}
      </div>
      <ConfirmDialog
        open={pendingCacheMode !== null}
        onOpenChange={(open) => {
          if (!open) setPendingCacheMode(null)
        }}
        title={t('Switch cache billing method?')}
        desc={t(
          'Switching to {{method}} removes these configured cache prices: {{prices}}.',
          {
            method: pendingCacheMode
              ? t(CACHE_PRICING_MODES[pendingCacheMode].label)
              : '',
            prices: removedPrices
              .map((variable) =>
                t(getCachePriceLabels(variable, props.cacheMode).label)
              )
              .join(', '),
          }
        )}
        confirmText={t('Switch method')}
        handleConfirm={() => {
          if (pendingCacheMode) props.onCacheModeChange(pendingCacheMode)
          setPendingCacheMode(null)
        }}
      />
    </>
  )
}
