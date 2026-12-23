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
  RowsIcon,
  ChartPieIcon as PieChartIcon,
  ChartPieSliceIcon,
  RankingIcon,
  TrendUpIcon,
} from '@phosphor-icons/react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { TruncatedCell } from '@/components/data-table/core/truncated-cell'
import { IconBadge } from '@/components/ui/icon-badge'
import { Progress } from '@/components/ui/progress'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  DEFAULT_TIME_GRANULARITY,
  MODEL_COMPARISON_THRESHOLD,
  MODEL_ANALYTICS_CHART_OPTIONS,
} from '@/features/dashboard/constants'
import { processChartData } from '@/features/dashboard/lib'
import type { ChartWindow } from '@/features/dashboard/lib/charts'
import type {
  ModelAnalyticsChartTab,
  ProcessedChartData,
  QuotaDataItem,
} from '@/features/dashboard/types'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { useThemeRadiusPx } from '@/lib/theme-radius'
import type { TimeGranularity } from '@/lib/time'
import { useChartTheme } from '@/lib/use-chart-theme'

import { ChartHelp } from '../ui/chart-help'
import { ChartViewport } from '../ui/chart-viewport'
import { SeriesChart } from '../ui/series-chart'
import { ModelCallShare } from './model-call-share'

const CHART_TAB_ICONS: Record<ModelAnalyticsChartTab, typeof TrendUpIcon> = {
  trend: TrendUpIcon,
  proportion: ChartPieSliceIcon,
  top: RankingIcon,
}

interface ModelChartsProps {
  data: QuotaDataItem[]
  autoCompare?: boolean
  loading?: boolean
  error?: boolean
  timeGranularity?: TimeGranularity
  window?: ChartWindow
  defaultChartTab?: ModelAnalyticsChartTab
}

function ModelCallRanking({
  calls,
}: {
  calls: ProcessedChartData['modelCalls']
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const highest = calls.ranking[0]?.Count ?? 0

  return (
    <ol aria-label={t('Ranking')} className='divide-y'>
      {calls.ranking.map((row, index) => (
        <li
          key={row.Model}
          className='group/rank hover:bg-accent/50 focus-within:bg-accent/50 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-2 py-2.5 text-xs'
        >
          <span className='text-muted-foreground row-span-2 min-w-5 text-end font-mono tabular-nums'>
            {formatNumber(index + 1, locale)}
          </span>
          <TruncatedCell
            tabIndex={0}
            className='focus-ring group-hover/rank:text-signal group-focus-within/rank:text-signal min-w-0 font-medium'
          >
            {row.Model}
          </TruncatedCell>
          <span className='font-mono font-semibold tabular-nums'>
            {formatNumber(row.Count, locale)}
          </span>
          <Progress
            aria-hidden='true'
            value={highest ? (row.Count * 100) / highest : 0}
            className='group-hover/rank:[&_[data-slot=progress-indicator]]:bg-chart-1 group-focus-within/rank:[&_[data-slot=progress-indicator]]:bg-chart-1 col-span-2 [&_[data-slot=progress-indicator]]:bg-current'
            style={{ color: row.color }}
          />
        </li>
      ))}
    </ol>
  )
}

export function ModelCharts(props: ModelChartsProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { themeName, themeReady, colors } = useChartTheme()
  const chartRadius = useThemeRadiusPx('--radius-md')
  const [choice, setChoice] = useState<ModelAnalyticsChartTab | 'comparison'>()
  const timeGranularity = props.timeGranularity ?? DEFAULT_TIME_GRANULARITY

  useEffect(() => {
    setChoice(undefined)
  }, [props.defaultChartTab, props.autoCompare])

  const chartData = useMemo(
    () =>
      processChartData(
        props.loading ? [] : props.data,
        timeGranularity,
        t,
        chartRadius,
        colors,
        props.window,
        locale
      ),
    [
      props.data,
      props.loading,
      props.window,
      timeGranularity,
      t,
      chartRadius,
      colors,
      locale,
    ]
  )

  const canCompare =
    chartData.modelCalls.ranking.length > MODEL_COMPARISON_THRESHOLD
  const preferred = props.defaultChartTab ?? 'trend'
  const autoCompare =
    canCompare && props.autoCompare !== false && preferred === 'trend'
  const requested = choice ?? (autoCompare ? 'comparison' : preferred)
  const activeTab =
    requested === 'comparison' && !canCompare ? preferred : requested
  const comparing = canCompare && activeTab === 'comparison'
  let help = t(
    'Each line shows calls to one model over time. Select a model to see its exact trend, even when lines overlap.'
  )
  if (activeTab === 'proportion') {
    help = t(
      'Each slice shows a model’s share of all calls. The list shows exact counts and percentages.'
    )
  } else if (activeTab === 'top') {
    help = t(
      'Models are ranked by calls over the selected period. Bar lengths are relative to the most called model.'
    )
  }
  const showShare = activeTab === 'proportion'
  const chartHeight =
    chartData.modelCalls.ranking.length > 1
      ? 'visible-scrollbar h-112 overflow-y-auto sm:h-120'
      : 'visible-scrollbar h-80 overflow-y-auto sm:h-96'

  return (
    <section className='bg-card @container/chart min-w-0 overflow-hidden rounded-lg border'>
      <header className='flex flex-col items-start justify-between gap-3 border-b p-4 sm:px-5 @min-[36rem]/chart:flex-row @min-[36rem]/chart:items-center'>
        <div className='flex items-center gap-2'>
          <IconBadge tone='neutral' size='sm'>
            <PieChartIcon />
          </IconBadge>
          <div>
            <div className='flex items-center gap-1'>
              <h3 className='text-ui font-semibold'>
                {t('Model Call Analytics')}
              </h3>
              <ChartHelp comparison={comparing}>{help}</ChartHelp>
            </div>
            {!props.loading && !props.error && (
              <span className='text-muted-foreground font-mono text-xs tabular-nums'>
                {t('Total:')} {formatNumber(chartData.modelCalls.total, locale)}
              </span>
            )}
          </div>
        </div>

        <Tabs
          value={activeTab}
          onValueChange={(value) =>
            setChoice(value as ModelAnalyticsChartTab | 'comparison')
          }
          className='w-full max-w-full @min-[36rem]/chart:w-auto'
        >
          <TabsList
            aria-label={t('Model Call Analytics')}
            className='w-full max-w-full flex-wrap group-data-horizontal/tabs:h-auto'
          >
            {canCompare && (
              <TabsTrigger
                value='comparison'
                className='min-h-8 px-1 text-xs @sm/chart:px-2'
              >
                <RowsIcon
                  aria-hidden='true'
                  className='hidden size-3.5 @min-[41rem]/chart:block'
                />
                {t('Comparison')}
              </TabsTrigger>
            )}
            {MODEL_ANALYTICS_CHART_OPTIONS.map((tab) => {
              const Icon = CHART_TAB_ICONS[tab.value]
              return (
                <TabsTrigger
                  key={tab.value}
                  value={tab.value}
                  className='min-h-8 px-1 text-xs @sm/chart:px-2'
                >
                  <Icon
                    aria-hidden='true'
                    className='hidden size-3.5 @min-[41rem]/chart:block'
                  />
                  {t(tab.labelKey)}
                </TabsTrigger>
              )
            })}
          </TabsList>
        </Tabs>
      </header>

      <ChartViewport
        label={t('Model Call Analytics')}
        loading={Boolean(props.loading || !themeReady)}
        error={props.error}
        empty={
          showShare ? !chartData.modelCalls.shares.length : !props.data.length
        }
        className={showShare ? '@container h-auto sm:h-auto' : chartHeight}
      >
        {themeReady && showShare && (
          <ModelCallShare chartData={chartData} themeName={themeName} />
        )}
        {themeReady && (activeTab === 'trend' || comparing) && (
          <SeriesChart
            spec={chartData.spec_model_line}
            field='Model'
            comparison={comparing}
            openPeriod={chartData.openPeriod}
            periodLabels={chartData.periodLabels}
            periodOffsets={chartData.periodOffsets}
            theme={themeName}
            accent={colors.series[0]}
          />
        )}
        {activeTab === 'top' && (
          <ModelCallRanking calls={chartData.modelCalls} />
        )}
      </ChartViewport>
    </section>
  )
}
