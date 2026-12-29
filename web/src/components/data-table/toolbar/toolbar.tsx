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
  MagnifyingGlassIcon,
  XIcon as Cross2Icon,
} from '@phosphor-icons/react'
import type { Table } from '@tanstack/react-table'
import * as React from 'react'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@/components/ui/input-group'
import { useDebounce } from '@/hooks'
import { useIsMobile } from '@/hooks/use-mobile'
import { cn } from '@/lib/utils'

import { DataTableFacetedFilter } from './faceted-filter'
import { DataTableMobileFilterPanel } from './mobile-filter-panel'
import { DataTableViewOptions } from './view-options'

type FilterDef = {
  columnId: string
  title: string
  options: {
    label: string
    value: string
    keywords?: string[]
    icon?: React.ComponentType<{ className?: string }>
    iconNode?: React.ReactNode
    count?: number
  }[]
  singleSelect?: boolean
}

type SearchDraft = {
  baseValue: string
  value: string
}

export type DataTableToolbarProps<TData> = {
  table: Table<TData>
  /**
   * Placeholder for the default search input. Defaults to `t('Search')`.
   */
  searchPlaceholder?: string
  /**
   * Delay committing the default search input. Defaults to immediate updates.
   */
  searchDebounceMs?: number
  /**
   * Column id to filter on. When provided, the search input filters
   * a specific column. When omitted, the search input updates the
   * table's `globalFilter`.
   */
  searchKey?: string
  /**
   * Column-level filter chips (faceted multi-select / single-select).
   */
  filters?: FilterDef[]
  /**
   * Replaces the default search input entirely. Use when the primary
   * "search" is something custom — e.g. a date-time range picker.
   */
  customSearch?: ReactNode
  /**
   * Extra inputs/selects displayed in the primary row alongside the
   * search input and filter chips.
   */
  additionalSearch?: ReactNode
  /**
   * Collapse the complete filter panel on mobile while keeping actions visible.
   */
  collapsibleOnMobile?: boolean
  /**
   * Whether non-table filters (e.g. `additionalSearch` or `expandable`
   * inputs) are currently active. Controls Reset button visibility
   * when no column filters are set.
   */
  hasAdditionalFilters?: boolean
  /**
   * Callback invoked when the user clicks Reset.
   */
  onReset?: () => void
  /**
   * Additional filter inputs hidden behind an Expand/Collapse toggle.
   * Inputs flow inline with the primary row when expanded.
   */
  expandable?: ReactNode
  /**
   * When `expandable` is collapsed, highlights the toggle if any of
   * the expandable inputs currently hold a value.
   */
  hasExpandedActiveFilters?: boolean
  /**
   * Custom action buttons rendered BEFORE the built-in
   * Reset / Search / View buttons.
   */
  preActions?: ReactNode
  /**
   * Explicit "Search" / "Apply" callback. When provided the toolbar
   * shows a primary Search button. Filters are committed only on click
   * (form-mode workflow).
   */
  onSearch?: () => void
  /**
   * Loading state for the explicit Search button.
   */
  searchLoading?: boolean
  /**
   * Hide the View Options (column visibility) dropdown.
   */
  hideViewOptions?: boolean
  mobileList?: boolean
  /**
   * Optional view-mode toggle (e.g. table vs. card) rendered in the right
   * action cluster, before the View Options dropdown. Typically a
   * {@link DataTableViewModeToggle}. Omitted by default.
   */
  viewToggle?: ReactNode
  /**
   * Content rendered on the LEFT side of the secondary action row. When
   * provided the toolbar splits into two visual rows:
   *   Row 1: search inputs / filter chips …… Expand
   *   Row 2: expanded filters
   *   Row 3: leftActions …… Reset / Search / ViewOptions
   */
  leftActions?: ReactNode
  /**
   * Outer wrapper className override.
   */
  className?: string
}

// The search box sizes to the toolbar, not the viewport: a table beside an
// editor pane has a narrow toolbar on a wide screen.
const filterPanelClass =
  '@container/toolbar bg-card min-w-0 rounded-lg border p-2.5'
const actionGroupClass =
  'ms-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-1.5 @lg/toolbar:gap-2'

export function DataTableToolbar<TData>(props: DataTableToolbarProps<TData>) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const [isSearchComposing, setIsSearchComposing] = useState(false)
  const isMobile = useIsMobile()

  const filters = props.filters ?? []
  const hasExpandable = props.expandable != null
  const hasSearch = props.onSearch != null

  const isFiltered =
    props.table.getState().columnFilters.length > 0 ||
    !!props.table.getState().globalFilter ||
    !!props.hasAdditionalFilters

  const placeholder = props.searchPlaceholder ?? t('Search')
  const currentSearchValue = props.searchKey
    ? ((props.table.getColumn(props.searchKey)?.getFilterValue() as string) ??
      '')
    : ((props.table.getState().globalFilter as string | undefined) ?? '')

  const [searchDraft, setSearchDraft] = useState<SearchDraft | null>(null)
  const activeSearchDraft =
    searchDraft &&
    (isSearchComposing || searchDraft.baseValue === currentSearchValue)
      ? searchDraft
      : null
  // A committed draft must not reappear when Back restores its base value.
  React.useEffect(() => {
    if (searchDraft && !activeSearchDraft) setSearchDraft(null)
  }, [searchDraft, activeSearchDraft])

  const searchValue = activeSearchDraft?.value ?? currentSearchValue
  const searchDebounceMs = Math.max(0, props.searchDebounceMs ?? 0)
  const debouncedSearchValue = useDebounce(searchValue, searchDebounceMs)

  const commitSearchValue = React.useCallback(
    (value: string) => {
      if (value === currentSearchValue) {
        return
      }

      if (props.searchKey) {
        props.table.getColumn(props.searchKey)?.setFilterValue(value)
        return
      }

      props.table.setGlobalFilter(value)
    },
    [currentSearchValue, props.searchKey, props.table]
  )

  React.useEffect(() => {
    if (
      searchDebounceMs <= 0 ||
      isSearchComposing ||
      debouncedSearchValue !== searchValue
    ) {
      return
    }

    commitSearchValue(debouncedSearchValue)
  }, [
    commitSearchValue,
    debouncedSearchValue,
    isSearchComposing,
    searchDebounceMs,
    searchValue,
  ])

  const queueSearchValue = (value: string) => {
    if (searchDebounceMs <= 0) {
      commitSearchValue(value)
    }
  }

  const handleSearchChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const value = event.target.value
    setSearchDraft({ baseValue: currentSearchValue, value })

    if (!isSearchComposing) {
      queueSearchValue(value)
    }
  }

  const handleSearchCompositionStart = () => {
    setIsSearchComposing(true)
  }

  const handleSearchCompositionEnd = (
    event: React.CompositionEvent<HTMLInputElement>
  ) => {
    setIsSearchComposing(false)
    const value = event.currentTarget.value
    setSearchDraft({ baseValue: currentSearchValue, value })
    queueSearchValue(value)
  }

  // Each pair stays on one line when controls wrap in a narrow pane.
  const standardFilters =
    filters.length > 0 &&
    props.customSearch === undefined &&
    props.leftActions == null &&
    !(isMobile && props.collapsibleOnMobile)
  const pairedSearch = standardFilters && !!props.additionalSearch
  const denseFilters = pairedSearch && filters.length >= 3
  const filterGrid = standardFilters && !pairedSearch && filters.length === 4
  const splitSearch = standardFilters && !pairedSearch && !filterGrid
  const hasSelection = props.table.getState().columnFilters.length > 0
  const searchInput = (
    <InputGroup
      className={cn(
        'w-full',
        splitSearch && '@3xl/toolbar:max-w-88 @3xl/toolbar:flex-[1_1_17rem]',
        filterGrid && 'flex-1',
        !standardFilters && '@lg/toolbar:max-w-88 @lg/toolbar:flex-[1_1_17rem]'
      )}
    >
      <InputGroupAddon aria-hidden='true'>
        <MagnifyingGlassIcon />
      </InputGroupAddon>
      <InputGroupInput
        aria-label={placeholder}
        placeholder={placeholder}
        value={searchValue}
        onChange={handleSearchChange}
        onCompositionStart={handleSearchCompositionStart}
        onCompositionEnd={handleSearchCompositionEnd}
      />
    </InputGroup>
  )

  // Built on each render: the table instance stays the same while its filter
  // state changes, so a memo on it would show the previous selection.
  const filterChips = filters.map((filter) => {
    const column = props.table.getColumn(filter.columnId)
    if (!column) return null
    return (
      <DataTableFacetedFilter
        key={filter.columnId}
        column={column}
        title={filter.title}
        options={filter.options}
        singleSelect={filter.singleSelect}
        inGrid={filterGrid}
      />
    )
  })

  const handleReset = () => {
    setIsSearchComposing(false)
    setSearchDraft(null)
    props.table.resetColumnFilters()
    props.table.setGlobalFilter('')
    props.onReset?.()
  }

  // Reset: outline text-only for form mode (always visible, disabled when
  // nothing to reset); ghost text + X for filter-as-you-type mode (only
  // visible when active filters exist).
  let resetButton: ReactNode = null
  if (hasSearch) {
    resetButton = (
      <Button variant='outline' onClick={handleReset} disabled={!isFiltered}>
        {t('Reset')}
      </Button>
    )
  } else if (isFiltered) {
    resetButton = (
      <Button
        variant='ghost'
        onClick={handleReset}
        className={cn(
          'text-muted-foreground hover:text-foreground gap-1 px-2',
          denseFilters && '@max-[40rem]/toolbar:grow'
        )}
      >
        {t('Reset')}
        <Cross2Icon />
      </Button>
    )
  }

  const searchButton = hasSearch ? (
    <Button onClick={props.onSearch} disabled={props.searchLoading}>
      {props.searchLoading && <CircleNotchIcon className='animate-spin' />}
      {t('Search')}
    </Button>
  ) : null

  const viewOptionsNode = !props.hideViewOptions ? (
    <DataTableViewOptions table={props.table} mobileList={props.mobileList} />
  ) : null

  const viewToggleNode = props.viewToggle ?? null

  const expandToggle = hasExpandable ? (
    <Button
      variant='ghost'
      onClick={() => setExpanded((p) => !p)}
      aria-expanded={expanded}
      className={cn(
        'text-muted-foreground hover:text-foreground gap-1 px-2',
        props.hasExpandedActiveFilters &&
          !expanded &&
          'text-signal hover:text-signal'
      )}
    >
      {expanded ? t('Collapse') : t('Expand')}
      <CaretDownIcon
        className={cn(
          'size-3.5 transition-transform duration-200',
          expanded && 'rotate-180'
        )}
      />
    </Button>
  ) : null

  const hasLeftActions = props.leftActions != null

  if (isMobile && props.collapsibleOnMobile) {
    return (
      <DataTableMobileFilterPanel
        compact
        toggleLabel={t('Filters')}
        defaultOpen={isFiltered || Boolean(props.hasExpandedActiveFilters)}
        className={props.className}
        actions={
          <>
            {props.leftActions}
            {props.preActions}
            {resetButton}
            {searchButton}
            {viewToggleNode}
            {viewOptionsNode}
          </>
        }
      >
        <div className='flex min-w-0 flex-wrap items-center gap-2'>
          {props.customSearch !== undefined ? props.customSearch : searchInput}
          {props.additionalSearch}
          {filterChips}
          {expanded && hasExpandable && props.expandable}
          {expandToggle}
        </div>
      </DataTableMobileFilterPanel>
    )
  }

  if (hasLeftActions) {
    return (
      <div
        role='group'
        aria-label={t('Filters')}
        data-slot='data-table-toolbar'
        className={cn(filterPanelClass, 'flex flex-col gap-2', props.className)}
      >
        <div className='flex flex-wrap items-center gap-2'>
          {props.customSearch !== undefined ? props.customSearch : searchInput}
          {props.additionalSearch}
          {filterChips}
          <div className={actionGroupClass}>{expandToggle}</div>
        </div>

        {expanded && hasExpandable && (
          <div className='flex flex-wrap items-center gap-2'>
            {props.expandable}
          </div>
        )}

        <div className='flex flex-wrap items-center gap-2 border-t pt-2'>
          {props.leftActions}
          <div className={actionGroupClass}>
            {props.preActions}
            {resetButton}
            {searchButton}
            {viewToggleNode}
            {viewOptionsNode}
          </div>
        </div>
      </div>
    )
  }

  const actions = (
    <div
      className={cn(
        actionGroupClass,
        splitSearch && '@max-md/toolbar:w-full',
        denseFilters && isFiltered && '@max-[40rem]/toolbar:w-full'
      )}
    >
      {props.preActions}
      {resetButton}
      {searchButton}
      {viewToggleNode}
      {viewOptionsNode}
      {expandToggle}
    </div>
  )

  return (
    <div
      role='group'
      aria-label={t('Filters')}
      data-slot='data-table-toolbar'
      className={cn(
        filterPanelClass,
        'flex flex-wrap items-end gap-2',
        props.className
      )}
    >
      {pairedSearch && (
        <div
          className={cn(
            'grid min-w-0 flex-[1_1_32rem] grid-cols-2 gap-2 @min-[74rem]/toolbar:max-w-[44.5rem] [&>[data-slot=input-group]]:w-full [&>[data-slot=input-group]]:max-w-none',
            denseFilters && '@max-[32rem]/toolbar:grid-cols-[1.3fr_1fr]'
          )}
        >
          {searchInput}
          {props.additionalSearch}
        </div>
      )}
      <div
        className={cn(
          filterGrid ? 'contents' : 'flex min-w-0 flex-wrap items-center gap-2',
          pairedSearch ? 'flex-auto' : 'flex-[1_1_16rem]',
          denseFilters &&
            '@max-[32rem]/toolbar:[&>button>svg:first-child]:hidden @max-[40rem]/toolbar:[&>button]:grow',
          splitSearch &&
            '@max-3xl/toolbar:contents @max-md/toolbar:[&>button]:flex-auto'
        )}
      >
        {!pairedSearch && (
          <>
            {props.customSearch !== undefined
              ? props.customSearch
              : searchInput}
            {props.additionalSearch}
          </>
        )}
        {filterGrid ? (
          <div
            className={cn(
              'order-last grid w-full grid-cols-2 gap-2 @min-[49rem]/toolbar:grid-cols-[auto_auto_auto_auto]',
              !hasSelection && '@min-[67rem]/toolbar:contents'
            )}
          >
            {filterChips}
          </div>
        ) : (
          filterChips
        )}
        {expanded && hasExpandable && props.expandable}
        {pairedSearch && actions}
      </div>
      {!pairedSearch && actions}
    </div>
  )
}
