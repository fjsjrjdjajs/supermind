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
import type { ColumnDef } from '@tanstack/react-table'
import type { TFunction } from 'i18next'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { BadgeListCell, DataTableColumnHeader } from '@/components/data-table'
import { GroupBadge } from '@/components/group-badge'
import { ModelIcon } from '@/components/model-icon'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { getLobeIcon } from '@/lib/lobe-icon'

import { getEndpointTypeLabel } from '../constants'
import { parseTags } from '../lib/filters'
import type { PricingModel } from '../types'
import { CachedPriceCell } from './cached-price-cell'
import { ModelAvailabilityBadge } from './model-availability-badge'
import { ModelBillingModeBadge } from './model-billing-mode-badge'
import { ModelPriceCell, type ModelPriceCellOptions } from './model-price-cell'

// ----------------------------------------------------------------------------
// Pricing Table Columns
// ----------------------------------------------------------------------------

export type PricingColumnsOptions = ModelPriceCellOptions & {
  onModelClick?: (name: string) => void
}

export function usePricingColumns({
  onModelClick,
  tokenUnit,
  priceRate,
  usdExchangeRate,
  showRechargePrice,
  selectedGroup,
}: PricingColumnsOptions = {}) {
  const { t } = useTranslation()

  // TanStack renders each cell function as a component. Changing it while
  // the details drawer opens would detach the button that should regain focus.
  return useMemo(
    () =>
      buildPricingColumns(t, {
        onModelClick,
        tokenUnit,
        priceRate,
        usdExchangeRate,
        showRechargePrice,
        selectedGroup,
      }),
    [
      t,
      onModelClick,
      tokenUnit,
      priceRate,
      usdExchangeRate,
      showRechargePrice,
      selectedGroup,
    ]
  )
}

function buildPricingColumns(
  t: TFunction,
  options: PricingColumnsOptions
): ColumnDef<PricingModel>[] {
  return [
    // Model column
    {
      accessorKey: 'model_name',
      meta: { label: t('Model') },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('Model')} />
      ),
      cell: ({ row }) => {
        const model = row.original

        return (
          <div className='grid w-full min-w-0 grid-cols-[1rem_minmax(0,1fr)] items-center gap-x-2 gap-y-0.5'>
            <ModelIcon
              name={model.model_name}
              vendorIcon={model.icon || model.vendor_icon}
              size={14}
            />
            {options.onModelClick ? (
              <Button
                data-model-opener
                variant='link'
                size='sm'
                className='h-auto min-h-7 min-w-0 shrink justify-start border-0 px-0 text-start font-mono whitespace-normal'
                onClick={(event) => {
                  event.stopPropagation()
                  event.currentTarget.focus({ preventScroll: true })
                  options.onModelClick?.(model.model_name)
                }}
              >
                <span className='text-balance wrap-anywhere'>
                  {model.model_name}
                </span>
              </Button>
            ) : (
              <span className='font-mono text-sm font-medium text-balance wrap-anywhere'>
                {model.model_name}
              </span>
            )}
            {model.availability && (
              <span className='col-start-2 text-start'>
                <ModelAvailabilityBadge
                  model={model}
                  selectedGroup={options.selectedGroup}
                />
              </span>
            )}
          </div>
        )
      },
    },

    // Type column
    {
      id: 'billing_mode',
      meta: { detailsBelow: 35 },
      header: t('Type'),
      cell: ({ row }) => <ModelBillingModeBadge model={row.original} />,
      enableSorting: false,
    },

    // Price column
    {
      accessorKey: 'price',
      meta: { label: t('Price') },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('Price')} />
      ),
      cell: ({ row }) => (
        <ModelPriceCell model={row.original} options={options} />
      ),
      enableSorting: false,
    },

    // Cached price column (Vercel AI Gateway style)
    {
      id: 'cached_price',
      meta: { detailsBelow: 41 },
      header: t('Cached'),
      cell: ({ row }) => (
        <CachedPriceCell model={row.original} options={options} />
      ),
      enableSorting: false,
    },

    // Vendor column
    {
      accessorKey: 'vendor_name',
      meta: {
        detailsBelow: 60,
        hasContent: (model) => !!model.vendor_name?.trim(),
      },
      header: t('Model vendor'),
      cell: ({ row }) => {
        const model = row.original
        if (!model.vendor_name?.trim()) {
          return <span className='text-subtle-foreground text-xs'>—</span>
        }
        const vendorIcon = model.vendor_icon
          ? getLobeIcon(model.vendor_icon, 12)
          : null
        return (
          <StatusBadge
            label={model.vendor_name}
            autoColor={model.vendor_name}
            size='sm'
            copyable={false}
            showDot={!vendorIcon}
          >
            {vendorIcon ? (
              <>
                <span aria-hidden className='shrink-0'>
                  {vendorIcon}
                </span>
                <span className='min-w-0 wrap-anywhere whitespace-normal'>
                  {model.vendor_name}
                </span>
              </>
            ) : null}
          </StatusBadge>
        )
      },
      enableSorting: false,
    },

    // Tags column
    {
      accessorKey: 'tags',
      meta: {
        detailsBelow: 74,
        hasContent: (model) => parseTags(model.tags).length > 0,
      },
      header: t('Tags'),
      cell: ({ row }) => {
        const tags = parseTags(row.original.tags)
        return (
          <BadgeListCell
            expandable
            multiline
            items={tags.map((tag) => (
              <StatusBadge
                key={tag}
                label={tag}
                autoColor={tag}
                size='sm'
                copyable={false}
              />
            ))}
          />
        )
      },
      enableSorting: false,
    },

    // Endpoints column
    {
      accessorKey: 'supported_endpoint_types',
      meta: {
        detailsBelow: 52.5,
        hasContent: (model) => !!model.supported_endpoint_types?.length,
      },
      header: t('API formats'),
      cell: ({ row }) => {
        const endpoints = row.original.supported_endpoint_types || []
        return (
          <BadgeListCell
            expandable
            multiline
            expandLabel={t('API formats')}
            items={endpoints.map((ep) => (
              <StatusBadge
                key={ep}
                label={getEndpointTypeLabel(ep, t)}
                autoColor={ep}
                size='sm'
                copyable={false}
              />
            ))}
          />
        )
      },
      enableSorting: false,
    },

    // Enable Groups column
    {
      accessorKey: 'enable_groups',
      meta: {
        detailsBelow: 69,
        hasContent: (model) => !!model.enable_groups?.length,
      },
      header: t('Groups'),
      cell: ({ row }) => {
        const groups = row.original.enable_groups || []
        return (
          <BadgeListCell
            expandable
            multiline
            expandLabel={t('Groups')}
            items={groups.map((group) => (
              <GroupBadge key={group} group={group} size='sm' />
            ))}
          />
        )
      },
      enableSorting: false,
    },
  ]
}
