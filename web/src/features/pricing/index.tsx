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
import { useNavigate, useRouter, useSearch } from '@tanstack/react-router'
import { useCallback, useLayoutEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { SectionPageLayout } from '@/components/layout'
import { useMediaQuery } from '@/hooks/use-media-query'
import { cn } from '@/lib/utils'

import {
  CatalogEmptyState,
  LoadingSkeleton,
  EmptyState,
  SearchBar,
  PricingTable,
  PricingSidebar,
  PricingToolbar,
  ModelCardGrid,
  ModelDetailsDrawer,
} from './components'
import {
  CATALOG_CONTROLS_WIDTH,
  EXCLUDED_GROUPS,
  VIEW_MODES,
} from './constants'
import { scrollToCatalogStart } from './hooks/use-catalog-page-anchor'
import { useFilters } from './hooks/use-filters'
import { usePricingData } from './hooks/use-pricing-data'

export function Pricing() {
  const { t } = useTranslation()
  const navigate = useNavigate({ from: '/pricing/' })
  const router = useRouter()
  // The five filter rows plus the page header and footer need 35rem.
  const filtersInSheet = useMediaQuery('(width < 80rem), (height < 35rem)')
  const restoreFilters = useRef(false)
  const filterAnchor = useCallback((element: HTMLElement | null) => {
    if (!element) return
    if (restoreFilters.current) {
      restoreFilters.current = false
      const target =
        element instanceof HTMLButtonElement
          ? element
          : element.querySelector<HTMLButtonElement>('button[aria-expanded]')
      // The toolbar may be above the viewport after leaving the sticky rail.
      target?.focus()
    }
    return () => {
      // Open sheets and popovers hold focus outside the rail in a portal.
      restoreFilters.current =
        element.contains(document.activeElement) ||
        element.matches('[aria-expanded="true"]') ||
        !!element.querySelector('[aria-expanded="true"]')
    }
  }, [])
  const selectedModelName = useSearch({
    from: '/_authenticated/pricing/',
    select: (search) => search.detail,
  })
  const opener = useRef<HTMLElement | null>(null)
  const catalog = useRef<HTMLDivElement>(null)

  const {
    models,
    vendors,
    groupRatio,
    usableGroup,
    endpointMap,
    autoGroups,
    isLoading,
    error,
    refetch,
    priceRate,
    usdExchangeRate,
  } = usePricingData(true, { refreshAvailability: true })

  const {
    searchInput,
    cardPageKey,
    sortBy,
    vendorFilter,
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
    filterCounts,
    hasActiveFilters,
    activeFilterCount,
    clearFilters,
    clearAll,
    clearSearch,
  } = useFilters(models, vendors)

  // The search field is fixed above the scrollable results. A new search or
  // filter starts at the top, but closing a model keeps the user's place.
  const previousResults = useRef(cardPageKey)
  useLayoutEffect(() => {
    if (previousResults.current === cardPageKey) return
    previousResults.current = cardPageKey
    scrollToCatalogStart(catalog.current)
  }, [cardPageKey])

  const handleModelClick = useCallback(
    (modelName: string) => {
      opener.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null
      void navigate({
        search: (previous) => ({ ...previous, detail: modelName }),
        state: (previous) => ({ ...previous, pricingDrawer: true }),
        resetScroll: false,
      })
    },
    [navigate]
  )

  const selectedModel = useMemo(
    () =>
      selectedModelName
        ? (models || []).find(
            (model) => model.model_name === selectedModelName
          ) || null
        : null,
    [models, selectedModelName]
  )

  // Keep the same order while the search and other filters change the counts.
  const sortedVendors = useMemo(() => {
    const totals = new Map<number, number>()
    for (const { vendor_id: id } of models) {
      if (id != null) totals.set(id, (totals.get(id) ?? 0) + 1)
    }
    return [...vendors].sort(
      (a, b) =>
        (totals.get(b.id) ?? 0) - (totals.get(a.id) ?? 0) ||
        a.name.localeCompare(b.name) ||
        a.id - b.id
    )
  }, [models, vendors])

  const availableGroups = useMemo(
    () =>
      Object.keys(usableGroup || {}).filter(
        (g) => !EXCLUDED_GROUPS.includes(g)
      ),
    [usableGroup]
  )

  const filterProps = {
    filterAnchor,
    quotaTypeFilter,
    endpointTypeFilter,
    vendorFilter,
    groupFilter,
    tagFilter,
    onQuotaTypeChange: setQuotaTypeFilter,
    onEndpointTypeChange: setEndpointTypeFilter,
    onVendorChange: setVendorFilter,
    onGroupChange: setGroupFilter,
    onTagChange: setTagFilter,
    vendors: sortedVendors,
    groups: availableGroups,
    groupRatios: groupRatio,
    filterCounts,
    hasActiveFilters,
    onClearFilters: clearFilters,
  }

  const catalogUnavailable = !isLoading && (models?.length ?? 0) === 0

  const renderPricingContent = () => {
    if (filteredModels.length === 0) {
      return (
        <EmptyState
          searchQuery={searchInput}
          hasActiveFilters={hasActiveFilters}
          onClearFilters={clearAll}
        />
      )
    }

    if (viewMode === VIEW_MODES.CARD) {
      return (
        <ModelCardGrid
          key={cardPageKey}
          models={filteredModels}
          onModelClick={handleModelClick}
          priceRate={priceRate}
          usdExchangeRate={usdExchangeRate}
          tokenUnit={tokenUnit}
          showRechargePrice={showRechargePrice}
          selectedGroup={groupFilter}
        />
      )
    }

    return (
      <PricingTable
        models={filteredModels}
        filterKey={cardPageKey}
        priceRate={priceRate}
        usdExchangeRate={usdExchangeRate}
        tokenUnit={tokenUnit}
        showRechargePrice={showRechargePrice}
        selectedGroup={groupFilter}
        onModelClick={handleModelClick}
      />
    )
  }

  return (
    <SectionPageLayout stackActionsOnMobile>
      <SectionPageLayout.Title>{t('Models')}</SectionPageLayout.Title>
      <SectionPageLayout.Actions>
        {!isLoading && !catalogUnavailable && (
          <SearchBar
            value={searchInput}
            onChange={setSearchInput}
            onClear={clearSearch}
            placeholder={t(
              'Search by model name, provider, API format, or tag'
            )}
            className={`${CATALOG_CONTROLS_WIDTH} landscape-phone:w-[50vw] max-sm:w-screen`}
          />
        )}
      </SectionPageLayout.Actions>
      <SectionPageLayout.Content>
        {isLoading && <LoadingSkeleton viewMode={viewMode} />}
        {/* With no model at all there is nothing to search or filter, and a
            failed load is not an empty catalog. */}
        {catalogUnavailable &&
          (error ? (
            <ErrorState
              description={t('Failed to load models')}
              onRetry={() => void refetch()}
            />
          ) : (
            <CatalogEmptyState />
          ))}
        {!isLoading && !catalogUnavailable && (
          <div className='flex flex-col gap-4 xl:[container-type:size] xl:h-full'>
            <div
              className={cn(
                'grid gap-6',
                !filtersInSheet && 'grid-cols-[260px_minmax(0,1fr)]'
              )}
            >
              {!filtersInSheet && (
                <PricingSidebar
                  {...filterProps}
                  className='hover-scrollbar sticky top-0 max-h-[100cqh] self-start overflow-y-auto overscroll-contain border-e pe-6'
                />
              )}

              <div ref={catalog} className='flex min-w-0 flex-col gap-4'>
                <h2 className='sr-only'>{t('Model List')}</h2>
                <PricingToolbar
                  filtersInSheet={filtersInSheet}
                  filteredCount={filteredModels.length}
                  totalCount={models?.length}
                  sortBy={sortBy}
                  onSortChange={setSortBy}
                  tokenUnit={tokenUnit}
                  onTokenUnitChange={setTokenUnit}
                  showRechargePrice={showRechargePrice}
                  onRechargePriceChange={setShowRechargePrice}
                  viewMode={viewMode}
                  onViewModeChange={setViewMode}
                  {...filterProps}
                  activeFilterCount={activeFilterCount}
                />

                {renderPricingContent()}
              </div>
            </div>

            {selectedModel && (
              <ModelDetailsDrawer
                finalFocus={() => {
                  if (!opener.current || opener.current.isConnected) {
                    return opener.current
                  }
                  // A breakpoint change replaces the model's list item with a table row or vice versa.
                  return (
                    catalog.current?.querySelector<HTMLButtonElement>(
                      `[data-pricing-model="${CSS.escape(selectedModel.model_name)}"] [data-model-opener]`
                    ) ?? null
                  )
                }}
                open={Boolean(selectedModel)}
                onOpenChange={(open) => {
                  if (open) return
                  if ('pricingDrawer' in router.history.location.state) {
                    router.history.back()
                    return
                  }
                  void navigate({
                    search: (previous) => ({
                      ...previous,
                      detail: undefined,
                    }),
                    replace: true,
                    resetScroll: false,
                  })
                }}
                model={selectedModel}
                selectedGroup={groupFilter}
                groupRatio={groupRatio || {}}
                usableGroup={usableGroup || {}}
                endpointMap={endpointMap}
                autoGroups={autoGroups || []}
                priceRate={priceRate ?? 1}
                usdExchangeRate={usdExchangeRate ?? 1}
                tokenUnit={tokenUnit}
                showRechargePrice={showRechargePrice}
              />
            )}
          </div>
        )}
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
