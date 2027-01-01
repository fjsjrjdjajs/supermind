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
import { CaretRightIcon } from '@phosphor-icons/react'
import type { Row, PaginationState } from '@tanstack/react-table'
import { useState, useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import {
  DataTablePagination,
  DataTableRow,
  DataTableView,
  multilineBadgeLabels,
  useDataTable,
  useDetailColumns,
} from '@/components/data-table'
import { Button } from '@/components/ui/button'
import { useIsMobile } from '@/hooks/use-mobile'
import { cn } from '@/lib/utils'

import {
  DEFAULT_PRICING_PAGE_SIZE,
  DEFAULT_TOKEN_UNIT,
  getEndpointTypeLabel,
} from '../constants'
import { dependsOnBillingTime, useBillingTime } from '../hooks/use-billing-time'
import { useCatalogPageAnchor } from '../hooks/use-catalog-page-anchor'
import {
  getDynamicPricingSummary,
  isCacheReadPrice,
} from '../lib/dynamic-price'
import { withBasePricing } from '../lib/plugin-pricing'
import type { PricingModel, TokenUnit } from '../types'
import { CachedPriceCell } from './cached-price-cell'
import { ModelAvailabilityBadge } from './model-availability-badge'
import { ModelPriceCell } from './model-price-cell'
import { usePricingColumns } from './pricing-columns'

// Leave the model column flexible. The other widths and detailsBelow in
// pricing-columns reserve space for both prices and a readable model name.
const headerWidths: Record<string, string> = {
  model_name: '[&>div]:ps-6 [&>div]:text-start',
  billing_mode: 'w-36',
  price: 'w-46',
  cached_price: 'w-24',
  vendor_name: 'w-28',
  tags: 'w-31',
  supported_endpoint_types: 'w-48',
  enable_groups: 'w-36',
}

export interface PricingTableProps {
  models: PricingModel[]
  filterKey?: string
  isLoading?: boolean
  priceRate?: number
  usdExchangeRate?: number
  tokenUnit?: TokenUnit
  showRechargePrice?: boolean
  selectedGroup?: string
  onModelClick?: (modelName: string) => void
}

export function PricingTable(props: PricingTableProps) {
  const { t } = useTranslation()
  const mobile = useIsMobile()
  const {
    models,
    isLoading = false,
    priceRate = 1,
    usdExchangeRate = 1,
    tokenUnit = DEFAULT_TOKEN_UNIT,
    showRechargePrice = false,
    selectedGroup,
    onModelClick,
  } = props

  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: DEFAULT_PRICING_PAGE_SIZE,
  })
  const [previousFilterKey, setPreviousFilterKey] = useState(props.filterKey)
  const pageCount = Math.ceil(models.length / pagination.pageSize)
  if (previousFilterKey !== props.filterKey) {
    setPreviousFilterKey(props.filterKey)
    setPagination({ ...pagination, pageIndex: 0 })
  } else if (pagination.pageIndex >= Math.max(1, pageCount)) {
    setPagination({ ...pagination, pageIndex: Math.max(0, pageCount - 1) })
  }

  const { list, requestPage } = useCatalogPageAnchor(pagination.pageIndex)
  const columns = usePricingColumns({
    onModelClick,
    tokenUnit,
    priceRate,
    usdExchangeRate,
    showRechargePrice,
    selectedGroup,
  })

  // Keep the column in sync with timed rates even when all cache cells are
  // hidden. Rebuilding the cell components on every tick would steal focus.
  const timedRate = useMemo(
    () =>
      mobile
        ? undefined
        : models.find((model) => dependsOnBillingTime(model.billing_expr)),
    [mobile, models]
  )
  const billingTime = useBillingTime(timedRate?.billing_expr)
  const columnVisibility = useMemo(() => {
    if (mobile || !models.length) return { cached_price: true }
    const now = billingTime === undefined ? undefined : new Date(billingTime)
    const cached = models.some((model) => {
      const summary = getDynamicPricingSummary(withBasePricing(model), {
        tokenUnit: 'M',
        now,
      })
      return (
        summary?.isSpecialExpression || summary?.entries.some(isCacheReadPrice)
      )
    })
    return { cached_price: cached }
  }, [billingTime, mobile, models])

  const { table } = useDataTable({
    data: models,
    getRowId: (model) => model.model_name,
    columns,
    columnVisibility,
    pageCount,
    autoResetPageIndex: false,
    pagination,
    onPaginationChange: setPagination,
    manualPagination: false,
    withFilteredRowModel: false,
    withSortedRowModel: false,
    withFacetedRowModel: false,
  })

  const { frame, details } = useDetailColumns(
    table,
    !mobile && !isLoading,
    'rem'
  )
  // Keep the longer lists (formats and groups) side by side, even when
  // empty columns disappear or larger text leaves less room.
  const detailListClassName = cn(
    details.size === 3 &&
      '@max-[34rem]/table:grid-cols-2 @max-[34rem]/table:[&>:first-child]:col-span-full',
    details.size === 4 && '@max-[46rem]/table:grid-cols-2',
    details.size === 5 && 'flex flex-wrap [&>div]:flex-[1_1_30%]'
  )

  const handleRowClick = useCallback(
    (model: PricingModel) => {
      onModelClick?.(model.model_name)
    },
    [onModelClick]
  )

  return (
    <div ref={list} className='scroll-mt-4 space-y-4'>
      {mobile && !isLoading ? (
        <ul
          aria-label={t('Models')}
          className='bg-card divide-y rounded-lg border'
        >
          {table.getRowModel().rows.map(({ original: model }) => (
            <li
              key={model.model_name}
              data-pricing-model={model.model_name}
              className='min-w-0 space-y-2 px-4 py-3'
            >
              <div>
                <Button
                  data-model-opener
                  type='button'
                  variant='link'
                  size='sm'
                  className='h-auto min-h-7 w-full justify-between gap-2 p-0 text-start whitespace-normal'
                  onClick={(event) => {
                    event.currentTarget.focus({ preventScroll: true })
                    handleRowClick(model)
                  }}
                >
                  <span className='min-w-0 font-mono text-balance wrap-anywhere'>
                    {model.model_name}
                  </span>
                  <CaretRightIcon
                    aria-hidden
                    className='text-muted-foreground size-3.5'
                  />
                </Button>
                {(model.vendor_name || model.availability) && (
                  <div className='text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-xs wrap-anywhere'>
                    {model.vendor_name}
                    <ModelAvailabilityBadge
                      model={model}
                      selectedGroup={selectedGroup}
                    />
                  </div>
                )}
              </div>
              <ModelPriceCell model={model} options={props} />
              <CachedPriceCell model={model} options={props} inline />
              {Boolean(model.supported_endpoint_types?.length) && (
                <div className='text-muted-foreground text-xs wrap-anywhere'>
                  <span className='sr-only'>{t('API formats')} </span>
                  {model.supported_endpoint_types
                    ?.map((format) => getEndpointTypeLabel(format, t))
                    .join(', ')}
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <DataTableView
          table={table}
          isLoading={isLoading}
          emptyTitle={t('No Models Found')}
          emptyDescription={t('No models match your current filters.')}
          skeletonKeyPrefix='pricing-skeleton'
          containerProps={{ ref: frame }}
          detailColumns={details}
          tableClassName={`table-fixed [&_[data-column-id]]:px-2 ${multilineBadgeLabels}`}
          getColumnClassName={(columnId, kind) =>
            kind === 'header' ? headerWidths[columnId] : undefined
          }
          renderRow={(row: Row<PricingModel>) => (
            <DataTableRow
              key={row.id}
              row={row}
              detailListClassName={detailListClassName}
              cellRenderColumns={columns}
              data-pricing-model={row.original.model_name}
              className='hover:bg-muted/30 cursor-pointer transition-colors'
              onClick={(event) => {
                if (
                  event.target instanceof Element &&
                  (!event.currentTarget.contains(event.target) ||
                    event.target.closest('button'))
                ) {
                  return
                }
                event.currentTarget
                  .querySelector<HTMLButtonElement>('[data-model-opener]')
                  ?.focus({ preventScroll: true })
                handleRowClick(row.original)
              }}
            />
          )}
        />
      )}

      {!isLoading && models.length > 0 && (
        <DataTablePagination table={table} onPageRequest={requestPage} />
      )}
    </div>
  )
}
