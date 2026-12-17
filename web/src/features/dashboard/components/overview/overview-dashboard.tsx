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
import { useQuery } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { FadeIn } from '@/components/page-transition'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useConsoleSetup } from '@/features/dashboard/hooks/use-console-setup'
import { useGetStarted } from '@/features/dashboard/hooks/use-get-started'
import {
  availableOverviewPeriods,
  DEFAULT_OVERVIEW_PERIOD,
  nextWindowTick,
  type OverviewPeriod,
  overviewWindow,
} from '@/features/dashboard/lib/overview'
import {
  firstAnswerPending,
  overviewUsageQueryOptions,
  performanceSummaryQueryOptions,
  recentRequestsQueryOptions,
  uptimeQueryOptions,
} from '@/features/dashboard/lib/overview-queries'
import { useSidebarModuleVisibility } from '@/hooks/use-sidebar-config'
import { useStatus } from '@/hooks/use-status'
import { ROLE } from '@/lib/roles'
import { PERIOD_LABEL_KEYS } from '@/lib/time'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import {
  useAnnouncements,
  useApiInfo,
  useFAQ,
} from '../../hooks/use-status-data'
import { AnnouncementsPanel } from './announcements-panel'
import { ApiInfoPanel } from './api-info-panel'
import { ConsoleSetupPanel, FirstSteps } from './console-setup-panel'
import { FAQPanel } from './faq-panel'
import { ModelSpendPanel } from './model-spend-panel'
import { OverviewKpis } from './overview-kpis'
import { PerformanceHealthPanel } from './performance-health-panel'
import { RecentRequestsPanel } from './recent-requests-panel'
import { SpendChartPanel } from './spend-chart-panel'
import { UptimePanel } from './uptime-panel'

const route = getRouteApi('/_authenticated/dashboard/$section')

const PERIOD_LABELS: Record<OverviewPeriod, string> = {
  '24h': PERIOD_LABEL_KEYS[1],
  '7d': PERIOD_LABEL_KEYS[7],
  '30d': PERIOD_LABEL_KEYS[30],
}

/**
 * The time the overview's window is taken at, in Unix seconds. It moves on
 * at each hour (`nextWindowTick`), so a page left open keeps up with the
 * clock; in between, the newest hour keeps counting in place.
 */
function useWindowClock() {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000))
  useEffect(() => {
    const timer = setTimeout(
      () => setNow(Math.floor(Date.now() / 1000)),
      (nextWindowTick(now) - now) * 1000
    )
    return () => clearTimeout(timer)
  }, [now])
  return now
}

/**
 * The console's first screen: the balance and the period's usage, spend by
 * model over time, the latest requests, and for a super admin what is left
 * to set up. A content panel (announcements, FAQ, API addresses, uptime,
 * performance) shows only when it has something to show.
 */
export function OverviewDashboard() {
  const { t } = useTranslation()
  const search = route.useSearch()
  const navigate = route.useNavigate()
  const role = useAuthStore((state) => state.auth.user?.role)
  const isAdmin = Boolean(role && role >= ROLE.ADMIN)
  const isSuperAdmin = role === ROLE.SUPER_ADMIN
  const { status, error: statusError } = useStatus()
  const isVisible = useSidebarModuleVisibility()

  const periods = availableOverviewPeriods(status?.log_max_range_days)
  const period =
    search.period && periods.includes(search.period)
      ? search.period
      : DEFAULT_OVERVIEW_PERIOD
  const now = useWindowClock()
  const window = useMemo(() => overviewWindow(period, now), [period, now])
  const statsOff = status?.enable_data_export === false
  // Usage is read once the status says statistics are on (or the status
  // could not be read), so a server with them off is not asked for it.
  const usageReadable = (status != null || statusError != null) && !statsOff

  // Every read starts here at once; the panels read the same cache entries.
  const usage = useQuery({
    ...overviewUsageQueryOptions(period, window),
    enabled: usageReadable,
  })
  const previousUsage = useQuery({
    ...overviewUsageQueryOptions(period, window.previous),
    enabled: usageReadable,
  })
  const recentRequests = useQuery(recentRequestsQueryOptions)
  const setup = useConsoleSetup(isSuperAdmin)
  // A client is shown first steps; staff are shown the console setup.
  const getStarted = useGetStarted(!isAdmin)
  const uptimeOn = Boolean(status) && status?.uptime_kuma_enabled !== false
  const uptime = useQuery({ ...uptimeQueryOptions, enabled: uptimeOn })
  const performance = useQuery({
    ...performanceSummaryQueryOptions,
    enabled: isAdmin,
  })
  const announcements = useAnnouncements().items
  const faq = useFAQ().items
  const apiInfo = useApiInfo().items

  // The blocks below the chart change shape with their data (the setup
  // checklist takes a column, a panel shows only with content), so they wait
  // for every first answer and then appear together, once. A read that
  // failed stops holding them.
  const lowerPending =
    (!status && !statusError) ||
    firstAnswerPending(recentRequests) ||
    setup.pending ||
    getStarted.pending ||
    firstAnswerPending(uptime) ||
    firstAnswerPending(performance)
  const [lowerRevealed, setLowerRevealed] = useState(!lowerPending)
  if (!lowerRevealed && !lowerPending) setLowerRevealed(true)

  const showSetup = setup.items.some((item) => !item.done)
  // A stale account counter must never displace activity already on screen.
  const showGetStarted =
    lowerRevealed &&
    getStarted.show &&
    recentRequests.isSuccess &&
    recentRequests.data.length === 0 &&
    (statsOff ||
      (usage.isSuccess &&
        previousUsage.isSuccess &&
        !usage.data.length &&
        !previousUsage.data.length))
  const showPerformance =
    isAdmin && (performance.data?.data.models.length ?? 0) > 0
  const showUptime = uptimeOn && (uptime.data?.length ?? 0) > 0
  const showMainColumn =
    showPerformance || announcements.length > 0 || faq.length > 0
  const showSideColumn = showUptime || apiInfo.length > 0

  const handlePeriodChange = (value: string) => {
    const next = value as OverviewPeriod
    void navigate({
      search: (prev) => ({
        ...prev,
        period: next === DEFAULT_OVERVIEW_PERIOD ? undefined : next,
      }),
      replace: true,
    })
  }

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>
        <span className='text-2xl tracking-tight sm:text-[1.625rem]'>
          {t('Overview')}
        </span>
      </SectionPageLayout.Title>
      <SectionPageLayout.Actions>
        {periods.length > 1 && (
          <Tabs value={period} onValueChange={handlePeriodChange}>
            <TabsList aria-label={t('Time range')}>
              {periods.map((option) => (
                <TabsTrigger
                  key={option}
                  value={option}
                  className='px-2.5 text-xs'
                >
                  {t(PERIOD_LABELS[option])}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        )}
      </SectionPageLayout.Actions>
      <SectionPageLayout.Content>
        <div className='@container/overview flex flex-col gap-4'>
          {showGetStarted && (
            <FirstSteps
              items={getStarted.items}
              showModelsLink={Boolean(status) && isVisible('/pricing')}
            />
          )}
          <OverviewKpis
            firstUse={showGetStarted}
            period={period}
            window={window}
            usage={usage}
            previousUsage={previousUsage}
            statsOff={statsOff}
          />
          {!showGetStarted && (
            <div className='grid gap-4 @min-[60rem]/overview:grid-cols-3'>
              <SpendChartPanel
                className='@min-[60rem]/overview:col-span-2'
                period={period}
                window={window}
                usage={usage}
                statsOff={statsOff}
              />
              <ModelSpendPanel usage={usage} statsOff={statsOff} />
            </div>
          )}
          {lowerRevealed && (
            <FadeIn className='flex flex-col gap-4'>
              {/* The panels of this row stretch to the taller one, as the
                  chart and the model share above do. */}
              <div className='grid gap-4 @min-[60rem]/overview:grid-cols-3'>
                <RecentRequestsPanel
                  className={
                    showSetup
                      ? '@min-[60rem]/overview:col-span-2'
                      : '@min-[60rem]/overview:col-span-3'
                  }
                  query={recentRequests}
                  showLogsLink={isVisible('/usage-logs/common')}
                />
                {showSetup && <ConsoleSetupPanel items={setup.items} />}
              </div>
              {(showMainColumn || showSideColumn) && (
                <div className='grid items-start gap-4 @min-[60rem]/overview:grid-cols-3'>
                  {showMainColumn && (
                    <div
                      className={cn(
                        'flex min-w-0 flex-col gap-4',
                        showSideColumn
                          ? '@min-[60rem]/overview:col-span-2'
                          : '@min-[60rem]/overview:col-span-3'
                      )}
                    >
                      {showPerformance && <PerformanceHealthPanel />}
                      {announcements.length > 0 && <AnnouncementsPanel />}
                      {faq.length > 0 && <FAQPanel />}
                    </div>
                  )}
                  {showSideColumn && (
                    <div
                      className={cn(
                        'flex min-w-0 flex-col gap-4',
                        !showMainColumn && '@min-[60rem]/overview:col-span-3'
                      )}
                    >
                      {showUptime && <UptimePanel />}
                      {apiInfo.length > 0 && <ApiInfoPanel />}
                    </div>
                  )}
                </div>
              )}
            </FadeIn>
          )}
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
