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
import { useLocation, useNavigate, useSearch } from '@tanstack/react-router'
import { useMemo, useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useDebounce } from '@/hooks/use-debounce'

import {
  FILTER_ALL,
  SORT_OPTIONS,
  QUOTA_TYPES,
  ENDPOINT_TYPES,
  DEFAULT_TOKEN_UNIT,
  VIEW_MODES,
  type ViewMode,
} from '../constants'
import {
  filterBySearch,
  filterPricingCatalog,
  indexPricingModels,
  sortModels,
} from '../lib/filters'
import type { PricingModel, PricingVendor, TokenUnit } from '../types'

type FilterState = {
  sort?: string
  vendor?: string | number
  group?: string
  quotaType?: string
  endpointType?: string
  tag?: string
  tokenUnit?: TokenUnit
  view?: ViewMode
  rechargePrice?: boolean
}

declare module '@tanstack/react-router' {
  interface HistoryState {
    pricingFilters?: FilterState
  }
}

const clearedFilters = {
  vendor: undefined,
  group: undefined,
  quotaType: undefined,
  endpointType: undefined,
  tag: undefined,
}

function normalizeViewMode(value: unknown): ViewMode {
  if (value === VIEW_MODES.TABLE) {
    return VIEW_MODES.TABLE
  }
  return VIEW_MODES.CARD
}

export function useFilters(models: PricingModel[], vendors: PricingVendor[]) {
  const { t } = useTranslation()
  const navigate = useNavigate({ from: '/pricing/' })
  const search = useSearch({ from: '/_authenticated/pricing/' })
  // Only this history entry owns the selected chips and display options.
  // A new visit still takes its defaults from the link (including legacy names).
  const restored = useLocation({
    select: (location) => location.state.pricingFilters,
  })
  const filterState = useMemo<FilterState>(
    () =>
      restored ?? {
        sort: search.sort,
        vendor: search.vendor,
        group: search.group,
        quotaType: search.quotaType,
        endpointType: search.endpointType,
        // Legacy links use "all" for no tag. An actual tag named "all" can
        // still be selected in the catalog.
        tag: search.tag === FILTER_ALL ? undefined : search.tag,
        tokenUnit: search.tokenUnit,
        view: search.view,
        rechargePrice: search.rechargePrice,
      },
    [restored, search]
  )

  // Echo edits immediately. Waiting for navigation moves the caret to the
  // end of the field. Discard the draft once the URL changes, including Back.
  const query = search.search ?? ''
  const [draft, setDraft] = useState<{ base: string; value: string } | null>(
    null
  )
  if (draft && draft.base !== query) setDraft(null)
  const searchInput = draft?.value ?? query
  const debouncedSearchInput = useDebounce(searchInput, 200)
  const sortBy = filterState.sort || SORT_OPTIONS.NAME
  // Links from rankings carry a name. Resolve it as the catalog loads, keeping
  // all historical namesakes. A chip selects one ID, including virtual IDs.
  const vendorFilter = useMemo(() => {
    const vendor = filterState.vendor
    if (typeof vendor === 'number') return [vendor]
    if (!vendor) return undefined
    const ids = vendors.filter((v) => v.name === vendor).map((v) => v.id)
    if (vendor === FILTER_ALL && ids.length === 0) return undefined
    return ids
  }, [filterState.vendor, vendors])
  const groupFilter = filterState.group || FILTER_ALL
  const quotaTypeFilter = filterState.quotaType || QUOTA_TYPES.ALL
  const endpointTypeFilter = filterState.endpointType || ENDPOINT_TYPES.ALL
  const tagFilter = filterState.tag?.toLowerCase() ?? ''
  const tokenUnit: TokenUnit =
    filterState.tokenUnit === 'K' ? 'K' : DEFAULT_TOKEN_UNIT
  const viewMode = normalizeViewMode(filterState.view)
  const showRechargePrice = filterState.rechargePrice === true

  const updateFilters = useCallback(
    (updates: FilterState, clearQuery = false) => {
      // Links seed the filters. A chip can select one of several vendors
      // with the same name, so retire the old link value rather than writing
      // a numeric ID into a name filter.
      const keys = Object.keys(updates) as (keyof FilterState)[]
      void navigate({
        state: (previous) => ({
          ...previous,
          pricingFilters: {
            ...(previous.pricingFilters ?? filterState),
            ...updates,
          },
        }),
        search: (previous) => {
          const next = { ...previous }
          for (const key of keys) delete next[key]
          if (clearQuery) delete next.search
          return next
        },
        replace: true,
        resetScroll: false,
      })
    },
    [navigate, filterState]
  )

  const setSearchInput = useCallback(
    (v: string) => {
      setDraft({ base: query, value: v })
      void navigate({
        search: (previous) => ({ ...previous, search: v || undefined }),
        state: true,
        replace: true,
        resetScroll: false,
      })
    },
    [navigate, query]
  )
  const setSortBy = useCallback(
    (v: string) =>
      updateFilters({ sort: v === SORT_OPTIONS.NAME ? undefined : v }),
    [updateFilters]
  )
  const setVendorFilter = useCallback(
    (id: number | undefined) => updateFilters({ vendor: id }),
    [updateFilters]
  )
  const setGroupFilter = useCallback(
    (v: string) => updateFilters({ group: v === FILTER_ALL ? undefined : v }),
    [updateFilters]
  )
  const setQuotaTypeFilter = useCallback(
    (v: string) =>
      updateFilters({ quotaType: v === QUOTA_TYPES.ALL ? undefined : v }),
    [updateFilters]
  )
  const setEndpointTypeFilter = useCallback(
    (v: string) =>
      updateFilters({
        endpointType: v === ENDPOINT_TYPES.ALL ? undefined : v,
      }),
    [updateFilters]
  )
  const setTagFilter = useCallback(
    (v: string) => updateFilters({ tag: v || undefined }),
    [updateFilters]
  )
  const setTokenUnit = useCallback(
    (v: TokenUnit) =>
      updateFilters({ tokenUnit: v === DEFAULT_TOKEN_UNIT ? undefined : v }),
    [updateFilters]
  )
  const setViewMode = useCallback(
    (v: ViewMode) =>
      updateFilters({ view: v === VIEW_MODES.CARD ? undefined : v }),
    [updateFilters]
  )
  const setShowRechargePrice = useCallback(
    (v: boolean) => updateFilters({ rechargePrice: v || undefined }),
    [updateFilters]
  )

  const catalog = useMemo(() => indexPricingModels(models), [models])
  const searchResults = useMemo(
    () =>
      debouncedSearchInput
        ? new Set(filterBySearch(models, debouncedSearchInput, t))
        : undefined,
    [models, debouncedSearchInput, t]
  )
  const { matches, counts } = useMemo(
    () =>
      filterPricingCatalog(
        catalog,
        {
          vendor: vendorFilter,
          group: groupFilter,
          quotaType: quotaTypeFilter,
          endpointType: endpointTypeFilter,
          tag: tagFilter,
        },
        searchResults
      ),
    [
      catalog,
      searchResults,
      vendorFilter,
      groupFilter,
      quotaTypeFilter,
      endpointTypeFilter,
      tagFilter,
    ]
  )
  const filteredModels = useMemo(
    () => sortModels(matches, sortBy),
    [matches, sortBy]
  )

  const activeFilterCount = useMemo(
    () =>
      (vendorFilter !== undefined ? 1 : 0) +
      (groupFilter !== FILTER_ALL ? 1 : 0) +
      (quotaTypeFilter !== QUOTA_TYPES.ALL ? 1 : 0) +
      (endpointTypeFilter !== ENDPOINT_TYPES.ALL ? 1 : 0) +
      (tagFilter !== '' ? 1 : 0),
    [vendorFilter, groupFilter, quotaTypeFilter, endpointTypeFilter, tagFilter]
  )

  const clearFilters = useCallback(() => {
    updateFilters(clearedFilters)
  }, [updateFilters])

  const clearAll = useCallback(() => {
    setDraft(null)
    updateFilters(clearedFilters, true)
  }, [updateFilters])

  const clearSearch = useCallback(() => {
    setSearchInput('')
  }, [setSearchInput])

  return {
    // A changed result set starts on page one. A refresh of the same
    // request still clamps the page if the catalog shrank.
    cardPageKey: JSON.stringify([
      debouncedSearchInput.trim(),
      sortBy,
      filterState.vendor,
      groupFilter,
      quotaTypeFilter,
      endpointTypeFilter,
      tagFilter,
    ]),
    searchInput,
    sortBy,
    // Preserve a legacy vendor name when the current catalog no longer
    // resolves it. An empty ID list still filters out every model.
    vendorFilter:
      vendorFilter?.length === 0 && typeof filterState.vendor === 'string'
        ? filterState.vendor
        : vendorFilter,
    groupFilter,
    quotaTypeFilter,
    endpointTypeFilter,
    tagFilter,
    tokenUnit,
    viewMode,
    showRechargePrice,
    setSearchInput,
    setSortBy,
    setVendorFilter,
    setGroupFilter,
    setQuotaTypeFilter,
    setEndpointTypeFilter,
    setTagFilter,
    setTokenUnit,
    setViewMode,
    setShowRechargePrice,
    filteredModels,
    filterCounts: counts,
    hasActiveFilters: activeFilterCount > 0,
    activeFilterCount,
    clearFilters,
    clearAll,
    clearSearch,
  }
}
