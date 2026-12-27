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
import { EyeIcon, EyeSlashIcon } from '@phosphor-icons/react'
import { getRouteApi, Navigate, useNavigate } from '@tanstack/react-router'
import { useState, useCallback, useMemo, lazy, Suspense } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { FadeIn } from '@/components/page-transition'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { useIsMobile } from '@/hooks/use-mobile'
import { ROLE } from '@/lib/roles'
import { getPeriodRange } from '@/lib/time'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import type { ModelChartReport } from './components/models/log-stat-cards'
import { ModelsChartPreferences } from './components/models/models-chart-preferences'
import { ModelsFilter } from './components/models/models-filter-dialog'
import { OverviewDashboard } from './components/overview/overview-dashboard'
import {
  buildDefaultDashboardFilters,
  getDefaultDays,
  getSavedChartPreferences,
  getSavedGranularity,
  saveChartPreferences,
} from './lib'
import { PERIOD_SHAPE, type OverviewPeriod } from './lib/overview'
import {
  type DashboardSectionId,
  DASHBOARD_DEFAULT_SECTION,
  canViewDashboardSection,
  DASHBOARD_SECTION_IDS,
} from './section-registry'
import type {
  DashboardChartPreferences,
  DashboardFilters,
  UserChartsFilters,
} from './types'

const route = getRouteApi('/_authenticated/dashboard/$section')

const LOG_STAT_CARD_FALLBACK_KEYS = [
  'count',
  'quota',
  'tokens',
  'cache-read',
  'cache-creation',
  'average-rpm',
  'average-tpm',
] as const
const PERFORMANCE_METRIC_FALLBACK_KEYS = [
  'success-rate',
  'average-latency',
  'throughput',
] as const
const PERFORMANCE_MODEL_FALLBACK_KEYS = [
  'primary-model',
  'secondary-model',
] as const

const LazyLogStatCards = lazy(() =>
  import('./components/models/log-stat-cards').then((m) => ({
    default: m.LogStatCards,
  }))
)

const LazyModelCharts = lazy(() =>
  import('./components/models/model-charts').then((m) => ({
    default: m.ModelCharts,
  }))
)

const LazyConsumptionDistributionChart = lazy(() =>
  import('./components/models/consumption-distribution-chart').then((m) => ({
    default: m.ConsumptionDistributionChart,
  }))
)

const LazyPerformanceOverview = lazy(() =>
  import('./components/models/performance-overview').then((m) => ({
    default: m.PerformanceOverview,
  }))
)

const LazyUserCharts = lazy(() =>
  import('./components/users/user-charts').then((m) => ({
    default: m.UserCharts,
  }))
)

const LazyFlowCharts = lazy(() =>
  import('./components/flow/flow-charts').then((m) => ({
    default: m.FlowCharts,
  }))
)

function LogStatCardsFallback() {
  return (
    <div className='overflow-hidden rounded-lg border'>
      <div className='divide-border/60 grid min-w-0 grid-cols-2 divide-x sm:grid-cols-3 lg:grid-cols-7'>
        {LOG_STAT_CARD_FALLBACK_KEYS.map((key, index) => (
          <div
            key={key}
            className={cn(
              'min-w-0 px-2.5 py-1.5 sm:px-3 sm:py-4 xl:px-4',
              index === LOG_STAT_CARD_FALLBACK_KEYS.length - 1 &&
                'col-span-2 sm:col-span-1'
            )}
          >
            <div className='flex items-center gap-1.5 sm:gap-2'>
              <Skeleton className='size-4 rounded-sm sm:size-7 sm:rounded-md' />
              <Skeleton className='h-4 w-16' />
            </div>
            <Skeleton className='mt-1 h-5 w-16 sm:mt-2 sm:h-7 sm:w-20' />
            <Skeleton className='mt-1 hidden h-3.5 w-28 md:block' />
          </div>
        ))}
      </div>
      <div className='border-t px-3 py-2'>
        <Skeleton className='h-4 w-full max-w-md' />
      </div>
    </div>
  )
}

function ModelChartsFallback() {
  return (
    <div className='overflow-hidden rounded-lg border'>
      <div className='flex items-center justify-between border-b px-4 py-3 sm:px-5'>
        <Skeleton className='h-5 w-32' />
        <Skeleton className='h-8 w-72' />
      </div>
      <div className='h-96 p-2'>
        <Skeleton className='size-full' />
      </div>
    </div>
  )
}

function PerformanceOverviewFallback() {
  return (
    <div className='overflow-hidden rounded-lg border'>
      <div className='flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 sm:px-5'>
        <div className='flex items-center gap-2'>
          <Skeleton className='h-4 w-24' />
        </div>
        {PERFORMANCE_METRIC_FALLBACK_KEYS.map((key) => (
          <div key={key} className='flex items-center gap-1.5'>
            <Skeleton className='h-3 w-14' />
            <Skeleton className='h-4 w-16' />
          </div>
        ))}
        <div className='ml-auto flex items-center gap-2'>
          {PERFORMANCE_MODEL_FALLBACK_KEYS.map((key) => (
            <Skeleton key={key} className='h-5 w-28 rounded-full' />
          ))}
        </div>
      </div>
    </div>
  )
}

// Tab labels. The page itself is Analytics, like its sidebar entry; the
// overview has its own page and no tab.
const SECTION_META: Record<DashboardSectionId, { titleKey: string }> = {
  overview: {
    titleKey: 'Overview',
  },
  models: {
    titleKey: 'Models',
  },
  flow: {
    titleKey: 'Flow',
  },
  users: {
    titleKey: 'Users',
  },
}

export function Dashboard() {
  const { section } = route.useParams()
  const { period } = route.useSearch()
  const drillPeriod = section === 'models' ? period : undefined
  return (
    <DashboardPage key={drillPeriod ?? 'default'} drillPeriod={drillPeriod} />
  )
}

function DashboardPage({ drillPeriod }: { drillPeriod?: OverviewPeriod }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const mobile = useIsMobile()
  const params = route.useParams()
  const userRole = useAuthStore((state) => state.auth.user?.role)
  const activeSection = (params.section ??
    DASHBOARD_DEFAULT_SECTION) as DashboardSectionId

  const [modelReport, setModelReport] = useState<ModelChartReport>({
    data: [],
    loading: true,
  })
  const [chartPreferences, setChartPreferences] =
    useState<DashboardChartPreferences>(() => getSavedChartPreferences())
  const [modelFilters, setModelFilters] = useState<DashboardFilters>(() => {
    const defaults = buildDefaultDashboardFilters(getSavedChartPreferences())
    if (!drillPeriod) return defaults
    const { days, granularity } = PERIOD_SHAPE[drillPeriod]
    const range = getPeriodRange(days)
    return {
      ...defaults,
      start_timestamp: range.start,
      end_timestamp: range.end,
      time_granularity: granularity,
    }
  })
  const [userChartsFilters, setUserChartsFilters] = useState<UserChartsFilters>(
    () => {
      const granularity = getSavedGranularity()
      return {
        timeGranularity: granularity,
        selectedRange: getDefaultDays(granularity),
        topUserLimit: 10,
      }
    }
  )
  const [flowSensitiveVisible, setFlowSensitiveVisible] = useState(true)

  const handleFilterChange = useCallback((filters: DashboardFilters) => {
    setModelFilters(filters)
  }, [])

  const handleResetFilters = useCallback(() => {
    setModelFilters(buildDefaultDashboardFilters(chartPreferences))
  }, [chartPreferences])

  const handleChartPreferencesChange = useCallback(
    (preferences: DashboardChartPreferences) => {
      setChartPreferences(preferences)
      const rangeChanged =
        preferences.defaultTimeRangeDays !==
        chartPreferences.defaultTimeRangeDays
      const granularityChanged =
        preferences.defaultTimeGranularity !==
        chartPreferences.defaultTimeGranularity
      if (rangeChanged || granularityChanged) {
        const range = rangeChanged
          ? getPeriodRange(preferences.defaultTimeRangeDays)
          : null
        setModelFilters((current) => ({
          ...current,
          ...(range && {
            start_timestamp: range.start,
            end_timestamp: range.end,
          }),
          ...(granularityChanged && {
            time_granularity: preferences.defaultTimeGranularity,
          }),
        }))
      }
      saveChartPreferences(preferences)
    },
    [chartPreferences]
  )

  const isAdmin = Boolean(userRole && userRole >= ROLE.ADMIN)
  const visibleSections = useMemo(
    () =>
      DASHBOARD_SECTION_IDS.filter(
        (section) =>
          section !== 'overview' && canViewDashboardSection(section, isAdmin)
      ),
    [isAdmin]
  )
  const handleSectionChange = useCallback(
    (section: string) => {
      void navigate({
        to: '/dashboard/$section',
        params: { section: section as DashboardSectionId },
      })
    },
    [navigate]
  )
  const showSectionTabs =
    activeSection !== 'overview' && visibleSections.length > 1
  const modelActions =
    activeSection === 'models' ? (
      <>
        <ModelsChartPreferences
          preferences={chartPreferences}
          onPreferencesChange={handleChartPreferencesChange}
        />
        <ModelsFilter
          preferences={chartPreferences}
          currentFilters={modelFilters}
          onFilterChange={handleFilterChange}
          onReset={handleResetFilters}
        />
      </>
    ) : null
  const flowActions =
    activeSection === 'flow' ? (
      <>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant={mobile ? 'outline' : 'ghost'}
                size='icon'
                onClick={() => setFlowSensitiveVisible((prev) => !prev)}
                aria-label={
                  flowSensitiveVisible
                    ? t('Hide sensitive data')
                    : t('Show sensitive data')
                }
                className={cn(
                  'text-muted-foreground hover:text-foreground',
                  mobile ? 'size-9' : 'size-8'
                )}
              />
            }
          >
            {flowSensitiveVisible ? <EyeIcon /> : <EyeSlashIcon />}
          </TooltipTrigger>
          <TooltipContent>
            {flowSensitiveVisible
              ? t('Hide sensitive data')
              : t('Show sensitive data')}
          </TooltipContent>
        </Tooltip>
        <ModelsFilter
          preferences={chartPreferences}
          currentFilters={modelFilters}
          onFilterChange={handleFilterChange}
          onReset={handleResetFilters}
          maskUsername={!flowSensitiveVisible}
          titleKey='Flow Filters'
          descriptionKey='Filter the traffic flow view by time range and user.'
        />
      </>
    ) : null
  const sectionActions = (modelActions || flowActions) && (
    <div className='flex shrink-0 flex-wrap items-center gap-1.5 sm:gap-2'>
      {modelActions ?? flowActions}
    </div>
  )

  if (!canViewDashboardSection(activeSection, isAdmin)) {
    return (
      <Navigate
        to='/dashboard/$section'
        params={{ section: 'models' }}
        replace
      />
    )
  }
  if (activeSection === 'overview') {
    return <OverviewDashboard />
  }

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>{t('Analytics')}</SectionPageLayout.Title>
      {sectionActions && (
        <SectionPageLayout.Actions>{sectionActions}</SectionPageLayout.Actions>
      )}
      <SectionPageLayout.Content>
        <div className='landscape-phone:gap-2 flex min-w-0 flex-col gap-3 md:gap-5'>
          <div
            className={cn(
              'flex flex-wrap items-center justify-between gap-2',
              !mobile && 'border-b pb-3'
            )}
          >
            {showSectionTabs ? (
              <Tabs
                value={activeSection}
                onValueChange={handleSectionChange}
                className={cn('min-w-0', mobile && 'flex-1')}
              >
                <TabsList
                  aria-label={t('Analytics')}
                  className={cn(
                    'max-w-full flex-wrap justify-start group-data-horizontal/tabs:h-auto',
                    mobile && 'w-full'
                  )}
                >
                  {visibleSections.map((section) => (
                    <TabsTrigger
                      key={section}
                      value={section}
                      className={mobile ? 'min-h-8 px-1.5 text-xs' : undefined}
                    >
                      {t(SECTION_META[section].titleKey)}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>
            ) : (
              <div />
            )}
          </div>
          {activeSection === 'models' && (
            <>
              <FadeIn>
                <Suspense fallback={<LogStatCardsFallback />}>
                  <LazyLogStatCards
                    filters={modelFilters}
                    onDataUpdate={setModelReport}
                  />
                </Suspense>
              </FadeIn>
              {isAdmin && (
                <FadeIn
                  delay={0.05}
                  className={mobile ? 'order-last' : undefined}
                >
                  <Suspense fallback={<PerformanceOverviewFallback />}>
                    <LazyPerformanceOverview />
                  </Suspense>
                </FadeIn>
              )}
              <div className='grid min-w-0 items-start gap-4 2xl:grid-cols-2'>
                <FadeIn delay={0.1} className='min-w-0'>
                  <Suspense fallback={<ModelChartsFallback />}>
                    <LazyConsumptionDistributionChart
                      {...modelReport}
                      defaultChartType={
                        chartPreferences.consumptionDistributionChart
                      }
                    />
                  </Suspense>
                </FadeIn>
                <FadeIn delay={0.15} className='min-w-0'>
                  <Suspense fallback={<ModelChartsFallback />}>
                    <LazyModelCharts
                      {...modelReport}
                      defaultChartTab={chartPreferences.modelAnalyticsChart}
                    />
                  </Suspense>
                </FadeIn>
              </div>
            </>
          )}
          {activeSection === 'users' && (
            <FadeIn>
              <Suspense fallback={<ModelChartsFallback />}>
                <LazyUserCharts
                  filters={userChartsFilters}
                  onFiltersChange={setUserChartsFilters}
                />
              </Suspense>
            </FadeIn>
          )}
          {activeSection === 'flow' && (
            <FadeIn>
              <Suspense fallback={<ModelChartsFallback />}>
                <LazyFlowCharts
                  filters={modelFilters}
                  sensitiveVisible={flowSensitiveVisible}
                />
              </Suspense>
            </FadeIn>
          )}
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
