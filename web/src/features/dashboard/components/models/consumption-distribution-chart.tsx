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
  ChartLineIcon,
  ChartBarIcon,
  CardholderIcon,
} from '@phosphor-icons/react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { IconBadge } from '@/components/ui/icon-badge'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  CONSUMPTION_DISTRIBUTION_CHART_OPTIONS,
  DEFAULT_TIME_GRANULARITY,
  MODEL_COMPARISON_THRESHOLD,
} from '@/features/dashboard/constants'
import { processChartData } from '@/features/dashboard/lib'
import type { ChartWindow } from '@/features/dashboard/lib/charts'
import type {
  ConsumptionDistributionChartType,
  QuotaDataItem,
} from '@/features/dashboard/types'
import { toIntlLocale } from '@/i18n/languages'
import { useThemeRadiusPx } from '@/lib/theme-radius'
import type { TimeGranularity } from '@/lib/time'
import { useChartTheme } from '@/lib/use-chart-theme'

import { ChartHelp } from '../ui/chart-help'
import { ChartViewport } from '../ui/chart-viewport'
import { SeriesChart } from '../ui/series-chart'

interface ConsumptionDistributionChartProps {
  data: QuotaDataItem[]
  autoCompare?: boolean
  loading?: boolean
  error?: boolean
  timeGranularity?: TimeGranularity
  window?: ChartWindow
  defaultChartType?: ConsumptionDistributionChartType
}

const CHART_TYPE_ICONS: Record<
  ConsumptionDistributionChartType,
  typeof ChartBarIcon
> = {
  bar: ChartBarIcon,
  area: ChartLineIcon,
}

export function ConsumptionDistributionChart(
  props: ConsumptionDistributionChartProps
) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { themeName, themeReady, colors } = useChartTheme()
  const chartRadius = useThemeRadiusPx('--radius-md')
  const [choice, setChoice] = useState<
    ConsumptionDistributionChartType | 'comparison'
  >()
  const timeGranularity = props.timeGranularity ?? DEFAULT_TIME_GRANULARITY

  useEffect(() => {
    setChoice(undefined)
  }, [props.defaultChartType, props.autoCompare])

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
  const preferred = props.defaultChartType ?? 'bar'
  const autoCompare = canCompare && props.autoCompare !== false
  const requested = choice ?? (autoCompare ? 'comparison' : preferred)
  const chartType =
    requested === 'comparison' && !canCompare ? preferred : requested
  const comparing = canCompare && chartType === 'comparison'
  const spec =
    chartType === 'area' || (comparing && chartData.periodLabels?.length !== 2)
      ? chartData.spec_area
      : chartData.spec_line
  let help = t(
    'The thickness of each band shows spend for one model. The total height shows spend for all visible models.'
  )
  if (chartType === 'bar') {
    help = t(
      'Each column shows total spend for the interval. Its segments show individual models. Select a model to see it on its own.'
    )
  } else if (spec.type === 'bar') {
    help = t(
      'There is spend in only one interval. Columns show the actual amounts without implying a trend.'
    )
  }

  return (
    <section className='bg-card @container/chart min-w-0 overflow-hidden rounded-lg border'>
      <header className='flex flex-col items-start justify-between gap-3 border-b p-4 sm:px-5 @min-[36rem]/chart:flex-row @min-[36rem]/chart:items-center'>
        <div className='flex items-center gap-2'>
          <IconBadge tone='neutral' size='sm'>
            <CardholderIcon />
          </IconBadge>
          <div>
            <div className='flex items-center gap-1'>
              <h3 className='text-ui font-semibold'>{t('Spend by model')}</h3>
              <ChartHelp comparison={comparing}>{help}</ChartHelp>
            </div>
            {!props.loading && !props.error && (
              <span className='text-muted-foreground font-mono text-xs tabular-nums'>
                {t('Total:')} {chartData.totalQuotaDisplay}
              </span>
            )}
          </div>
        </div>

        <Tabs
          className='w-full max-w-full @min-[36rem]/chart:w-auto'
          value={chartType}
          onValueChange={(value) =>
            setChoice(value as ConsumptionDistributionChartType | 'comparison')
          }
        >
          <TabsList
            aria-label={t('Spend by model')}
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
            {CONSUMPTION_DISTRIBUTION_CHART_OPTIONS.map((item) => {
              const Icon = CHART_TYPE_ICONS[item.value]
              return (
                <TabsTrigger
                  key={item.value}
                  value={item.value}
                  className='min-h-8 px-1 text-xs @sm/chart:px-2'
                >
                  <Icon
                    aria-hidden='true'
                    className='hidden size-3.5 @min-[41rem]/chart:block'
                  />
                  {t(item.labelKey)}
                </TabsTrigger>
              )
            })}
          </TabsList>
        </Tabs>
      </header>

      <ChartViewport
        label={t('Spend by model')}
        loading={Boolean(props.loading || !themeReady)}
        error={props.error}
        empty={!props.data.length}
        className={
          chartData.modelCalls.ranking.length > 1
            ? 'h-112 sm:h-120'
            : 'h-80 sm:h-96'
        }
      >
        {themeReady && spec && (
          <SeriesChart
            spec={spec}
            field='Model'
            comparison={comparing}
            openPeriod={chartData.openPeriod}
            periodLabels={chartData.periodLabels}
            periodOffsets={chartData.periodOffsets}
            theme={themeName}
            accent={colors.series[0]}
          />
        )}
      </ChartViewport>
    </section>
  )
}
