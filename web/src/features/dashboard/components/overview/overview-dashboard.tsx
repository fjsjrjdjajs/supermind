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
import { hasMetricsError } from '@/features/performance-metrics/api'
import { useSidebarModuleVisibility } from '@/hooks/use-sidebar-config'
import { useStatus } from '@/hooks/use-status'
import { ROLE } from '@/lib/roles'
import { PERIOD_LABEL_KEYS } from '@/lib/time'
import { useAuthStore } from '@/stores/auth-store'

import {
  useAnnouncements,
  useApiInfo,
  useFAQ,
} from '../../hooks/use-status-data'
import { AnnouncementsPanel } from './announcements-panel'
import { ApiInfoPanel } from './api-info-panel'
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

export function OverviewDashboard() {
  const { t } = useTranslation()
  const search = route.useSearch()
  const navigate = route.useNavigate()
  const role = useAuthStore((state) => state.auth.user?.role)
  const isAdmin = Boolean(role && role >= ROLE.ADMIN)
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
  const uptimeOn = Boolean(status) && status?.uptime_kuma_enabled !== false
  const uptime = useQuery({ ...uptimeQueryOptions, enabled: uptimeOn })
  const performance = useQuery({
    ...performanceSummaryQueryOptions,
    enabled: isAdmin,
  })
  const announcements = useAnnouncements().items
  const faq = useFAQ().items
  const apiInfo = useApiInfo().items

  const lowerPending =
    (!status && !statusError) ||
    firstAnswerPending(recentRequests) ||
    firstAnswerPending(uptime) ||
    firstAnswerPending(performance)
  const [lowerRevealed, setLowerRevealed] = useState(!lowerPending)
  if (!lowerRevealed && !lowerPending) setLowerRevealed(true)

  const showPerformance =
    isAdmin &&
    (hasMetricsError(performance) ||
      (performance.data?.data.models.length ?? 0) > 0 ||
      (performance.data?.data.channel_tests?.models.length ?? 0) > 0)
  const showUptime = uptimeOn && (uptime.data?.length ?? 0) > 0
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
          <OverviewKpis
            period={period}
            window={window}
            usage={usage}
            previousUsage={previousUsage}
            statsOff={statsOff}
          />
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
          {lowerRevealed && (
            <FadeIn className='flex flex-col gap-4'>
              <RecentRequestsPanel
                query={recentRequests}
                showLogsLink={isVisible('/usage-logs/common')}
              />
              {showPerformance && (
                <PerformanceHealthPanel query={performance} />
              )}
              {(announcements.length > 0 ||
                apiInfo.length > 0 ||
                faq.length > 0 ||
                showUptime) && (
                <div className='grid gap-4 @min-[60rem]/overview:grid-cols-2 @min-[60rem]/overview:[&>:last-child:nth-child(odd)]:col-span-2'>
                  {announcements.length > 0 && <AnnouncementsPanel />}
                  {apiInfo.length > 0 && <ApiInfoPanel />}
                  {faq.length > 0 && <FAQPanel />}
                  {showUptime && <UptimePanel />}
                </div>
              )}
            </FadeIn>
          )}
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
