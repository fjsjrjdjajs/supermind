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
  ChartLineIcon,
  ChartBarIcon,
  InfoIcon,
  CardholderIcon,
} from '@phosphor-icons/react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { IconBadge } from '@/components/ui/icon-badge'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import {
  CONSUMPTION_DISTRIBUTION_CHART_OPTIONS,
  DEFAULT_TIME_GRANULARITY,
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

import { ChartViewport } from '../ui/chart-viewport'
import { SeriesChart } from '../ui/series-chart'

interface ConsumptionDistributionChartProps {
  data: QuotaDataItem[]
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
  const [chartType, setChartType] = useState<ConsumptionDistributionChartType>(
    props.defaultChartType ?? 'bar'
  )
  const timeGranularity = props.timeGranularity ?? DEFAULT_TIME_GRANULARITY

  useEffect(() => {
    if (props.defaultChartType) setChartType(props.defaultChartType)
  }, [props.defaultChartType])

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
  const spec = chartType === 'bar' ? chartData.spec_line : chartData.spec_area

  return (
    <section className='bg-card min-w-0 overflow-hidden rounded-lg border'>
      <header className='flex flex-wrap items-center justify-between gap-3 border-b p-4 sm:px-5'>
        <div className='flex items-center gap-2'>
          <IconBadge tone='neutral' size='sm'>
            <CardholderIcon />
          </IconBadge>
          <div>
            <div className='flex items-center gap-1'>
              <h3 className='text-ui font-semibold'>{t('Spend by model')}</h3>
              {chartType === 'area' &&
                !props.loading &&
                !props.error &&
                props.data.length > 0 && (
                  <TooltipProvider>
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <Button
                            type='button'
                            variant='ghost'
                            size='icon-xs'
                            className='text-muted-foreground size-4'
                            aria-label={t('How to read this chart')}
                          />
                        }
                      >
                        <InfoIcon className='size-3.5' />
                      </TooltipTrigger>
                      <TooltipContent className='max-w-60'>
                        {spec.type === 'bar'
                          ? t(
                              'Only one interval is available. The column shows how much each model spent.'
                            )
                          : t(
                              'The thickness of each band shows spend for one model. The total height shows spend for all visible models.'
                            )}
                      </TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                )}
            </div>
            {!props.loading && !props.error && (
              <span className='text-muted-foreground font-mono text-xs tabular-nums'>
                {t('Total:')} {chartData.totalQuotaDisplay}
              </span>
            )}
          </div>
        </div>

        <Tabs
          className='max-w-full'
          value={chartType}
          onValueChange={(value) =>
            setChartType(value as ConsumptionDistributionChartType)
          }
        >
          <TabsList
            aria-label={t('Spend by model')}
            className='max-w-full flex-wrap group-data-horizontal/tabs:h-auto'
          >
            {CONSUMPTION_DISTRIBUTION_CHART_OPTIONS.map((item) => {
              const Icon = CHART_TYPE_ICONS[item.value]
              return (
                <TabsTrigger
                  key={item.value}
                  value={item.value}
                  className='min-h-8 px-2.5 text-xs'
                >
                  <Icon aria-hidden='true' className='size-3.5' />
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
            theme={themeName}
            accent={colors.series[0]}
          />
        )}
      </ChartViewport>
    </section>
  )
}
