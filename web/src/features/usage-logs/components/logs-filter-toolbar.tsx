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
  CircleNotchIcon,
  FunnelSimpleIcon,
} from '@phosphor-icons/react'
import type { Table } from '@tanstack/react-table'
import { useState, type ComponentProps, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import {
  DataTableMobileFilterPanel,
  DataTableViewOptions,
} from '@/components/data-table'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
  DrawerTrigger,
} from '@/components/ui/drawer'
import { Input } from '@/components/ui/input'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet'
import { useIsMobile } from '@/hooks/use-mobile'
import { cn } from '@/lib/utils'

interface LogsFilterToolbarProps<TData> {
  table: Table<TData>
  primaryFilters: ReactNode
  advancedFilters?: ReactNode
  compactMobile?: boolean
  insideSheet?: boolean
  mobilePinnedFilters?: ReactNode
  mobileFilters?: ReactNode
  mobileFilterCount?: number
  stats?: ReactNode
  actionStart?: ReactNode
  actionEnd?: ReactNode
  hasActiveFilters: boolean
  hasAdvancedActiveFilters?: boolean
  advancedFilterCount?: number
  searchLoading?: boolean
  searchDisabled?: boolean
  onReset: () => void
  onSearch: () => void
  className?: string
}

interface LogsFilterFieldProps {
  children: ReactNode
  wide?: boolean
  className?: string
}

export function LogsFilterField(props: LogsFilterFieldProps) {
  return (
    <div
      className={cn(
        'min-w-0 [&_[data-slot=select-trigger]]:w-full [&_[data-slot=select-trigger]]:text-sm [&_[data-slot=select-value]]:leading-5',
        props.wide
          ? '@max-[60rem]/toolbar:col-span-full in-data-[slot=log-filter-row]:flex-[2_1_19.5rem] @max-3xl/toolbar:in-data-[slot=log-filter-row]:basis-full'
          : 'in-data-[slot=log-filter-row]:flex-[1_1_var(--log-filter-basis,7rem)]',
        props.className
      )}
    >
      {props.children}
    </div>
  )
}

export function LogsFilterInput(props: ComponentProps<typeof Input>) {
  return (
    <Input
      {...props}
      autoComplete='off'
      className={cn('h-8 min-w-0 text-sm leading-5', props.className)}
    />
  )
}

export function LogsFilterToolbar<TData>(props: LogsFilterToolbarProps<TData>) {
  const { t } = useTranslation()
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false)
  const isMobile = useIsMobile()

  const hasAdvancedFilters = props.advancedFilters != null
  const activeAdvancedCount =
    props.advancedFilterCount ?? (props.hasAdvancedActiveFilters ? 1 : 0)
  const activeMobileFilterCount = props.mobileFilterCount ?? activeAdvancedCount

  const handleMobileReset = () => {
    props.onReset()
    setMobileFiltersOpen(false)
  }

  const handleMobileSearch = () => {
    props.onSearch()
    setMobileFiltersOpen(false)
  }

  const advancedToggle = hasAdvancedFilters ? (
    <Button
      type='button'
      variant='ghost'
      onClick={() => setAdvancedOpen((open) => !open)}
      aria-expanded={advancedOpen}
      className={cn(
        'text-muted-foreground hover:text-foreground gap-1 px-2',
        props.hasAdvancedActiveFilters &&
          !advancedOpen &&
          'text-signal hover:text-signal'
      )}
    >
      {advancedOpen ? t('Collapse') : t('Expand')}
      {activeAdvancedCount > 0 && (
        <Badge tone='brand' className='ml-0.5 size-5 p-0 font-mono'>
          {activeAdvancedCount}
        </Badge>
      )}
      <CaretDownIcon
        className={cn(
          'size-3.5 transition-transform duration-200',
          advancedOpen && 'rotate-180'
        )}
      />
    </Button>
  ) : null

  if (isMobile && props.mobilePinnedFilters != null) {
    // An access history sheet and its filter must share one modal stack.
    // A standalone log page keeps its swipeable drawer.
    const Root = props.insideSheet ? Sheet : Drawer
    const Title = props.insideSheet ? SheetTitle : DrawerTitle
    const Description = props.insideSheet ? SheetDescription : DrawerDescription
    const trigger = (
      <Button
        type='button'
        variant='ghost'
        aria-label={t('Filter')}
        className={cn(
          'text-muted-foreground hover:text-foreground gap-1 px-2',
          props.compactMobile &&
            'min-h-9 gap-1.5 @max-[22rem]/toolbar:min-w-9 @max-[22rem]/toolbar:gap-0.5 @max-[22rem]/toolbar:px-1',
          activeMobileFilterCount > 0 && 'text-signal hover:text-signal'
        )}
      >
        <FunnelSimpleIcon className='hidden @max-[22rem]/toolbar:block' />
        <span className='@max-[22rem]/toolbar:hidden'>{t('Filter')}</span>
        {activeMobileFilterCount > 0 && (
          <Badge
            tone='brand'
            className='size-5 p-0 font-mono @max-[22rem]/toolbar:size-4'
          >
            {activeMobileFilterCount}
          </Badge>
        )}
      </Button>
    )
    const filters = (
      <div className='mx-auto flex min-h-0 w-full max-w-md flex-auto flex-col overflow-hidden'>
        <div className='border-border/70 flex flex-col gap-1 border-b px-4 py-3 text-center'>
          <Title className='text-title font-medium'>{t('Filter')}</Title>
          <Description className='text-muted-foreground text-ui'>
            {t('Adjust filters, then search to refresh the logs.')}
          </Description>
        </div>
        <div className='flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-4 py-3'>
          {props.mobileFilters ?? (
            <>
              {props.primaryFilters}
              {props.advancedFilters}
            </>
          )}
        </div>
        <div className='border-border/70 grid grid-cols-2 gap-2 border-t px-4 py-3'>
          <Button
            type='button'
            variant='outline'
            onClick={handleMobileReset}
            disabled={!props.hasActiveFilters}
          >
            {t('Reset')}
          </Button>
          <Button
            type='button'
            onClick={handleMobileSearch}
            disabled={props.searchLoading || props.searchDisabled}
          >
            {props.searchLoading && (
              <CircleNotchIcon className='animate-spin' />
            )}
            {t('Search')}
          </Button>
        </div>
      </div>
    )
    return (
      <Root open={mobileFiltersOpen} onOpenChange={setMobileFiltersOpen}>
        <DataTableMobileFilterPanel
          compact={props.compactMobile}
          className={props.className}
          actions={
            <>
              {props.actionStart}
              {props.insideSheet ? (
                <SheetTrigger render={trigger} />
              ) : (
                <DrawerTrigger asChild>{trigger}</DrawerTrigger>
              )}
              <Button
                type='button'
                onClick={props.onSearch}
                disabled={props.searchLoading || props.searchDisabled}
                aria-busy={props.searchLoading}
                className={cn(
                  '@max-[22rem]/toolbar:px-1.5',
                  props.compactMobile && 'grow @max-[18rem]/toolbar:px-0.5'
                )}
              >
                {props.searchLoading && (
                  <CircleNotchIcon
                    className={cn(
                      'animate-spin',
                      props.compactMobile && '@max-[20rem]/toolbar:hidden'
                    )}
                  />
                )}
                {t('Search')}
              </Button>
              {props.actionEnd}
              <DataTableViewOptions table={props.table} mobileList />
            </>
          }
        >
          {props.compactMobile ? (
            <div className='flex min-w-0 flex-col gap-2'>
              {props.stats}
              <div className='w-full min-w-0 [&_button]:min-h-9'>
                {props.mobilePinnedFilters}
              </div>
            </div>
          ) : (
            <div className='grid gap-2'>
              <div className='grid gap-2'>{props.mobilePinnedFilters}</div>
              {props.stats}
            </div>
          )}
        </DataTableMobileFilterPanel>

        {props.insideSheet ? (
          <SheetContent
            side='bottom'
            className='max-h-[85dvh] gap-0 rounded-t-xl'
          >
            {filters}
          </SheetContent>
        ) : (
          <DrawerContent className='max-h-[85dvh] p-0'>{filters}</DrawerContent>
        )}
      </Root>
    )
  }

  const actions = (
    <div
      className={cn(
        'ms-auto flex max-w-full flex-wrap items-center justify-end gap-1.5 sm:gap-2',
        props.stats &&
          '@max-[36rem]/toolbar:w-full @max-[36rem]/toolbar:[&>button]:min-h-9 @max-[36rem]/toolbar:[&>button]:flex-1'
      )}
    >
      {props.actionStart}
      <Button
        type='button'
        variant='outline'
        onClick={props.onReset}
        disabled={!props.hasActiveFilters}
      >
        {t('Reset')}
      </Button>
      <Button
        type='button'
        onClick={props.onSearch}
        disabled={props.searchLoading || props.searchDisabled}
      >
        {props.searchLoading && <CircleNotchIcon className='animate-spin' />}
        {t('Search')}
      </Button>
      {props.actionEnd}
      <DataTableViewOptions table={props.table} />
    </div>
  )

  return (
    <div
      data-slot='data-table-toolbar'
      className={cn(
        '@container/toolbar bg-card min-w-0 rounded-lg border p-2.5',
        props.className
      )}
    >
      <div
        data-slot='log-filter-row'
        className={cn(
          'items-center gap-2',
          props.stats
            ? 'grid grid-cols-[minmax(0,1fr)_minmax(12rem,1.2fr)_minmax(0,1fr)_auto] @max-[36rem]/toolbar:grid-cols-2 @min-[60rem]/toolbar:grid-cols-[minmax(18rem,2fr)_minmax(0,1fr)_minmax(12rem,1.2fr)_minmax(0,1fr)_auto]'
            : 'flex flex-wrap has-aria-invalid:items-start'
        )}
      >
        {props.primaryFilters}
        {advancedToggle}
        {advancedOpen && props.advancedFilters && (
          <div className='col-span-full flex w-full flex-wrap gap-2 [--log-filter-basis:13rem]'>
            {props.advancedFilters}
          </div>
        )}
        {!props.stats && actions}
      </div>
      {props.stats && (
        <div className='mt-2 flex flex-wrap items-center gap-2 border-t pt-2 @max-[36rem]/toolbar:[&>dl]:grid @max-[36rem]/toolbar:[&>dl]:w-full @max-[36rem]/toolbar:[&>dl]:grid-cols-3 @max-[36rem]/toolbar:[&>dl]:text-center'>
          {props.stats}
          {actions}
        </div>
      )}
    </div>
  )
}
