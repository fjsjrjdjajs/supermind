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
import { ArrowRightIcon } from '@phosphor-icons/react'
import type { UseQueryResult } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useId, useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { buttonVariants } from '@/components/ui/button'
import { processChartData } from '@/features/dashboard/lib'
import {
  type OverviewPeriod,
  type OverviewWindow,
  rankModelSpend,
} from '@/features/dashboard/lib/overview'
import type { QuotaDataItem } from '@/features/dashboard/types'
import { useSidebarModuleVisibility } from '@/hooks/use-sidebar-config'
import { toIntlLocale } from '@/i18n/languages'
import { useThemeRadiusPx } from '@/lib/theme-radius'
import { accentSeriesColors, useChartTheme } from '@/lib/use-chart-theme'
import { cn } from '@/lib/utils'
import { VChart } from '@/lib/vchart'

import { ChartViewport } from '../ui/chart-viewport'

/**
 * Spend over the period, an hour or a day per bar, stacked by model: the
 * model that spent the most in the accent, the others in steps of grey, the
 * hour or day still counting hatched.
 */
export function SpendChartPanel(props: {
  className?: string
  period: OverviewPeriod
  window: OverviewWindow
  usage: UseQueryResult<QuotaDataItem[]>
  statsOff: boolean
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const isModuleVisible = useSidebarModuleVisibility()
  const headingId = useId()
  const { resolvedTheme, themeName, themeReady, colors } = useChartTheme()
  const chartRadius = useThemeRadiusPx('--radius-md')
  const { start, end, granularity } = props.window
  const rows = props.usage.data
  const title = granularity === 'hour' ? t('Spend by hour') : t('Spend by day')

  const chartData = useMemo(
    () =>
      processChartData(
        rows ?? [],
        granularity,
        t,
        chartRadius,
        colors,
        {
          start,
          end,
        },
        locale
      ),
    [rows, granularity, t, chartRadius, colors, start, end, locale]
  )
  const ranking = useMemo(
    () => rankModelSpend(rows ?? [], 1, t('Unknown model')),
    [rows, t]
  )
  const leader = ranking.leaders.at(0)
  const [leaderColor, otherColor] = accentSeriesColors(
    colors.series[0] ?? '',
    colors.neutral,
    2
  )
  // The analytics share the overview's sidebar switch; an admin can still
  // land on the overview with it off, so the link asks the switch too.
  const analyticsLink = !props.statsOff && isModuleVisible('/dashboard/models')
  const empty = props.statsOff || !leader
  const ready = themeReady && !props.usage.isPending && !empty

  return (
    <section
      aria-labelledby={headingId}
      className={cn(
        'bg-card flex min-w-0 flex-col overflow-hidden rounded-lg border',
        props.className
      )}
    >
      <header className='flex min-h-12 flex-wrap items-center gap-x-2 gap-y-1 px-4 pt-3 sm:gap-x-4 sm:px-5'>
        <h2 id={headingId} className='text-title shrink-0 font-medium'>
          {title}
        </h2>
        {leader && !props.statsOff && (
          <ul className='text-muted-foreground flex min-w-0 flex-1 items-center gap-3 text-xs @max-md/overview:order-last @max-md/overview:basis-full'>
            <li className='flex min-w-0 items-center gap-1.5'>
              <span
                aria-hidden='true'
                className='size-2 shrink-0 rounded-sm'
                style={{ backgroundColor: leaderColor }}
              />
              <span className='font-mono wrap-anywhere'>{leader.model}</span>
            </li>
            {ranking.rest && (
              <li className='flex shrink-0 items-center gap-1.5'>
                <span
                  aria-hidden='true'
                  className='size-2 shrink-0 rounded-sm'
                  style={{ backgroundColor: otherColor }}
                />
                {t('Other models: {{count}}', {
                  count: ranking.rest.models,
                })}
              </li>
            )}
          </ul>
        )}
        {analyticsLink && (
          <Link
            to='/dashboard/$section'
            params={{ section: 'models' }}
            search={{ period: props.period }}
            className={cn(
              buttonVariants({
                variant: 'link',
                size: 'sm',
                className:
                  'ml-auto shrink-0 px-0 has-data-[icon=inline-end]:pr-0',
              })
            )}
          >
            {t('Analytics')}
            <ArrowRightIcon aria-hidden='true' data-icon='inline-end' />
          </Link>
        )}
      </header>
      <div className='relative min-h-56 flex-1 sm:min-h-60'>
        <ChartViewport
          fill
          label={title}
          loading={!props.statsOff && (props.usage.isPending || !themeReady)}
          error={!props.statsOff && props.usage.isError}
          empty={empty}
          emptyMessage={
            props.statsOff
              ? t('Usage statistics are off')
              : t('No spend in this period')
          }
          className='absolute inset-0 bg-transparent p-2 sm:px-3'
        >
          {ready && (
            <VChart
              key={[props.period, resolvedTheme].join('-')}
              spec={{
                ...chartData.spec_line,
                legends: { visible: false },
                theme: themeName,
                background: 'transparent',
              }}
            />
          )}
        </ChartViewport>
      </div>
    </section>
  )
}
