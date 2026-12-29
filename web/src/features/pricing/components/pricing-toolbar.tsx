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
  ArrowsDownUpIcon,
  CheckIcon,
  FunnelIcon,
  SlidersHorizontalIcon,
} from '@phosphor-icons/react'
import { useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'

import { DataTableViewModeToggle } from '@/components/data-table'
import {
  sideDrawerContentClassName,
  sideDrawerFormClassName,
  sideDrawerHeaderClassName,
} from '@/components/drawer-layout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover'
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useIsMobile } from '@/hooks/use-mobile'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import {
  CATALOG_CONTROLS_WIDTH,
  getSortLabels,
  SORT_OPTIONS,
  type SortOption,
  type ViewMode,
} from '../constants'
import type { PricingFilterCounts } from '../lib/filters'
import type { PricingVendor, TokenUnit } from '../types'
import { PricingSidebar } from './pricing-sidebar'

export interface PricingToolbarProps {
  filteredCount: number
  totalCount?: number
  sortBy: string
  onSortChange: (value: string) => void
  tokenUnit: TokenUnit
  onTokenUnitChange: (value: TokenUnit) => void
  showRechargePrice: boolean
  onRechargePriceChange: (value: boolean) => void
  viewMode: ViewMode
  onViewModeChange: (value: ViewMode) => void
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
  activeFilterCount: number
  onClearFilters: () => void
}

export function PricingToolbar(props: PricingToolbarProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false)
  const mobile = useIsMobile()
  const sortLabels = getSortLabels(t)
  const compactSortLabels = getSortLabels(t, true)

  const priceSelectorClass = cn(
    '[&>button[aria-pressed=true]]:bg-brand-subtle [&>button[aria-pressed=true]]:text-signal',
    mobile ? 'w-full [&>button]:flex-1' : 'h-8 [&>button]:h-8'
  )
  const displayControls = (
    <>
      <ToggleGroup
        className={cn(
          priceSelectorClass,
          !mobile && 'w-full [&>button]:flex-auto'
        )}
        value={[props.showRechargePrice ? 'recharge' : 'standard']}
        onValueChange={(values) => {
          if (values.length > 0) {
            props.onRechargePriceChange(values[0] === 'recharge')
          }
        }}
        variant='outline'
        size='sm'
        aria-label={t('Price display mode')}
      >
        <ToggleGroupItem value='standard'>{t('Standard')}</ToggleGroupItem>
        <ToggleGroupItem value='recharge'>{t('Recharge')}</ToggleGroupItem>
      </ToggleGroup>
      {mobile && (
        <span className='text-muted-foreground text-xs'>{t('Token unit')}</span>
      )}
      <ToggleGroup
        className={priceSelectorClass}
        value={[props.tokenUnit]}
        onValueChange={(values) => {
          if (values[0] === 'M' || values[0] === 'K') {
            props.onTokenUnitChange(values[0])
          }
        }}
        variant='outline'
        size='sm'
        aria-label={t('Token unit')}
      >
        <ToggleGroupItem value='M'>/1M</ToggleGroupItem>
        <ToggleGroupItem value='K'>/1K</ToggleGroupItem>
      </ToggleGroup>
    </>
  )

  return (
    <div className='border-b pb-3'>
      <div className='flex flex-wrap items-center justify-between gap-3 max-md:gap-2'>
        <div className='flex items-center gap-2 max-md:contents'>
          <Button
            type='button'
            variant='outline'
            size='sm'
            onClick={() => setMobileFiltersOpen(true)}
            className='h-8 gap-1.5 max-lg:px-2 max-md:order-1 xl:hidden'
          >
            <FunnelIcon className='size-4' />
            <span className='max-lg:sr-only'>{t('Filter')}</span>
            {props.activeFilterCount > 0 && (
              <Badge className='text-2xs ml-0.5 size-5 justify-center p-0'>
                {props.activeFilterCount}
              </Badge>
            )}
          </Button>

          <div
            role='status'
            className='text-muted-foreground flex items-baseline gap-1 text-sm max-md:me-auto'
          >
            {/* The count sits inside the sentence, so each language puts the
                noun in the form its number takes ("Моделей: 12"). */}
            <span>
              <Trans
                t={t}
                i18nKey={
                  props.filteredCount === 1
                    ? '<count>{{number}}</count> model'
                    : '<count>{{number}}</count> models'
                }
                values={{ number: formatNumber(props.filteredCount, locale) }}
                components={{
                  count: (
                    <span className='text-foreground font-semibold tabular-nums' />
                  ),
                }}
              />
            </span>
            {props.totalCount != null &&
              props.filteredCount !== props.totalCount && (
                <span className='text-subtle-foreground text-xs'>
                  / {formatNumber(props.totalCount, locale)}
                </span>
              )}
          </div>
        </div>

        <div
          className={cn(
            'min-w-0 items-center gap-2',
            mobile
              ? 'flex flex-wrap max-md:order-2'
              : [
                  CATALOG_CONTROLS_WIDTH,
                  'ms-auto grid grid-cols-[minmax(max-content,1fr)_auto_minmax(0,0.78fr)_auto]',
                ]
          )}
        >
          {mobile ? (
            <Popover>
              <PopoverTrigger
                render={
                  <Button
                    type='button'
                    variant='outline'
                    size='icon-sm'
                    className='size-8'
                    aria-label={t('Display Options')}
                  />
                }
              >
                <SlidersHorizontalIcon />
              </PopoverTrigger>
              <PopoverContent
                align='end'
                collisionPadding={16}
                className='max-w-[calc(100vw-2rem)] gap-2 p-4'
              >
                <PopoverTitle>{t('Display Options')}</PopoverTitle>
                <span className='text-muted-foreground text-xs'>
                  {t('Price display mode')}
                </span>
                {displayControls}
                <label className='text-muted-foreground grid gap-2 text-xs'>
                  {t('Sort')}
                  <NativeSelect
                    aria-label={t('Sort')}
                    className='w-full'
                    value={props.sortBy}
                    onChange={(event) =>
                      props.onSortChange(event.currentTarget.value)
                    }
                  >
                    {Object.entries(compactSortLabels).map(([value, label]) => (
                      <NativeSelectOption
                        key={value}
                        value={value}
                        aria-label={sortLabels[value as SortOption]}
                      >
                        {label}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </label>
              </PopoverContent>
            </Popover>
          ) : (
            <>
              {displayControls}
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger
                  render={
                    <Button
                      type='button'
                      variant='outline'
                      size='sm'
                      className='h-8 w-full min-w-0 gap-1.5 px-2 text-xs'
                      aria-label={
                        sortLabels[props.sortBy as SortOption] || t('Sort')
                      }
                    />
                  }
                >
                  {props.sortBy === SORT_OPTIONS.NAME && (
                    <ArrowsDownUpIcon className='size-3.5' />
                  )}
                  <span>
                    {compactSortLabels[props.sortBy as SortOption] || t('Sort')}
                  </span>
                </DropdownMenuTrigger>
                <DropdownMenuContent align='end' className='w-44'>
                  <DropdownMenuGroup>
                    {Object.entries(sortLabels).map(([value, label]) => (
                      <DropdownMenuItem
                        key={value}
                        onClick={() => props.onSortChange(value)}
                        className='gap-2'
                      >
                        <CheckIcon
                          className={cn(
                            'size-4 shrink-0',
                            props.sortBy === value ? 'opacity-100' : 'opacity-0'
                          )}
                        />
                        {label}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          )}
          <DataTableViewModeToggle
            mobileList={mobile}
            value={props.viewMode}
            onChange={props.onViewModeChange}
          />
        </div>
      </div>

      <Sheet open={mobileFiltersOpen} onOpenChange={setMobileFiltersOpen}>
        <SheetContent
          side='left'
          className={sideDrawerContentClassName('sm:max-w-md')}
        >
          <SheetHeader className={sideDrawerHeaderClassName()}>
            <SheetTitle>{t('Filter')}</SheetTitle>
          </SheetHeader>
          <div className={sideDrawerFormClassName('gap-0')}>
            <PricingSidebar
              embedded
              quotaTypeFilter={props.quotaTypeFilter}
              endpointTypeFilter={props.endpointTypeFilter}
              vendorFilter={props.vendorFilter}
              groupFilter={props.groupFilter}
              tagFilter={props.tagFilter}
              onQuotaTypeChange={props.onQuotaTypeChange}
              onEndpointTypeChange={props.onEndpointTypeChange}
              onVendorChange={props.onVendorChange}
              onGroupChange={props.onGroupChange}
              onTagChange={props.onTagChange}
              vendors={props.vendors}
              groups={props.groups}
              groupRatios={props.groupRatios}
              filterCounts={props.filterCounts}
              hasActiveFilters={props.hasActiveFilters}
              onClearFilters={props.onClearFilters}
            />
          </div>
        </SheetContent>
      </Sheet>
    </div>
  )
}
