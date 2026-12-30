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
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import {
  BadgeListCell,
  TruncatedCell,
  DataTableSelectAllCheckbox,
} from '@/components/data-table'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from '@/components/ui/tooltip'
import {
  useCanEditModelPricing,
  type ModelPricingConfig,
} from '@/features/model-pricing/api'
import { modelPricingDisplay } from '@/features/model-pricing/pricing'
import { ModelPriceCell } from '@/features/pricing/components/model-price-cell'
import { useIsMobile } from '@/hooks/use-mobile'
import { formatTimestampToDate } from '@/lib/format'
import { getLobeIcon } from '@/lib/lobe-icon'

import { getNameRuleConfig } from '../constants'
import {
  parseModelTags,
  formatEndpointsDisplay,
  getModelChannelState,
  modelVendorChoice,
  vendorAssignmentLabel,
} from '../lib'
import type { Model, Vendor } from '../types'
import { DataTableRowActions } from './data-table-row-actions'
import { DescriptionCell } from './description-cell'
import { ModelSquareStatus } from './model-square-status'
import { useModels } from './models-provider'

const EMPTY_VENDORS: Vendor[] = []

export function useModelsColumns(
  vendors: Vendor[] = EMPTY_VENDORS,
  pricing?: ModelPricingConfig,
  pricingState?: 'loading' | 'error'
): ColumnDef<Model>[] {
  const { t } = useTranslation()
  const canPrice = useCanEditModelPricing()
  const mobile = useIsMobile()
  const { setCurrentRow, setOpen } = useModels()
  const vendorMap = useMemo(
    () => new Map(vendors.map((vendor) => [vendor.id, vendor])),
    [vendors]
  )
  const priceMap = useMemo(
    () =>
      new Map(pricing?.entries.map((entry) => [entry.model_name, entry]) ?? []),
    [pricing]
  )
  return useMemo<ColumnDef<Model>[]>(() => {
    const nameClass = mobile
      ? 'min-w-0 wrap-anywhere whitespace-normal'
      : 'truncate'
    const rules = getNameRuleConfig(t)
    const vendorName = (model: Model) => {
      const choice = modelVendorChoice(model)
      if (choice === 'auto') {
        const name =
          model.name_rule === 0 ? model.display_vendor?.name : undefined
        return vendorAssignmentLabel(t, name, true)
      }
      if (!choice) return t('No vendor')
      const name =
        vendorMap.get(choice)?.name ?? t('Vendor #{{id}}', { id: choice })
      return model.id ? name : t('Inherited from {{vendor}}', { vendor: name })
    }
    return [
      {
        id: 'select',
        header: ({ table }) => <DataTableSelectAllCheckbox table={table} />,
        cell: ({ row }) => (
          <Checkbox
            checked={row.getIsSelected()}
            onCheckedChange={(value) => row.toggleSelected(Boolean(value))}
            aria-label={t('Select {{name}}', { name: row.original.model_name })}
          />
        ),
        size: 40,
        enableSorting: false,
        enableHiding: false,
      },
      {
        accessorKey: 'model_name',
        header: t('Model'),
        size: 310,
        minSize: 250,
        enableHiding: false,
        meta: { mobileTitle: true },
        cell: ({ row }) => {
          const model = row.original
          const vendor = vendorMap.get(model.vendor_id ?? 0)
          const label = vendorName(model)
          const automatic =
            model.name_rule === 0 && modelVendorChoice(model) === 'auto'
          const iconKey =
            model.icon ||
            (automatic ? model.display_vendor?.icon : vendor?.icon) ||
            model.model_name[0]
          return (
            <div className='grid w-full max-w-80 min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-2.5 py-1 @max-[75rem]/table:in-data-[slot=table-cell]:max-w-60 @max-[54rem]/table:in-data-[slot=table-cell]:max-w-48'>
              <span
                aria-hidden='true'
                className='grid size-6 place-items-center'
              >
                {getLobeIcon(iconKey, 24)}
              </span>
              <div className='min-w-0'>
                <div className='flex min-w-0 items-center gap-1'>
                  <Button
                    variant='link'
                    className='text-foreground h-auto min-w-0 shrink justify-start p-0 text-start font-mono text-sm'
                    title={model.model_name}
                    onClick={() => {
                      setCurrentRow(model)
                      setOpen('update-model')
                    }}
                  >
                    <span className={nameClass}>{model.model_name}</span>
                  </Button>
                  <CopyButton
                    value={model.model_name}
                    className='size-6 shrink-0'
                  />
                </div>
                <div className='text-muted-foreground mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs'>
                  {!model.id && (
                    <span className='shrink-0'>{t('Missing metadata')}</span>
                  )}
                  <span className={nameClass} title={label}>
                    {label}
                  </span>
                  {model.name_rule !== 0 && (
                    <span className='shrink-0'>
                      {rules[model.name_rule as 0 | 1 | 2 | 3]?.label} ·{' '}
                      {model.matched_count ?? 0}
                    </span>
                  )}
                </div>
              </div>
            </div>
          )
        },
      },
      {
        id: 'pricing',
        header: mobile ? t('Price') : t('Pricing'),
        meta: { label: t('Pricing'), detailsBelow: 544 },
        size: 225,
        enableSorting: false,
        cell: ({ row }) => {
          if (!canPrice) {
            return (
              <span className='text-muted-foreground text-xs'>
                {t('Super admin')}
              </span>
            )
          }
          if (row.original.name_rule !== 0) {
            return (
              <span className='text-muted-foreground text-xs'>
                {t('Per matched model')}
              </span>
            )
          }
          if (pricingState) {
            return (
              <span className='text-muted-foreground text-xs'>
                {pricingState === 'error'
                  ? t('Failed to load model pricing')
                  : t('Loading...')}
              </span>
            )
          }
          const entry = priceMap.get(row.original.model_name)
          return (
            <Button
              variant='ghost'
              className='h-auto w-full max-w-full min-w-0 justify-start px-0 py-1 text-left font-normal wrap-anywhere whitespace-normal hover:bg-transparent in-data-[slot=table-cell]:justify-center-safe'
              onClick={() => {
                setCurrentRow(row.original)
                setOpen('price-model')
              }}
            >
              {/* The accessible name keeps the visible price (WCAG 2.5.3). */}
              <span className='sr-only'>
                {t('View pricing for {{model}}', {
                  model: row.original.model_name,
                })}
                ,{' '}
              </span>
              <ModelPriceCell
                model={modelPricingDisplay(
                  entry ?? {
                    model_name: row.original.model_name,
                    effective: {},
                  }
                )}
                options={{ tokenUnit: 'M' }}
                showExpression={false}
              />
            </Button>
          )
        },
      },
      {
        accessorKey: 'square_state',
        header: t('Model square visibility'),
        size: 115,
        enableSorting: false,
        meta: { mobileBadge: true, detailsBelow: 656 },
        cell: ({ row }) => <ModelSquareStatus model={row.original} />,
      },
      {
        id: 'connections',
        header: t('Channels and groups'),
        meta: { detailsBelow: 864 },
        size: 180,
        enableSorting: false,
        cell: ({ row }) => {
          const state = getModelChannelState(row.original)
          return (
            <div className='min-w-0 text-sm'>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <span
                      tabIndex={0}
                      title={t(state.description)}
                      aria-description={t(state.description)}
                      className='block whitespace-normal sm:truncate'
                    />
                  }
                >
                  {t('Channels {{channels}} · Groups {{groups}}', {
                    channels:
                      row.original.available_channel_count ??
                      row.original.bound_channels?.length ??
                      0,
                    groups: row.original.enable_groups?.length ?? 0,
                  })}
                </TooltipTrigger>
                <TooltipContent role='tooltip'>
                  {t(state.description)}
                </TooltipContent>
              </Tooltip>
            </div>
          )
        },
      },
      {
        accessorKey: 'tags',
        header: t('Tags'),
        size: 180,
        enableSorting: false,
        meta: {
          mobileHidden: true,
          detailsBelow: 1120,
          hasContent: (model) => parseModelTags(model.tags ?? '').length > 0,
        },
        cell: ({ row }) => (
          <BadgeListCell
            expandable
            max={1}
            items={parseModelTags(row.original.tags ?? '').map((tag) => (
              <StatusBadge key={tag} label={tag} variant='neutral' size='sm' />
            ))}
          />
        ),
      },
      {
        accessorKey: 'sync_official',
        header: t('Sync policy'),
        size: 145,
        enableSorting: false,
        meta: {
          mobileHidden: true,
          label: t('Sync policy'),
          detailsBelow: 1200,
          hasContent: (model) => model.id > 0,
        },
        cell: ({ row }) => (
          <span className='text-muted-foreground text-sm whitespace-normal'>
            {row.original.id > 0 &&
              (row.original.sync_official
                ? t('Allow updates')
                : t('Keep local'))}
            {!row.original.id && '—'}
          </span>
        ),
      },
      {
        id: 'actions',
        header: t('Actions'),
        enableSorting: false,
        enableHiding: false,
        size: canPrice ? 170 : 105,
        cell: ({ row }) => <DataTableRowActions row={row} />,
      },
      {
        accessorKey: 'status',
        header: t('Display policy'),
        enableHiding: false,
        enableSorting: false,
        cell: ({ row }) =>
          row.original.status === 1 ? t('Allowed') : t('Not listed'),
      },
      {
        accessorKey: 'id',
        header: t('ID'),
        cell: ({ row }) => row.original.id || '—',
        size: 65,
        meta: { mobileHidden: true },
      },
      {
        accessorKey: 'vendor_id',
        header: t('Model vendor'),
        size: 150,
        enableSorting: false,
        cell: ({ row }) => (
          <TruncatedCell>{vendorName(row.original)}</TruncatedCell>
        ),
        meta: { mobileHidden: true },
      },
      {
        accessorKey: 'name_rule',
        header: t('Match Type'),
        size: 100,
        enableSorting: false,
        cell: ({ row }) =>
          rules[row.original.name_rule as 0 | 1 | 2 | 3]?.label,
        meta: { mobileHidden: true },
      },
      {
        accessorKey: 'description',
        header: t('Description'),
        size: 180,
        enableSorting: false,
        cell: ({ row }) => (
          <DescriptionCell
            modelName={row.original.model_name}
            description={row.original.description ?? ''}
          />
        ),
        meta: { mobileHidden: true },
      },
      {
        accessorKey: 'endpoints',
        header: t('Custom endpoints'),
        size: 180,
        enableSorting: false,
        cell: ({ row }) => (
          <BadgeListCell
            expandable
            expandLabel={t('Supported endpoints')}
            items={formatEndpointsDisplay(row.original.endpoints ?? '').map(
              (endpoint) => (
                <StatusBadge
                  key={endpoint}
                  label={endpoint}
                  variant='neutral'
                />
              )
            )}
          />
        ),
        meta: { mobileHidden: true },
      },
      {
        accessorKey: 'created_time',
        header: t('Created'),
        size: 160,
        cell: ({ row }) =>
          row.original.id
            ? formatTimestampToDate(row.original.created_time)
            : '—',
        meta: { mobileHidden: true },
      },
      {
        accessorKey: 'updated_time',
        header: t('Updated'),
        size: 160,
        cell: ({ row }) =>
          row.original.id
            ? formatTimestampToDate(row.original.updated_time)
            : '—',
        meta: { mobileHidden: true },
      },
    ]
  }, [
    t,
    mobile,
    canPrice,
    vendorMap,
    priceMap,
    pricingState,
    setCurrentRow,
    setOpen,
  ])
}
