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
import { useState, useCallback } from 'react'
import { useTranslation } from 'react-i18next'

import {
  DataTablePagination,
  DataTableRow,
  DataTableView,
  useDataTable,
} from '@/components/data-table'
import { Button } from '@/components/ui/button'
import { useIsMobile } from '@/hooks/use-mobile'

import {
  DEFAULT_PRICING_PAGE_SIZE,
  DEFAULT_TOKEN_UNIT,
  getEndpointTypeLabel,
} from '../constants'
import { useCatalogPageAnchor } from '../hooks/use-catalog-page-anchor'
import type { PricingModel, TokenUnit } from '../types'
import { CachedPriceCell } from './cached-price-cell'
import { ModelPriceCell } from './model-price-cell'
import { usePricingColumns } from './pricing-columns'

export interface PricingTableProps {
  models: PricingModel[]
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

  const { list, requestPage } = useCatalogPageAnchor(pagination.pageIndex)
  const columns = usePricingColumns({
    onModelClick,
    tokenUnit,
    priceRate,
    usdExchangeRate,
    showRechargePrice,
    selectedGroup,
  })

  const { table } = useDataTable({
    data: models,
    columns,
    pageCount: Math.ceil(models.length / pagination.pageSize),
    pagination,
    onPaginationChange: setPagination,
    manualPagination: false,
    withFilteredRowModel: false,
    withSortedRowModel: false,
    withFacetedRowModel: false,
  })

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
                  type='button'
                  variant='link'
                  size='sm'
                  className='h-auto min-h-7 w-full justify-between gap-2 p-0 text-start whitespace-normal'
                  onClick={(event) => {
                    event.currentTarget.focus({ preventScroll: true })
                    handleRowClick(model)
                  }}
                >
                  <span className='min-w-0 font-mono wrap-anywhere'>
                    {model.model_name}
                  </span>
                  <CaretRightIcon
                    aria-hidden
                    className='text-muted-foreground size-3.5'
                  />
                </Button>
                {model.vendor_name && (
                  <div className='text-muted-foreground text-xs wrap-anywhere'>
                    {model.vendor_name}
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
          applyHeaderSize
          getColumnClassName={(_columnId, kind) =>
            kind === 'header' ? 'text-muted-foreground font-medium' : undefined
          }
          renderRow={(row: Row<PricingModel>) => (
            <DataTableRow
              key={row.id}
              row={row}
              data-pricing-model={row.original.model_name}
              className='hover:bg-muted/30 cursor-pointer transition-colors'
              onClick={(event) => {
                event.currentTarget
                  .querySelector('button')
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
