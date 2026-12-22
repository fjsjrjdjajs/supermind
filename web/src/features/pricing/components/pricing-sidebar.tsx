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
import { CaretDownIcon, ArrowCounterClockwiseIcon } from '@phosphor-icons/react'
import { memo, useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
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
import { getModelQuotaType, parseTags } from '../lib/filters'
import type { PricingModel, PricingVendor } from '../types'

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
  tags: string[]
  models: PricingModel[]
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
  onClick: () => void
}) {
  return (
    <Button
      type='button'
      variant={props.active ? 'secondary' : 'outline'}
      size='sm'
      onClick={props.onClick}
      aria-pressed={props.active}
      className={cn(
        'h-auto max-w-full gap-1.5 px-2 py-1 text-xs',
        props.option.value !== FILTER_ALL &&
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
      <span className='truncate'>{props.option.label}</span>
      {(props.option.suffix || props.option.count != null) && (
        <span
          className={cn(
            'rounded-sm px-1.5 py-0.5 font-mono text-2xs tabular-nums',
            props.active
              ? 'bg-background text-foreground'
              : 'bg-muted text-muted-foreground'
          )}
        >
          {props.option.suffix ?? props.option.count}
        </span>
      )}
    </Button>
  )
}

function FilterSection(props: FilterSectionProps) {
  const selected = typeof props.value === 'string' ? [props.value] : props.value
  // The first option is "All". An option no model has would only lead to an
  // empty list, so it shows only while selected (an old link can name it), and
  // a section left with "All" alone has nothing to filter by.
  const options = props.options.filter(
    (option, index) =>
      index === 0 || option.count !== 0 || selected.includes(option.value)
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
      <CollapsibleContent>
        {props.description && (
          <p className='text-muted-foreground mb-2 text-xs'>
            {props.description}
          </p>
        )}
        <div className='flex flex-wrap gap-1.5'>
          {options.map((option) => (
            <FilterChip
              key={option.value}
              option={option}
              active={selected.includes(option.value)}
              onClick={() =>
                props.onChange(
                  selected.length === 1 && selected[0] === option.value
                    ? FILTER_ALL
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
  const counts = useMemo(() => {
    const vendors = new Map<number, number>()
    const vendorNames = new Map<string, number>()
    for (const { name } of props.vendors) {
      vendorNames.set(name, (vendorNames.get(name) ?? 0) + 1)
    }
    const groups = new Map<string, number>()
    const tags = new Map<string, number>()
    const endpoints = new Map<string, number>()
    const quotas = new Map<string, number>()
    for (const model of props.models) {
      if (model.vendor_id) {
        vendors.set(model.vendor_id, (vendors.get(model.vendor_id) ?? 0) + 1)
      }
      for (const group of new Set(model.enable_groups ?? [])) {
        groups.set(group, (groups.get(group) ?? 0) + 1)
      }
      for (const tag of new Set(
        parseTags(model.tags).map((tag) => tag.toLowerCase())
      )) {
        tags.set(tag, (tags.get(tag) ?? 0) + 1)
      }
      for (const endpoint of new Set(model.supported_endpoint_types ?? [])) {
        endpoints.set(endpoint, (endpoints.get(endpoint) ?? 0) + 1)
      }
      const quotaType = getModelQuotaType(model)
      quotas.set(quotaType, (quotas.get(quotaType) ?? 0) + 1)
    }
    return { vendors, vendorNames, groups, tags, endpoints, quotas }
  }, [props.models, props.vendors])

  const vendorOptions: FilterOption[] = [
    {
      value: FILTER_ALL,
      label: t('All Vendors'),
      count: props.models.length,
    },
    ...props.vendors.map((vendor) => ({
      value: String(vendor.id),
      label:
        counts.vendorNames.get(vendor.name) === 1
          ? vendor.name
          : `${vendor.name} #${vendor.id}`,
      count: counts.vendors.get(vendor.id) ?? 0,
      icon: vendor.icon ? getLobeIcon(vendor.icon, 14) : undefined,
    })),
  ]

  const groupOptions: FilterOption[] = [
    {
      value: FILTER_ALL,
      label: t('All Groups'),
    },
    // A group chip shows its price ratio rather than a count, so groups no
    // model is enabled in are left out here instead of by their count.
    ...props.groups
      .filter(
        (group) =>
          (counts.groups.get(group) ?? 0) > 0 || group === props.groupFilter
      )
      .map((group) => ({
        value: group,
        label: getGroupLabel(group, t),
        suffix: formatGroupRatio(props.groupRatios?.[group]),
      })),
  ]

  const quotaOptions = Object.entries(QUOTA_TYPE_LABELS).map(
    ([value, label]) => ({
      value,
      label: t(label),
      count:
        value === QUOTA_TYPES.ALL
          ? props.models.length
          : (counts.quotas.get(value) ?? 0),
    })
  )

  const tagOptions: FilterOption[] = [
    {
      value: FILTER_ALL,
      label: t('All Tags'),
      count: props.models.length,
    },
    ...props.tags.map((tag) => ({
      value: tag,
      label: tag,
      count: counts.tags.get(tag.toLowerCase()) ?? 0,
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
          ? props.models.length
          : (counts.endpoints.get(value) ?? 0),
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
