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
  CaretDownIcon,
  ArrowCounterClockwiseIcon,
  SquaresFourIcon,
} from '@phosphor-icons/react'
import { memo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { getGroupLabel } from '@/lib/group-options'
import { getLobeIcon } from '@/lib/lobe-icon'
import { cn } from '@/lib/utils'

import {
  ENDPOINT_TYPES,
  FILTER_ALL,
  QUOTA_TYPES,
  getEndpointTypeLabel,
  QUOTA_TYPE_LABELS,
} from '../constants'
import type { PricingFilterCounts } from '../lib/filters'
import type { PricingVendor } from '../types'

type FilterOption = {
  value: string
  label: string
  count?: number
  suffix?: string
  icon?: ReactNode
}

type FilterSectionProps = {
  title: string
  description?: string
  value: string | readonly string[]
  options: FilterOption[]
  onChange: (value: string) => void
}

export interface PricingSidebarProps {
  quotaTypeFilter: string
  endpointTypeFilter: string
  vendorFilter: readonly number[] | undefined
  groupFilter: string
  tagFilter: string
  onQuotaTypeChange: (value: string) => void
  onEndpointTypeChange: (value: string) => void
  onVendorChange: (id: number | undefined) => void
  onGroupChange: (value: string) => void
  onTagChange: (value: string) => void
  vendors: PricingVendor[]
  groups: string[]
  groupRatios?: Record<string, number>
  filterCounts: PricingFilterCounts
  hasActiveFilters: boolean
  onClearFilters: () => void
  className?: string
  embedded?: boolean
}

function formatGroupRatio(ratio: number | undefined): string | undefined {
  if (ratio == null) return undefined
  const formatted = Number.isInteger(ratio)
    ? ratio.toString()
    : ratio.toFixed(3).replace(/0+$/, '').replace(/\.$/, '')
  return `x${formatted}`
}

function FilterChip(props: {
  option: FilterOption
  active: boolean
  reset: boolean
  onClick: () => void
}) {
  const { i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const disabled = !props.active && !props.reset && props.option.count === 0
  return (
    <Button
      type='button'
      variant={props.active ? 'secondary' : 'outline'}
      size='sm'
      onClick={props.onClick}
      disabled={disabled}
      aria-pressed={props.active}
      className={cn(
        'h-auto min-h-8 w-full min-w-0 justify-start gap-1.5 px-2 py-1 text-xs',
        !props.reset &&
          'aria-pressed:border-brand-border aria-pressed:bg-brand-subtle aria-pressed:text-signal'
      )}
      title={props.option.label}
    >
      {props.option.icon && (
        // The label names the option; a logo's own SVG title would repeat it.
        <span aria-hidden='true' className='shrink-0'>
          {props.option.icon}
        </span>
      )}
      <span className='min-w-0 text-start max-md:wrap-anywhere max-md:whitespace-normal md:truncate'>
        {props.option.label}
      </span>
      {(props.option.suffix || props.option.count != null || !props.reset) && (
        <span
          className={cn(
            'ms-auto min-w-[calc(2ch+0.75rem)] shrink-0 rounded-sm px-1.5 py-0.5 text-center font-mono text-2xs tabular-nums',
            props.active
              ? 'bg-background text-foreground'
              : 'bg-muted text-muted-foreground'
          )}
        >
          {props.option.suffix ?? formatNumber(props.option.count ?? 0, locale)}
        </span>
      )}
    </Button>
  )
}

function FilterSection(props: FilterSectionProps) {
  const selected = typeof props.value === 'string' ? [props.value] : props.value
  // Missing options have no models in the catalog. Zero means that the
  // option exists, but conflicts with another selection or the search.
  const options = props.options.filter(
    (option, index) =>
      index === 0 || option.count != null || selected.includes(option.value)
  )
  if (options.length < 2) return null

  return (
    <Collapsible defaultOpen className='border-b pb-3 last:border-b-0'>
      <CollapsibleTrigger className='group flex w-full items-center justify-between py-2.5 text-left'>
        <span className='text-foreground text-sm font-semibold'>
          {props.title}
        </span>
        <CaretDownIcon className='text-muted-foreground size-4 transition-transform group-data-[panel-open]:rotate-180' />
      </CollapsibleTrigger>
      <CollapsibleContent className='@container/options'>
        {props.description && (
          <p className='text-muted-foreground mb-2 text-xs'>
            {props.description}
          </p>
        )}
        <div className='grid grid-cols-1 gap-1.5 @min-[19.5rem]/options:grid-cols-2 [&>:first-child]:col-span-full [&>:last-child:nth-child(even)]:col-span-full'>
          {options.map((option, index) => (
            <FilterChip
              key={option.value}
              option={option}
              reset={index === 0}
              active={selected.includes(option.value)}
              onClick={() =>
                props.onChange(
                  selected.includes(option.value) &&
                    (selected.length === 1 || !option.count)
                    ? options[0].value
                    : option.value
                )
              }
            />
          ))}
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}

export const PricingSidebar = memo(function PricingSidebar(
  props: PricingSidebarProps
) {
  const { t } = useTranslation()
  const counts = props.filterCounts
  const vendorNames = new Map<string, number>()
  for (const { name } of props.vendors) {
    vendorNames.set(name, (vendorNames.get(name) ?? 0) + 1)
  }

  const vendorOptions: FilterOption[] = [
    {
      value: FILTER_ALL,
      label: t('All Vendors'),
      count: counts.totals.vendors,
      icon: <SquaresFourIcon className='size-3.5' />,
    },
    ...props.vendors.map((vendor) => ({
      value: String(vendor.id),
      label:
        vendorNames.get(vendor.name) === 1
          ? vendor.name
          : `${vendor.name} #${vendor.id}`,
      count: counts.vendors.get(String(vendor.id)),
      icon: getLobeIcon(vendor.icon || vendor.name[0], 14),
    })),
  ]

  const groupOptions: FilterOption[] = [
    {
      value: FILTER_ALL,
      label: t('All Groups'),
    },
    ...props.groups.map((group) => ({
      value: group,
      label: getGroupLabel(group, t),
      count: counts.groups.get(group),
      suffix: formatGroupRatio(props.groupRatios?.[group]),
    })),
  ]

  const quotaOptions = Object.entries(QUOTA_TYPE_LABELS).map(
    ([value, label]) => ({
      value,
      label: t(label),
      count:
        value === QUOTA_TYPES.ALL
          ? counts.totals.quotas
          : counts.quotas.get(value),
    })
  )

  const tagOptions: FilterOption[] = [
    {
      value: '',
      label: t('All Tags'),
      count: counts.totals.tags,
    },
    ...[...counts.tags.keys()]
      .sort((a, b) => a.localeCompare(b))
      .map((tag) => ({
        value: tag,
        label: tag,
        count: counts.tags.get(tag),
      })),
  ]

  const availableEndpoints = new Set([
    ENDPOINT_TYPES.ALL,
    ...counts.endpoints.keys(),
    props.endpointTypeFilter,
  ])
  const endpointOptions: FilterOption[] = [...availableEndpoints].map(
    (value) => ({
      value,
      label: getEndpointTypeLabel(value, t),
      count:
        value === ENDPOINT_TYPES.ALL
          ? counts.totals.endpoints
          : counts.endpoints.get(value),
    })
  )

  return (
    <aside className={cn('min-w-0', props.className)}>
      <div className='mb-2.5 flex items-center justify-between gap-2'>
        {!props.embedded && (
          <h2 className='text-foreground text-ui font-semibold'>
            {t('Filter')}
          </h2>
        )}
        <Button
          type='button'
          variant='ghost'
          size='sm'
          className='ml-auto'
          onClick={props.onClearFilters}
          disabled={!props.hasActiveFilters}
        >
          <ArrowCounterClockwiseIcon />
          {t('Reset')}
        </Button>
      </div>

      {props.hasActiveFilters && (
        <Badge className='mb-3'>{t('Filters active')}</Badge>
      )}

      <div className='flex flex-col gap-1'>
        <FilterSection
          title={t('Groups')}
          value={props.groupFilter}
          options={groupOptions}
          onChange={props.onGroupChange}
        />
        <FilterSection
          title={t('Model vendors')}
          value={props.vendorFilter?.map(String) ?? FILTER_ALL}
          options={vendorOptions}
          onChange={(value) =>
            props.onVendorChange(
              value === FILTER_ALL ? undefined : Number(value)
            )
          }
        />
        <FilterSection
          title={t('Model Tags')}
          value={props.tagFilter}
          options={tagOptions}
          onChange={props.onTagChange}
        />
        <FilterSection
          title={t('Pricing Type')}
          value={props.quotaTypeFilter}
          options={quotaOptions}
          onChange={props.onQuotaTypeChange}
        />
        <FilterSection
          title={t('API formats')}
          description={t('A model can accept requests in several API formats.')}
          value={props.endpointTypeFilter}
          options={endpointOptions}
          onChange={props.onEndpointTypeChange}
        />
      </div>
    </aside>
  )
})
