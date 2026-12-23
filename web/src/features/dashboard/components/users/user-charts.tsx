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
import { UsersIcon, CircleNotchIcon } from '@phosphor-icons/react'
import { useQuery } from '@tanstack/react-query'
import { useMemo, useCallback } from 'react'
import { useTranslation } from 'react-i18next'

import { IconBadge } from '@/components/ui/icon-badge'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { getUserQuotaDataByUsers } from '@/features/dashboard/api'
import {
  TIME_GRANULARITY_OPTIONS,
  TIME_RANGE_PRESETS,
} from '@/features/dashboard/constants'
import {
  getDefaultDays,
  saveGranularity,
  processUserChartData,
} from '@/features/dashboard/lib'
import type { UserChartsFilters } from '@/features/dashboard/types'
import { toIntlLocale } from '@/i18n/languages'
import { requireServerSuccess } from '@/lib/server-error-message'
import { getPeriodRange, type TimeGranularity } from '@/lib/time'
import { useChartTheme } from '@/lib/use-chart-theme'
import { VChart } from '@/lib/vchart'

import { ChartHelp } from '../ui/chart-help'
import { ChartViewport } from '../ui/chart-viewport'
import { SeriesChart } from '../ui/series-chart'

const USER_CHARTS: {
  value: string
  labelKey: string
  specKey: 'spec_user_rank' | 'spec_user_trend'
}[] = [
  {
    value: 'rank',
    labelKey: 'User Consumption Ranking',
    specKey: 'spec_user_rank',
  },
  {
    value: 'trend',
    labelKey: 'User Consumption Trend',
    specKey: 'spec_user_trend',
  },
]

const TOP_USER_LIMIT_OPTIONS = [5, 10, 20, 50]

interface UserChartsProps {
  filters: UserChartsFilters
  onFiltersChange: (filters: UserChartsFilters) => void
}

export function UserCharts(props: UserChartsProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { resolvedTheme, themeName, themeReady, colors } = useChartTheme()

  // The selection is owned by the dashboard parent so it persists across
  // sub-section switches; the window of the chosen period is derived from it.
  const timeGranularity = props.filters.timeGranularity
  const selectedRange = props.filters.selectedRange
  const topUserLimit = props.filters.topUserLimit
  const onFiltersChange = props.onFiltersChange

  const timeRange = useMemo(() => {
    const { start, end } = getPeriodRange(selectedRange)
    return {
      start_timestamp: Math.floor(start.getTime() / 1000),
      end_timestamp: Math.floor(end.getTime() / 1000),
    }
  }, [selectedRange])

  const handleRangeChange = useCallback(
    (days: number) => {
      onFiltersChange({ ...props.filters, selectedRange: days })
    },
    [onFiltersChange, props.filters]
  )

  const handleGranularityChange = useCallback(
    (g: TimeGranularity) => {
      saveGranularity(g)
      onFiltersChange({
        ...props.filters,
        timeGranularity: g,
        selectedRange: getDefaultDays(g),
      })
    },
    [onFiltersChange, props.filters]
  )

  const handleTopUserLimitChange = useCallback(
    (limit: number) => {
      onFiltersChange({ ...props.filters, topUserLimit: limit })
    },
    [onFiltersChange, props.filters]
  )

  const {
    data: userData,
    isPending,
    isError,
  } = useQuery({
    queryKey: ['dashboard', 'user-quota', timeRange, timeGranularity],
    // The previous answer stays on screen until the next one arrives, so
    // switching the time range does not flash the loading state.
    placeholderData: (previousData) => previousData,
    queryFn: async () => ({
      rows:
        requireServerSuccess(await getUserQuotaDataByUsers(timeRange)).data ??
        [],
      window: {
        start: timeRange.start_timestamp,
        end: timeRange.end_timestamp,
      },
      timeGranularity,
    }),
    staleTime: 60_000,
  })

  const chartData = useMemo(
    () =>
      processUserChartData(
        userData?.rows ?? [],
        userData?.timeGranularity,
        t,
        topUserLimit,
        colors,
        userData?.window,
        locale
      ),
    [userData, t, topUserLimit, colors, locale]
  )

  return (
    <div className='@container/users space-y-3'>
      <div className='flex flex-wrap items-center gap-2'>
        <Tabs
          value={String(selectedRange)}
          onValueChange={(value) => handleRangeChange(Number(value))}
          className='shrink-0 @max-sm/users:w-full'
        >
          <TabsList
            className='@max-sm/users:w-full'
            aria-label={t('Time range')}
          >
            {TIME_RANGE_PRESETS.map((preset) => (
              <TabsTrigger
                key={preset.days}
                value={String(preset.days)}
                className='px-2.5 text-xs'
              >
                {t(preset.label)}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>

        <Tabs
          value={timeGranularity}
          onValueChange={(value) =>
            handleGranularityChange(value as TimeGranularity)
          }
          className='shrink-0 @max-sm/users:w-full'
        >
          <TabsList
            className='@max-sm/users:w-full'
            aria-label={t('Time Granularity')}
          >
            {TIME_GRANULARITY_OPTIONS.map((opt) => (
              <TabsTrigger
                key={opt.value}
                value={opt.value}
                className='px-2.5 text-xs'
              >
                {t(opt.label)}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>

        <Tabs
          value={String(topUserLimit)}
          onValueChange={(value) => handleTopUserLimitChange(Number(value))}
          className='max-w-full @max-sm/users:w-full'
        >
          <TabsList
            aria-label={t('Top Users')}
            className='max-w-full flex-wrap group-data-horizontal/tabs:h-auto @max-sm/users:w-full @max-sm/users:gap-y-1'
          >
            <span className='text-muted-foreground px-2 text-xs font-medium whitespace-nowrap @max-sm/users:basis-full @max-sm/users:py-1 @max-sm/users:text-center'>
              {t('Top Users')}
            </span>
            {TOP_USER_LIMIT_OPTIONS.map((limit) => (
              <TabsTrigger
                key={limit}
                value={String(limit)}
                className='px-2.5 text-xs'
              >
                {t('Top {{count}}', { count: limit })}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>

        {isPending && (
          <CircleNotchIcon className='text-muted-foreground size-4 animate-spin' />
        )}
      </div>

      <div className='grid min-w-0 gap-4 2xl:grid-cols-2'>
        {USER_CHARTS.map((chart) => {
          const spec = chartData[chart.specKey]

          return (
            <div
              key={chart.value}
              className='bg-card min-w-0 overflow-hidden rounded-lg border'
            >
              <div className='flex w-full items-center gap-2 border-b px-3 py-2 sm:px-5 sm:py-3'>
                <IconBadge tone='neutral' size='sm'>
                  <UsersIcon />
                </IconBadge>
                <div>
                  <div className='flex items-center gap-1'>
                    <h3 className='text-ui font-semibold'>
                      {t(chart.labelKey)}
                    </h3>
                    <ChartHelp>
                      {chart.value === 'rank'
                        ? t(
                            'Bars compare total spend per user for the selected period.'
                          )
                        : t(
                            'Each line tracks one user’s spend. Select a name to isolate that user, or choose All to reset.'
                          )}
                    </ChartHelp>
                  </div>
                  {!isPending && !isError && (
                    <span className='text-muted-foreground font-mono text-xs tabular-nums'>
                      {t('Total:')} {chartData.totalQuotaDisplay}
                    </span>
                  )}
                </div>
              </div>

              <ChartViewport
                label={t(chart.labelKey)}
                className={
                  chart.value === 'rank' ? 'overflow-y-auto' : 'h-80 sm:h-96'
                }
                loading={isPending || !themeReady}
                empty={!userData?.rows.length}
                error={isError}
              >
                {themeReady && spec && chart.value === 'trend' && (
                  <SeriesChart
                    key={topUserLimit}
                    spec={spec}
                    field='User'
                    theme={themeName}
                    accent={colors.series[0]}
                  />
                )}
                {themeReady && spec && chart.value === 'rank' && (
                  <VChart
                    key={`user-rank-${topUserLimit}-${resolvedTheme}`}
                    style={{ minHeight: 40 + chartData.rankedUserCount * 22 }}
                    spec={{
                      ...spec,
                      theme: themeName,
                      background: 'transparent',
                    }}
                  />
                )}
              </ChartViewport>
            </div>
          )
        })}
      </div>
    </div>
  )
}
