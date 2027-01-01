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
import { ArrowRightIcon } from '@phosphor-icons/react'
import { memo, useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardFooter, CardHeader } from '@/components/ui/card'
import { getGroupLabel } from '@/lib/group-options'
import { getLobeIcon } from '@/lib/lobe-icon'
import { cn } from '@/lib/utils'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { DEFAULT_TOKEN_UNIT, getEndpointTypeLabel } from '../constants'
import { useBillingTime } from '../hooks/use-billing-time'
import { getBillingModeLabelKey } from '../lib/billing-mode'
import {
  getCardExamplePrice,
  getDynamicDisplayGroupRatio,
  getDynamicPriceUnitLabelKey,
  getDynamicPricingSummary,
  isUnconfiguredTaskUsageModel,
} from '../lib/dynamic-price'
import { parseTags } from '../lib/filters'
import { withBasePricing } from '../lib/plugin-pricing'
import { taskPriceLabel, taskUsageUnitLabel } from '../lib/task-price-display'
import type { PricingModel, TokenUnit } from '../types'
import { ModelAvailabilityBadge } from './model-availability-badge'
import { ModelBillingModeBadge } from './model-billing-mode-badge'
import { ModelPerfBadge, type ModelPerfBadgeData } from './model-perf-badge'

export interface ModelCardProps {
  model: PricingModel
  onClick: (modelName: string) => void
  priceRate?: number
  usdExchangeRate?: number
  tokenUnit?: TokenUnit
  showRechargePrice?: boolean
  selectedGroup?: string
  perf?: ModelPerfBadgeData
  perfLoading?: boolean
  perfError?: boolean
}

export const ModelCard = memo(function ModelCard(props: ModelCardProps) {
  const { t, i18n } = useTranslation()
  const tokenUnit = props.tokenUnit ?? DEFAULT_TOKEN_UNIT
  const priceRate = props.priceRate ?? 1
  const usdExchangeRate = props.usdExchangeRate ?? 1
  const showRechargePrice = props.showRechargePrice ?? false
  // Prices summarise the model-level price when ordinary requests pay it.
  const model = useMemo(() => withBasePricing(props.model), [props.model])
  const tokenUnitLabel = tokenUnit === 'K' ? '1K' : '1M'
  // A model without a description shows none rather than the same filler line
  // on every card.
  const description = props.model.description?.trim()
  // The caption names only what the price lines do not already say: a price
  // that changes from one request to another, or a task's billing. A fixed
  // token or request price, and an unset one, read from the lines themselves.
  const billingModeLabel = getBillingModeLabelKey(props.model)
  const showsBillingModeCaption =
    billingModeLabel === 'Dynamic Pricing' ||
    billingModeLabel === 'Task billing'
  const tags = parseTags(props.model.tags)
  const groups = (props.model.enable_groups ?? []).map((group) =>
    getGroupLabel(group, t)
  )
  const endpoints = (props.model.supported_endpoint_types || []).map((ep) =>
    getEndpointTypeLabel(ep, t)
  )
  const modelIconKey = props.model.icon || props.model.vendor_icon
  const modelIcon = modelIconKey ? getLobeIcon(modelIconKey, 28) : null
  const initial = props.model.model_name?.charAt(0).toUpperCase() || '?'
  const isUnconfiguredTaskUsage = isUnconfiguredTaskUsageModel(model)
  const billingTime = useBillingTime(model.billing_expr)
  const currency = useSystemConfigStore((state) => state.config.currency)
  const dynamicPriceOptions = useMemo(
    () => ({
      now: billingTime === undefined ? undefined : new Date(billingTime),
      tokenUnit,
      showRechargePrice,
      priceRate,
      usdExchangeRate,
      groupRatioMultiplier: getDynamicDisplayGroupRatio(
        model,
        props.selectedGroup
      ),
    }),
    [
      model,
      props.selectedGroup,
      billingTime,
      tokenUnit,
      showRechargePrice,
      priceRate,
      usdExchangeRate,
    ]
  )
  const dynamicSummary = useMemo(
    () => getDynamicPricingSummary(model, dynamicPriceOptions),
    // Currency is read indirectly by the price formatter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [model, dynamicPriceOptions, currency]
  )
  const cardExamplePrice = useMemo(
    () => getCardExamplePrice(model, dynamicPriceOptions),
    // Currency is read indirectly by the price formatter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [model, dynamicPriceOptions, currency]
  )
  let priceSummary: ReactNode
  if (
    billingModeLabel === 'Unknown pricing' ||
    billingModeLabel === 'Free of charge'
  ) {
    priceSummary = <span className='col-span-full'>{t(billingModeLabel)}</span>
  } else if (dynamicSummary) {
    const cacheReadEntries = dynamicSummary.secondaryEntries.filter(
      (entry) => entry.field === 'cacheReadPrice' && entry.unit === 'token'
    )
    if (dynamicSummary.isSpecialExpression) {
      priceSummary = (
        <div className='col-span-full min-w-0'>
          <span className='text-warning-text'>
            {t('Special billing expression')}
          </span>
          <code className='text-muted-foreground mt-1 line-clamp-2 block font-mono text-xs break-all'>
            {dynamicSummary.rawExpression}
          </code>
        </div>
      )
    } else if (
      dynamicSummary.primaryEntries.length > 0 ||
      cacheReadEntries.length > 0
    ) {
      priceSummary = (
        <>
          {[
            dynamicSummary.primaryEntries.slice(
              0,
              dynamicSummary.providerCount ? 2 : undefined
            ),
            cacheReadEntries,
          ]
            .flat()
            .map((entry) => {
              const unitLabelKey = getDynamicPriceUnitLabelKey(entry)
              const unitLabel = taskUsageUnitLabel(
                entry,
                i18n.language,
                unitLabelKey ? t(unitLabelKey) : tokenUnitLabel
              )
              let label: ReactNode = null
              if (entry.labelKind !== 'schema') {
                label = t(entry.shortLabel)
              } else {
                label = taskPriceLabel(
                  entry.description,
                  entry.shortLabel,
                  i18n.language
                )
              }
              return (
                <div
                  key={entry.key}
                  className={cn(
                    'row-span-2 grid min-w-0 grid-cols-1 grid-rows-subgrid gap-y-1',
                    dynamicSummary.isTaskUsage && 'col-span-full'
                  )}
                >
                  {label && (
                    <span className='text-muted-foreground text-xs break-words whitespace-normal'>
                      {label}
                    </span>
                  )}
                  <span className='text-title row-start-2 flex min-w-0 flex-wrap items-baseline gap-x-1 self-start font-mono font-semibold tracking-tight tabular-nums'>
                    <span className='min-w-0 wrap-anywhere'>
                      {entry.formattedRange ?? entry.formatted}
                    </span>
                    <span className='text-muted-foreground min-w-0 text-xs font-normal tracking-normal wrap-anywhere'>
                      {' '}
                      / {unitLabel}
                    </span>
                  </span>
                </div>
              )
            })}
          {dynamicSummary.isTimePricing && (
            <span className='text-muted-foreground col-span-full text-xs'>
              {t('Current period price')}
            </span>
          )}
          {dynamicSummary.isMixedBilling && (
            <span className='text-muted-foreground col-span-full text-xs'>
              {t('Token or per-call pricing')}
            </span>
          )}
          {cardExamplePrice && (
            <span className='text-muted-foreground col-span-full text-xs break-words'>
              {cardExamplePrice.label} ≈ {cardExamplePrice.formatted}
            </span>
          )}
          {dynamicSummary.isTaskUsage &&
            dynamicSummary.tierCount > 1 &&
            dynamicSummary.tier?.label &&
            !dynamicSummary.primaryEntries.some(
              (entry) => entry.formattedRange
            ) && (
              <span className='text-muted-foreground col-span-full text-xs break-words'>
                ({dynamicSummary.tier.label})
              </span>
            )}
        </>
      )
    } else {
      priceSummary = (
        <span className='text-muted-foreground col-span-full'>
          {dynamicSummary.hasUnconfiguredProviders
            ? t('Usage-based billing · price not configured')
            : t('Dynamic Pricing')}
        </span>
      )
    }
  } else if (isUnconfiguredTaskUsage) {
    priceSummary = (
      <span className='text-muted-foreground col-span-full'>
        {t('Usage-based billing · price not configured')}
      </span>
    )
  } else {
    priceSummary = (
      <span className='text-muted-foreground col-span-full'>
        {t('Unset price')}
      </span>
    )
  }

  return (
    <Card className='hover:border-border-strong focus-within:border-brand-border h-full min-w-0 gap-3 transition-colors duration-(--motion-feedback) @min-[35rem]/model-cards:row-span-3 @min-[35rem]/model-cards:grid @min-[35rem]/model-cards:grid-rows-subgrid'>
      <CardHeader className='grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-1'>
        <div
          aria-hidden
          className='bg-muted row-span-2 flex size-9 items-center justify-center overflow-hidden rounded-md @max-[18rem]/card-header:row-span-1'
        >
          {modelIcon || (
            <span className='bg-muted text-muted-foreground flex size-full items-center justify-center font-mono text-sm font-semibold'>
              {initial}
            </span>
          )}
        </div>
        <h3 className='min-w-0 font-mono text-sm leading-snug font-medium wrap-anywhere'>
          {props.model.model_name}
        </h3>
        <CopyButton
          value={props.model.model_name}
          tooltip={t('Copy model name')}
          className='text-muted-foreground -my-1 size-7'
          iconClassName='size-3.5'
        />
        {(props.model.vendor_name || props.model.availability) && (
          <div className='col-span-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 @max-[18rem]/card-header:col-span-full @max-[18rem]/card-header:justify-between'>
            {props.model.vendor_name && (
              <span
                className='text-muted-foreground min-w-0 text-xs wrap-anywhere'
                title={props.model.vendor_name}
              >
                {props.model.vendor_name}
              </span>
            )}
            <ModelAvailabilityBadge
              model={props.model}
              selectedGroup={props.selectedGroup}
            />
          </div>
        )}
      </CardHeader>
      <CardContent className='flex flex-1 flex-col gap-3'>
        {(description || tags.length > 0) && (
          <div className='flex min-w-0 flex-col gap-1.5'>
            {description && (
              <p className='text-muted-foreground line-clamp-2 text-xs leading-5 break-words'>
                {description}
              </p>
            )}
            {tags.length > 0 && (
              <div
                role='group'
                aria-label={t('Tags')}
                className='text-muted-foreground flex min-w-0 items-baseline gap-1.5 text-xs'
              >
                <span className='shrink-0'>{t('Tags')}</span>
                <span
                  className='text-foreground truncate'
                  title={tags.join(', ')}
                >
                  {tags.slice(0, 2).join(', ')}
                </span>
                {tags.length > 2 && (
                  <span className='shrink-0' title={tags.slice(2).join(', ')}>
                    +{tags.length - 2}
                  </span>
                )}
              </div>
            )}
          </div>
        )}
        {/* The pricing follows the header. A card shorter than the others
            in its row keeps the spare height above the footer, not as a gap
            under the name. */}
        <div
          role='group'
          aria-label={t('Pricing')}
          className='flex min-w-0 flex-col gap-2.5 border-t pt-3'
        >
          {showsBillingModeCaption && (
            <ModelBillingModeBadge model={props.model} appearance='caption' />
          )}
          {dynamicSummary?.providerCount && (
            <span className='text-muted-foreground text-xs break-words'>
              {t('{{count}} providers', {
                count: dynamicSummary.providerCount,
              })}
              {dynamicSummary.hasUnconfiguredProviders &&
                ` · ${t('Not configured for some providers')}`}
            </span>
          )}
          <div className='grid grid-cols-[repeat(auto-fit,minmax(min(100%,6rem),1fr))] gap-x-3 gap-y-2'>
            {priceSummary}
          </div>
        </div>
        {/* Keep overflow counts with their values and give API formats room to wrap. */}
        {(groups.length > 0 || endpoints.length > 0) && (
          <dl className='flex min-w-0 flex-wrap gap-x-4 gap-y-1.5 text-xs'>
            {groups.length > 0 && (
              <div className='flex w-full min-w-0 items-baseline justify-between gap-3'>
                <dt className='text-muted-foreground shrink-0'>
                  {t('Groups')}
                </dt>
                <dd className='text-foreground flex min-w-0 items-baseline gap-1 text-end font-medium'>
                  <span className='truncate' title={groups.join(', ')}>
                    {groups[0]}
                  </span>
                  {groups.length > 1 && (
                    <span
                      className='text-muted-foreground shrink-0'
                      title={groups.slice(1).join(', ')}
                    >
                      +{groups.length - 1}
                    </span>
                  )}
                </dd>
              </div>
            )}
            {endpoints.length > 0 && (
              <div className='flex w-full min-w-0 items-baseline justify-between gap-3'>
                <dt className='text-muted-foreground shrink-0'>
                  {t('API formats')}
                </dt>
                <dd className='text-foreground min-w-0 text-end font-medium wrap-anywhere'>
                  {endpoints.join(', ')}
                </dd>
              </div>
            )}
          </dl>
        )}
      </CardContent>
      <CardFooter className='mt-auto py-2 @min-[35rem]/model-cards:mt-0'>
        <ModelPerfBadge
          perf={props.perf}
          loading={props.perfLoading}
          error={props.perfError}
          hasAvailability={!!props.model.availability}
        >
          <Button
            variant='link'
            size='sm'
            aria-label={t('Details')}
            title={t('Details')}
            className='@max-[16.25rem]/perf:bg-brand-subtle @max-[16.25rem]/perf:hover:bg-brand/20 ml-auto shrink-0 px-1.5 has-data-[icon=inline-end]:pr-1.5 @max-[16.25rem]/perf:size-8 @max-[16.25rem]/perf:gap-0 @min-[16.25rem]/perf:-mr-1.5'
            onClick={(event) => {
              event.currentTarget.focus({ preventScroll: true })
              props.onClick(props.model.model_name || '')
            }}
          >
            <span className='@max-[16.25rem]/perf:sr-only'>{t('Details')}</span>
            <ArrowRightIcon
              className='@min-[16.25rem]/perf:@max-[19rem]/perf:hidden'
              aria-hidden
              data-icon='inline-end'
            />
          </Button>
        </ModelPerfBadge>
      </CardFooter>
    </Card>
  )
})
