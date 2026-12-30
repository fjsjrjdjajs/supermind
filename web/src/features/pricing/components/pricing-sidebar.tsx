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
  CaretUpDownIcon,
  ArrowCounterClockwiseIcon,
} from '@phosphor-icons/react'
import { memo, useId, useState, type ReactNode, type RefCallback } from 'react'
import { useTranslation } from 'react-i18next'

import {
  sideDrawerFormClassName,
  sideDrawerHeaderClassName,
} from '@/components/drawer-layout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTrigger,
} from '@/components/ui/popover'
import { SheetHeader, SheetTitle } from '@/components/ui/sheet'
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
  vendorFilter: readonly number[] | string | undefined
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
  filterAnchor?: RefCallback<HTMLElement>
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

function FilterChoice({
  option,
  selected,
  compact = false,
}: {
  option: FilterOption
  selected: boolean
  compact?: boolean
}) {
  const { i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  return (
    <>
      {option.icon && (
        <span aria-hidden='true' className='shrink-0'>
          {option.icon}
        </span>
      )}
      <span className={cn('min-w-0 flex-1 text-start', compact && 'truncate')}>
        {option.label}
      </span>
      {(option.suffix || option.count != null || selected) && (
        <span
          className={cn(
            'min-w-[calc(2ch+0.75rem)] shrink-0 rounded-sm px-1.5 py-0.5 text-center font-mono text-2xs tabular-nums',
            selected
              ? 'bg-background text-foreground'
              : 'bg-muted text-muted-foreground'
          )}
        >
          {option.suffix ?? formatNumber(option.count ?? 0, locale)}
        </span>
      )}
    </>
  )
}

function FilterSection(props: FilterSectionProps) {
  const [open, setOpen] = useState(false)
  const valueId = useId()
  const selected = typeof props.value === 'string' ? [props.value] : props.value
  // Missing options have no models in the catalog. Zero means that the
  // option exists, but conflicts with another selection or the search.
  const options = props.options.filter(
    (option, index) =>
      index === 0 || option.count != null || selected.includes(option.value)
  )
  // A saved link can name a tag or group that has since disappeared.
  // Show the actual selection and let the user remove it in this menu.
  for (const value of selected) {
    if (!options.some((option) => option.value === value)) {
      options.push({ value, label: value, count: 0 })
    }
  }
  if (options.length < 2) return null

  // A legacy provider name can match multiple IDs. Keep every selected name
  // in the summary until the user picks one or resets the filter.
  const matches = options.filter((option) => selected.includes(option.value))
  const current = matches[0] ?? options[0]
  const active = current !== options[0]
  const label =
    matches.length > 1
      ? matches.map((item) => item.label).join(', ')
      : current.label

  return (
    <div className='grid min-w-0 gap-1.5'>
      <span className='text-ui font-medium'>{props.title}</span>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          aria-label={props.title}
          aria-describedby={valueId}
          title={label}
          render={
            <Button
              type='button'
              variant='outline'
              className={cn(
                'w-full min-w-0 gap-2 px-2.5 focus-visible:-outline-offset-2',
                active && 'border-brand-border bg-brand-subtle text-signal'
              )}
            />
          }
        >
          <span
            id={valueId}
            className='flex min-w-0 flex-1 items-center gap-1.5'
          >
            {matches.length > 1 ? (
              <span className='truncate'>{label}</span>
            ) : (
              <FilterChoice option={current} selected={active} compact />
            )}
          </span>
          <CaretUpDownIcon className='text-muted-foreground shrink-0' />
        </PopoverTrigger>
        <PopoverContent
          aria-label={props.title}
          align='start'
          className='@container/options w-96'
        >
          {props.description && (
            <PopoverDescription>{props.description}</PopoverDescription>
          )}
          <div className='grid min-w-0 shrink-0 grid-cols-1 gap-1.5 @min-[19.5rem]/options:grid-cols-2 [&>:first-child]:col-span-full [&>:last-child:nth-child(even)]:col-span-full'>
            {options.map((option, index) => {
              const pressed = selected.includes(option.value)
              const reset = index === 0
              return (
                <Button
                  key={option.value}
                  type='button'
                  variant={pressed ? 'secondary' : 'outline'}
                  size='sm'
                  aria-pressed={pressed}
                  disabled={!pressed && !reset && option.count === 0}
                  title={option.label}
                  className={cn(
                    'h-auto min-h-8 w-full min-w-0 justify-start gap-1.5 px-2 py-1 text-xs wrap-anywhere whitespace-normal',
                    !reset &&
                      'aria-pressed:border-brand-border aria-pressed:bg-brand-subtle aria-pressed:text-signal'
                  )}
                  onClick={() => {
                    setOpen(false)
                    props.onChange(
                      pressed && (selected.length === 1 || !option.count)
                        ? options[0].value
                        : option.value
                    )
                  }}
                >
                  <FilterChoice option={option} selected={pressed && !reset} />
                </Button>
              )
            })}
          </div>
        </PopoverContent>
      </Popover>
    </div>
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

  if (typeof props.vendorFilter === 'string') {
    vendorOptions.push({ value: '', label: props.vendorFilter, count: 0 })
  }

  const groupOptions: FilterOption[] = [
    {
      value: FILTER_ALL,
      label: t('All Groups'),
      count: counts.totals.groups,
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

  const reset = (
    <Button
      type='button'
      variant='ghost'
      size='sm'
      className='focus-visible:-outline-offset-2'
      onClick={props.onClearFilters}
      disabled={!props.hasActiveFilters}
    >
      <ArrowCounterClockwiseIcon />
      {t('Reset')}
    </Button>
  )

  return (
    <aside
      ref={props.embedded ? undefined : props.filterAnchor}
      className={cn(
        'min-w-0',
        props.embedded && 'flex min-h-0 flex-1 flex-col',
        props.className
      )}
    >
      {props.embedded ? (
        <SheetHeader
          className={sideDrawerHeaderClassName(
            'flex-row items-center justify-between py-3 sm:py-3'
          )}
        >
          <SheetTitle>{t('Filter')}</SheetTitle>
          {reset}
        </SheetHeader>
      ) : (
        <div className='mb-3 flex min-h-8 items-center justify-between gap-2'>
          <h2 className='text-foreground text-ui font-semibold'>
            {props.hasActiveFilters ? (
              <Badge>{t('Filters active')}</Badge>
            ) : (
              t('Filter')
            )}
          </h2>
          {reset}
        </div>
      )}

      <div
        className={
          props.embedded
            ? sideDrawerFormClassName(
                'grid grid-cols-1 content-start gap-4 min-[28rem]:[@media(max-height:30rem)]:grid-cols-2 [&>:last-child:nth-child(odd)]:col-span-full'
              )
            : 'grid gap-4'
        }
      >
        <FilterSection
          title={t('Groups')}
          value={props.groupFilter}
          options={groupOptions}
          onChange={props.onGroupChange}
        />
        <FilterSection
          title={t('Model vendors')}
          value={
            typeof props.vendorFilter === 'string'
              ? ''
              : (props.vendorFilter?.map(String) ?? FILTER_ALL)
          }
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
