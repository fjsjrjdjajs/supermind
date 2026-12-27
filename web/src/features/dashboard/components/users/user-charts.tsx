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
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Progress } from '@/components/ui/progress'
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
import { formatChartSpend } from '@/features/dashboard/lib/charts'
import type { UserChartsFilters } from '@/features/dashboard/types'
import { useIsMobile } from '@/hooks/use-mobile'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { requireServerSuccess } from '@/lib/server-error-message'
import { getPeriodRange, type TimeGranularity } from '@/lib/time'
import { useChartTheme } from '@/lib/use-chart-theme'
import { cn } from '@/lib/utils'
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
  const mobile = useIsMobile()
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
          className={mobile ? 'w-full' : 'shrink-0 @max-sm/users:w-full'}
        >
          <TabsList
            className={
              mobile
                ? 'w-full group-data-horizontal/tabs:h-10'
                : '@max-sm/users:w-full'
            }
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

        {mobile ? (
          <div className='grid w-full grid-cols-2 gap-2'>
            <NativeSelect
              className='w-full'
              aria-label={t('Time Granularity')}
              value={timeGranularity}
              onChange={(event) =>
                handleGranularityChange(event.target.value as TimeGranularity)
              }
            >
              {TIME_GRANULARITY_OPTIONS.map((option) => (
                <NativeSelectOption value={option.value} key={option.value}>
                  {t(option.label)}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <NativeSelect
              className='w-full'
              aria-label={t('Top Users')}
              value={topUserLimit}
              onChange={(event) =>
                handleTopUserLimitChange(Number(event.target.value))
              }
            >
              {TOP_USER_LIMIT_OPTIONS.map((limit) => (
                <NativeSelectOption key={limit} value={limit}>
                  {t('Top {{count}}', { count: limit })}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
        ) : (
          <>
            {' '}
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
          </>
        )}

        {isPending && (
          <CircleNotchIcon className='text-muted-foreground size-4 animate-spin' />
        )}
      </div>

      <div className='grid min-w-0 gap-4 2xl:grid-cols-2'>
        {USER_CHARTS.map((chart) => {
          const spec = chartData[chart.specKey]
          const phoneRank = mobile && chart.value === 'rank'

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
                className={cn(
                  chart.value === 'rank' ? 'overflow-y-auto' : 'h-80 sm:h-96',
                  phoneRank && 'h-auto max-h-80 p-0 sm:h-auto sm:p-0'
                )}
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
                {phoneRank && (
                  <ol className='divide-y px-4'>
                    {chartData.rankedUsers.map(({ User, rawQuota }, index) => (
                      <li
                        key={User}
                        className='flex min-w-0 items-center gap-3 py-3'
                      >
                        <span className='text-muted-foreground w-4 shrink-0 text-xs tabular-nums'>
                          {formatNumber(index + 1, locale)}
                        </span>
                        <div className='flex min-w-0 flex-1 flex-col gap-2'>
                          <div className='text-ui flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1'>
                            <span className='font-medium wrap-anywhere'>
                              {User}
                            </span>
                            <span className='font-mono text-xs wrap-anywhere tabular-nums'>
                              {formatChartSpend(rawQuota, locale)}
                            </span>
                          </div>
                          <Progress
                            aria-hidden='true'
                            value={rawQuota}
                            max={chartData.rankedUsers[0].rawQuota || 1}
                            className={
                              index === 0
                                ? undefined
                                : '[&_[data-slot=progress-indicator]]:bg-subtle-foreground'
                            }
                          />
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
                {!mobile && themeReady && spec && chart.value === 'rank' && (
                  <VChart
                    key={`user-rank-${topUserLimit}-${resolvedTheme}`}
                    style={{
                      minHeight: 40 + chartData.rankedUsers.length * 22,
                    }}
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
