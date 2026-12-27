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
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { useSystemConfigStore } from '@/stores/system-config-store'

import { DEFAULT_TOKEN_UNIT } from '../constants'
import { useBillingTime } from '../hooks/use-billing-time'
import {
  getDynamicDisplayGroupRatio,
  getDynamicPricingSummary,
} from '../lib/dynamic-price'
import { withBasePricing } from '../lib/plugin-pricing'
import { stripTrailingZeros } from '../lib/price'
import type { PricingModel } from '../types'
import type { ModelPriceCellOptions } from './model-price-cell'

export function CachedPriceCell(props: {
  model: PricingModel
  options: ModelPriceCellOptions
  inline?: boolean
}) {
  const { t } = useTranslation()
  const {
    tokenUnit = DEFAULT_TOKEN_UNIT,
    priceRate = 1,
    usdExchangeRate = 1,
    showRechargePrice = false,
    selectedGroup,
  } = props.options

  const tokenUnitLabel = tokenUnit === 'K' ? '1K' : '1M'

  const model = useMemo(() => withBasePricing(props.model), [props.model])
  const currency = useSystemConfigStore((state) => state.config.currency)
  const billingTime = useBillingTime(model.billing_expr)
  const dynamicSummary = useMemo(
    () =>
      getDynamicPricingSummary(model, {
        now: billingTime === undefined ? undefined : new Date(billingTime),
        tokenUnit,
        showRechargePrice,
        priceRate,
        usdExchangeRate,
        groupRatioMultiplier: getDynamicDisplayGroupRatio(model, selectedGroup),
      }),
    // Currency is read indirectly by the price formatter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      model,
      tokenUnit,
      showRechargePrice,
      priceRate,
      usdExchangeRate,
      selectedGroup,
      billingTime,
      currency,
    ]
  )

  if (dynamicSummary) {
    if (dynamicSummary.isSpecialExpression) {
      if (props.inline) return null
      return (
        <span className='text-subtle-foreground text-xs'>
          {t('Special billing expression')}
        </span>
      )
    }

    const cacheEntries = dynamicSummary.entries.filter(
      (entry) =>
        entry.field === 'cacheReadPrice' || entry.field === 'imageCachePrice'
    )
    if (!cacheEntries.length) {
      if (props.inline) return null
      return <span className='text-subtle-foreground text-xs'>—</span>
    }

    return (
      <div className='max-w-full min-w-0 in-data-[slot=table-cell]:w-fit'>
        {cacheEntries.map((entry) => (
          <div
            key={entry.field}
            className='flex min-w-0 flex-wrap items-baseline gap-x-1 in-data-[slot=table-cell]:justify-center-safe'
          >
            {(props.inline ||
              cacheEntries.length > 1 ||
              entry.field === 'imageCachePrice') && (
              <span className='text-muted-foreground text-xs'>
                {entry.field === 'imageCachePrice'
                  ? t('Image Cache')
                  : t('Cache Read')}
              </span>
            )}
            <span className='min-w-0 font-mono text-sm wrap-anywhere tabular-nums'>
              {stripTrailingZeros(entry.formatted)}
            </span>
            {props.inline && (
              <span className='text-subtle-foreground text-xs'>
                / {tokenUnitLabel}
              </span>
            )}
          </div>
        ))}
        {!props.inline && (
          <div className='text-subtle-foreground text-2xs'>
            / {tokenUnitLabel}
          </div>
        )}
      </div>
    )
  }

  if (props.inline) return null
  return <span className='text-subtle-foreground text-xs'>—</span>
}
