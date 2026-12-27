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
import { useCallback, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { SectionPageLayout } from '@/components/layout'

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
import { EXCLUDED_GROUPS, VIEW_MODES } from './constants'
import { useFilters } from './hooks/use-filters'
import { usePricingData } from './hooks/use-pricing-data'

export function Pricing() {
  const { t } = useTranslation()
  const navigate = useNavigate({ from: '/pricing/' })
  const router = useRouter()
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
  } = usePricingData()

  const {
    searchInput,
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

  const availableGroups = useMemo(
    () =>
      Object.keys(usableGroup || {}).filter(
        (g) => !EXCLUDED_GROUPS.includes(g)
      ),
    [usableGroup]
  )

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
    <SectionPageLayout>
      <SectionPageLayout.Title>{t('Models')}</SectionPageLayout.Title>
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
          <div className='flex flex-col gap-4'>
            <div className='hidden max-w-3xl md:block'>
              <p className='text-foreground text-sm font-medium'>
                {t('This site currently has {{count}} models enabled', {
                  count: models?.length || 0,
                })}
              </p>
              <p className='text-muted-foreground mt-1 text-sm'>
                {t(
                  'Discover curated AI models, compare pricing and capabilities, and choose the right model for every scenario.'
                )}
              </p>
            </div>

            <SearchBar
              value={searchInput}
              onChange={setSearchInput}
              onClear={clearSearch}
              placeholder={t(
                'Search by model name, provider, API format, or tag'
              )}
              className='max-w-xl'
            />

            <div className='grid gap-6 xl:grid-cols-[260px_minmax(0,1fr)]'>
              <PricingSidebar
                quotaTypeFilter={quotaTypeFilter}
                endpointTypeFilter={endpointTypeFilter}
                vendorFilter={vendorFilter}
                groupFilter={groupFilter}
                tagFilter={tagFilter}
                onQuotaTypeChange={setQuotaTypeFilter}
                onEndpointTypeChange={setEndpointTypeFilter}
                onVendorChange={setVendorFilter}
                onGroupChange={setGroupFilter}
                onTagChange={setTagFilter}
                vendors={vendors || []}
                groups={availableGroups}
                groupRatios={groupRatio}
                filterCounts={filterCounts}
                hasActiveFilters={hasActiveFilters}
                onClearFilters={clearFilters}
                className='hover-scrollbar sticky top-0 hidden max-h-[calc(100dvh-6rem)] self-start overflow-y-auto border-e pe-6 xl:block'
              />

              <div ref={catalog} className='flex min-w-0 flex-col gap-4'>
                <PricingToolbar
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
                  quotaTypeFilter={quotaTypeFilter}
                  endpointTypeFilter={endpointTypeFilter}
                  vendorFilter={vendorFilter}
                  groupFilter={groupFilter}
                  tagFilter={tagFilter}
                  onQuotaTypeChange={setQuotaTypeFilter}
                  onEndpointTypeChange={setEndpointTypeFilter}
                  onVendorChange={setVendorFilter}
                  onGroupChange={setGroupFilter}
                  onTagChange={setTagFilter}
                  vendors={vendors || []}
                  groups={availableGroups}
                  groupRatios={groupRatio}
                  filterCounts={filterCounts}
                  hasActiveFilters={hasActiveFilters}
                  activeFilterCount={activeFilterCount}
                  onClearFilters={clearFilters}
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
                      `[data-pricing-model="${CSS.escape(selectedModel.model_name)}"] button`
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
