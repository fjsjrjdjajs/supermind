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
import { CaretLeftIcon, CaretRightIcon } from '@phosphor-icons/react'
import { useQuery } from '@tanstack/react-query'
import { memo, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  getPerfMetricsSummary,
  hasMetricsError,
  performanceQueryOptions,
} from '@/features/performance-metrics/api'
import { ModelMetricsWarning } from '@/features/performance-metrics/components/model-metrics-warning'

import { DEFAULT_TOKEN_UNIT, FILTER_ALL } from '../constants'
import { useCatalogPageAnchor } from '../hooks/use-catalog-page-anchor'
import type { PricingModel, TokenUnit } from '../types'
import { ModelCard } from './model-card'
import type { ModelPerfBadgeData } from './model-perf-badge'

// Fill complete rows in all three grid layouts without repaginating on resize.
const CARDS_PER_PAGE = 24

export interface ModelCardGridProps {
  models: PricingModel[]
  onModelClick: (modelName: string) => void
  priceRate?: number
  usdExchangeRate?: number
  tokenUnit?: TokenUnit
  showRechargePrice?: boolean
  selectedGroup?: string
}

export const ModelCardGrid = memo(function ModelCardGrid(
  props: ModelCardGridProps
) {
  const { t } = useTranslation()
  const [page, setPage] = useState(1)
  const { list, requestPage } = useCatalogPageAnchor(page, setPage)
  const tokenUnit = props.tokenUnit ?? DEFAULT_TOKEN_UNIT
  const totalPages = Math.max(
    1,
    Math.ceil(props.models.length / CARDS_PER_PAGE)
  )
  const currentPage = Math.min(page, totalPages)

  const pagedModels = useMemo(() => {
    const start = (currentPage - 1) * CARDS_PER_PAGE
    return props.models.slice(start, start + CARDS_PER_PAGE)
  }, [currentPage, props.models])
  const recentModels = pagedModels.map((model) => model.model_name || '')
  const group =
    props.selectedGroup === FILTER_ALL
      ? undefined
      : props.selectedGroup || undefined
  const perfQuery = useQuery({
    ...performanceQueryOptions(
      ['perf-metrics-summary', 24, recentModels, ...(group ? [group] : [])],
      (signal) => getPerfMetricsSummary(24, recentModels, signal, group)
    ),
    enabled: recentModels.length > 0,
    // Reuse matching model names across pages within the same group.
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[3] === group ? previous : undefined,
  })

  const metrics = perfQuery.data?.data
  const perfMap = useMemo(() => {
    const map = new Map<string, ModelPerfBadgeData>()
    for (const model of metrics?.models ?? []) {
      map.set(model.model_name, {
        ...model,
        window_start: metrics?.window_start,
        window_end: metrics?.window_end,
      })
    }
    const tests = metrics?.channel_tests
    for (const model of tests?.models ?? []) {
      if (map.has(model.model_name) || model.sample_count <= 0) continue
      map.set(model.model_name, {
        ...model,
        channelTest: true,
        window_start: tests?.window_start,
        window_end: tests?.window_end,
        recent_success_series:
          model.recent_success_series ??
          tests?.recent_success_series?.[model.model_name],
      })
    }
    for (const [name, series] of Object.entries(
      metrics?.recent_success_series ?? {}
    )) {
      // Keep the hourly samples from the same window as the percentage.
      // The independent seven-day lookup is useful for idle models.
      const current = map.get(name)
      if (current?.channelTest || current?.recent_success_series?.length) {
        continue
      }
      map.set(name, {
        window_start: metrics?.window_start,
        window_end: metrics?.window_end,
        avg_latency_ms: Number.NaN,
        avg_tps: Number.NaN,
        success_rate: Number.NaN,
        ...current,
        recent_success_series: series,
      })
    }
    return map
  }, [metrics])

  if (props.models.length === 0) {
    return null
  }

  return (
    <div
      ref={list}
      className='@container/model-cards flex scroll-mt-4 flex-col gap-4 sm:gap-5'
    >
      <ModelMetricsWarning query={perfQuery} />
      {/* Columns follow the width left beside the filters, not the window:
          a card keeps at least 17rem, so a name and its prices fit, and
          35rem and 53rem are two and three such cards with their gaps. */}
      <div className='grid grid-cols-1 gap-3 sm:gap-4 @min-[35rem]/model-cards:grid-cols-2 @min-[53rem]/model-cards:grid-cols-3'>
        {pagedModels.map((model) => (
          <ModelCard
            key={model.id ?? model.model_name}
            model={model}
            tokenUnit={tokenUnit}
            priceRate={props.priceRate}
            usdExchangeRate={props.usdExchangeRate}
            showRechargePrice={props.showRechargePrice}
            selectedGroup={props.selectedGroup}
            perf={perfMap.get(model.model_name || '')}
            perfLoading={perfQuery.isPending || perfQuery.isPlaceholderData}
            perfError={hasMetricsError(perfQuery)}
            onClick={props.onModelClick}
          />
        ))}
      </div>

      {totalPages > 1 && (
        <div className='text-muted-foreground flex flex-col items-center justify-between gap-3 border-t px-4 py-3 text-sm sm:flex-row'>
          <p className='text-muted-foreground'>
            {t('Page {{current}} of {{total}}', {
              current: currentPage,
              total: totalPages,
            })}
          </p>
          <div className='grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto'>
            <Button
              type='button'
              variant='outline'
              size='sm'
              onClick={() => requestPage(currentPage - 1)}
              disabled={currentPage <= 1}
              className='h-auto min-h-8 min-w-0 gap-1 whitespace-normal'
            >
              <CaretLeftIcon className='size-4' />
              {t('Previous page')}
            </Button>
            <Button
              type='button'
              variant='outline'
              size='sm'
              onClick={() => requestPage(currentPage + 1)}
              disabled={currentPage >= totalPages}
              className='h-auto min-h-8 min-w-0 gap-1 whitespace-normal'
            >
              {t('Next page')}
              <CaretRightIcon className='size-4' />
            </Button>
          </div>
        </div>
      )}
    </div>
  )
})
