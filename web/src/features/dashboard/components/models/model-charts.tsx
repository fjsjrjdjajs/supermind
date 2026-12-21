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
  ChartPieIcon as PieChartIcon,
  ChartPieSliceIcon,
  RankingIcon,
  TrendUpIcon,
} from '@phosphor-icons/react'
import type { IVChart } from '@visactor/vchart'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { TruncatedCell } from '@/components/data-table/core/truncated-cell'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { IconBadge } from '@/components/ui/icon-badge'
import { Input } from '@/components/ui/input'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  DEFAULT_TIME_GRANULARITY,
  MODEL_ANALYTICS_CHART_OPTIONS,
} from '@/features/dashboard/constants'
import { processChartData } from '@/features/dashboard/lib'
import { formatCallShare } from '@/features/dashboard/lib/charts'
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
import { VChart } from '@/lib/vchart'

import { ChartViewport } from '../ui/chart-viewport'

type ChartSpecKey = 'spec_model_line' | 'spec_pie' | 'spec_rank_bar'

const CHART_SPEC_KEYS: Record<ModelAnalyticsChartTab, ChartSpecKey> = {
  trend: 'spec_model_line',
  proportion: 'spec_pie',
  top: 'spec_rank_bar',
}

const CHART_TAB_ICONS: Record<ModelAnalyticsChartTab, typeof TrendUpIcon> = {
  trend: TrendUpIcon,
  proportion: ChartPieSliceIcon,
  top: RankingIcon,
}

interface ModelChartsProps {
  data: QuotaDataItem[]
  loading?: boolean
  error?: boolean
  timeGranularity?: TimeGranularity
  defaultChartTab?: ModelAnalyticsChartTab
}

function ModelCallBreakdown({
  calls,
  onHighlight,
}: {
  calls: ProcessedChartData['modelCalls']
  onHighlight: (model: string | null) => void
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [query, setQuery] = useState('')
  const search = query.trim().toLowerCase()
  const matches = search
    ? calls.all.filter((row) => row.Model.toLowerCase().includes(search))
    : calls.all
  const share = (count: number) => formatCallShare(count, calls.total, locale)

  return (
    <div className='flex min-w-0 flex-col gap-3'>
      <ol aria-label={t('Share')} className='divide-y'>
        {calls.slices.map((row) => (
          <li
            key={row.Model}
            onMouseEnter={() => onHighlight(row.Model)}
            onMouseLeave={() => onHighlight(null)}
            onFocus={() => onHighlight(row.Model)}
            onBlur={() => onHighlight(null)}
            className='flex min-h-10 items-center gap-2 py-1.5 text-xs'
          >
            <span
              aria-hidden='true'
              className='size-2.5 shrink-0 rounded-sm'
              style={{ backgroundColor: row.color }}
            />
            <TruncatedCell
              tabIndex={0}
              className='focus-ring min-w-0 flex-1 font-medium'
            >
              {row.Model}
            </TruncatedCell>
            <span className='text-muted-foreground font-mono tabular-nums'>
              {formatNumber(row.Count, locale)}
            </span>
            <span className='min-w-16 text-end font-mono font-medium tabular-nums'>
              {share(row.Count)}
            </span>
          </li>
        ))}
      </ol>
      <Dialog
        onOpenChange={(open) => {
          if (!open) setQuery('')
        }}
      >
        <DialogTrigger
          render={<Button type='button' variant='outline' size='sm' />}
        >
          {t('Show all models')} ({formatNumber(calls.all.length, locale)})
        </DialogTrigger>
        <DialogContent className='min-w-0 grid-cols-[minmax(0,1fr)] sm:max-w-xl'>
          <DialogHeader>
            <DialogTitle>{t('Model Call Analytics')}</DialogTitle>
            <DialogDescription>
              {t('Total:')} {formatNumber(calls.total, locale)}
            </DialogDescription>
          </DialogHeader>
          <Input
            type='search'
            aria-label={t('Search models')}
            placeholder={t('Search models')}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <div className='visible-scrollbar max-h-[55dvh] overflow-auto rounded-lg border'>
            <Table withContainer={false} className='table-fixed'>
              <TableHeader className='sticky top-0'>
                <TableRow>
                  <TableHead>{t('Model')}</TableHead>
                  <TableHead className='w-20 sm:w-28'>
                    {t('Requests')}
                  </TableHead>
                  <TableHead className='w-20 sm:w-24'>{t('Share')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {matches.map((row) => (
                  <TableRow key={row.Model}>
                    <TableCell className='wrap-anywhere'>{row.Model}</TableCell>
                    <TableCell className='font-mono wrap-anywhere'>
                      {formatNumber(row.Count, locale)}
                    </TableCell>
                    <TableCell className='font-mono'>
                      {share(row.Count)}
                    </TableCell>
                  </TableRow>
                ))}
                {!matches.length && (
                  <TableRow>
                    <TableCell colSpan={3}>{t('No models found')}</TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

export function ModelCharts(props: ModelChartsProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { resolvedTheme, themeName, themeReady, colors } = useChartTheme()
  const chartRadius = useThemeRadiusPx('--radius-md')
  const shareChart = useRef<IVChart | null>(null)
  const [activeTab, setActiveTab] = useState<ModelAnalyticsChartTab>(
    props.defaultChartTab ?? 'trend'
  )
  const timeGranularity = props.timeGranularity ?? DEFAULT_TIME_GRANULARITY

  useEffect(() => {
    if (props.defaultChartTab) setActiveTab(props.defaultChartTab)
  }, [props.defaultChartTab])

  const chartData = useMemo(
    () =>
      processChartData(
        props.loading ? [] : props.data,
        timeGranularity,
        t,
        chartRadius,
        colors,
        undefined,
        locale
      ),
    [props.data, props.loading, timeGranularity, t, chartRadius, colors, locale]
  )

  const showShare = activeTab === 'proportion'
  const spec = chartData[CHART_SPEC_KEYS[activeTab]]
  const specType = typeof spec?.type === 'string' ? spec.type : activeTab
  const chartKey = [
    activeTab,
    specType,
    props.loading ? 'loading' : 'ready',
    props.data.length,
    resolvedTheme,
  ].join('-')

  return (
    <section className='bg-card min-w-0 overflow-hidden rounded-lg border'>
      <header className='flex flex-wrap items-center justify-between gap-3 border-b p-4 sm:px-5'>
        <div className='flex items-center gap-2'>
          <IconBadge tone='neutral' size='sm'>
            <PieChartIcon />
          </IconBadge>
          <div>
            <h3 className='text-ui font-semibold'>
              {t('Model Call Analytics')}
            </h3>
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
            setActiveTab(value as ModelAnalyticsChartTab)
          }
          className='max-w-full'
        >
          <TabsList
            aria-label={t('Model Call Analytics')}
            className='max-w-full flex-wrap group-data-horizontal/tabs:h-auto'
          >
            {MODEL_ANALYTICS_CHART_OPTIONS.map((tab) => {
              const Icon = CHART_TAB_ICONS[tab.value]
              return (
                <TabsTrigger
                  key={tab.value}
                  value={tab.value}
                  className='min-h-8 px-2.5 text-xs'
                >
                  <Icon aria-hidden='true' className='size-3.5' />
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
          showShare ? !chartData.modelCalls.all.length : !props.data.length
        }
        className={showShare ? '@container h-auto sm:h-auto' : undefined}
      >
        {themeReady &&
          spec &&
          (showShare ? (
            <div className='mx-auto grid max-w-4xl items-center gap-3 px-2 @lg:h-[22rem] @lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] @lg:gap-6'>
              <div className='relative mx-auto aspect-square w-full max-w-48 @lg:max-w-80'>
                <VChart
                  key={chartKey}
                  spec={{
                    ...spec,
                    theme: themeName,
                    background: 'transparent',
                  }}
                  onReady={(chart: IVChart) => {
                    shareChart.current = chart
                  }}
                />
                <div
                  aria-hidden='true'
                  className='pointer-events-none absolute inset-0 flex flex-col items-center justify-center'
                >
                  <span className='text-lg font-semibold tabular-nums @lg:text-xl'>
                    {formatNumber(chartData.modelCalls.all.length, locale)}
                  </span>
                  <span className='text-muted-foreground text-xs'>
                    {t('Models used')}
                  </span>
                </div>
              </div>
              <ModelCallBreakdown
                calls={chartData.modelCalls}
                onHighlight={(model) =>
                  shareChart.current?.setHovered(
                    model === null ? null : { Model: model }
                  )
                }
              />
            </div>
          ) : (
            <VChart
              key={chartKey}
              spec={{
                ...spec,
                theme: themeName,
                background: 'transparent',
              }}
            />
          ))}
      </ChartViewport>
    </section>
  )
}
