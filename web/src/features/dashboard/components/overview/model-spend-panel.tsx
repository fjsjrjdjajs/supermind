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
import type { UseQueryResult } from '@tanstack/react-query'
import { useId, useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { Progress } from '@/components/ui/progress'
import { Skeleton } from '@/components/ui/skeleton'
import { renderQuotaCompat } from '@/features/dashboard/lib/charts'
import { rankModelSpend } from '@/features/dashboard/lib/overview'
import type { QuotaDataItem } from '@/features/dashboard/types'
import { toIntlLocale } from '@/i18n/languages'
import { getLobeIcon } from '@/lib/lobe-icon'
import { resolveModelProvider } from '@/lib/model-provider'
import { accentSeriesColors, useChartTheme } from '@/lib/use-chart-theme'

const SKELETON_ROWS = [1, 2, 3, 4, 5]

/**
 * The models that spent the most in the period, each with its part of the
 * spend. A bar takes the colour its model has in the spend chart.
 */
export function ModelSpendPanel(props: {
  usage: UseQueryResult<QuotaDataItem[]>
  statsOff: boolean
}) {
  const { t, i18n } = useTranslation()
  const headingId = useId()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { colors } = useChartTheme()
  const rows = props.usage.data
  const ranking = useMemo(
    () => rankModelSpend(rows ?? [], undefined, t('Unknown model')),
    [rows, t]
  )
  const percent = new Intl.NumberFormat(locale, {
    style: 'percent',
    maximumFractionDigits: 0,
  })
  const barColors = accentSeriesColors(
    colors.series[0] ?? '',
    colors.neutral,
    ranking.leaders.length
  )
  let body: ReactNode
  if (props.statsOff) {
    body = (
      <div className='flex flex-1 flex-col justify-center'>
        <EmptyState compact title={t('Usage statistics are off')} />
      </div>
    )
  } else if (props.usage.isPending) {
    body = (
      <ul
        role='status'
        aria-label={t('Loading...')}
        className='flex flex-col gap-3'
      >
        {SKELETON_ROWS.map((row) => (
          <li key={row} className='flex flex-col gap-2'>
            <Skeleton className='h-3.5 w-3/5' />
            <Skeleton className='h-1 w-full' />
          </li>
        ))}
      </ul>
    )
  } else if (props.usage.isError) {
    body = (
      <div role='alert' className='flex flex-1 flex-col justify-center'>
        <ErrorState className='min-h-36' title={t('Failed to load')} />
      </div>
    )
  } else if (ranking.leaders.length === 0) {
    body = (
      <div className='flex flex-1 flex-col justify-center'>
        <EmptyState compact title={t('No spend in this period')} />
      </div>
    )
  } else {
    body = (
      <ol className='visible-scrollbar flex max-h-80 flex-1 flex-col justify-between gap-4 overflow-y-auto pe-2'>
        {ranking.leaders.map((entry, index) => {
          const icon = resolveModelProvider(entry.model)?.icon
          return (
            <li key={entry.model} className='flex flex-col gap-2'>
              <div className='text-ui flex flex-wrap items-center gap-x-3 gap-y-1'>
                <span className='flex min-w-0 items-center gap-2'>
                  {icon && (
                    <span aria-hidden='true' className='shrink-0'>
                      {getLobeIcon(icon, 18)}
                    </span>
                  )}
                  <span className='font-mono wrap-anywhere'>{entry.model}</span>
                </span>
                <span className='ml-auto flex min-w-0 gap-3 font-mono tabular-nums'>
                  <span className='wrap-anywhere'>
                    {renderQuotaCompat(entry.quota, 2, locale)}
                  </span>
                  <span className='text-muted-foreground min-w-10 text-end'>
                    {percent.format(entry.share)}
                  </span>
                </span>
              </div>
              <Progress
                aria-hidden='true'
                value={entry.share * 100}
                className='[&_[data-slot=progress-indicator]]:bg-current'
                style={{ color: barColors[index] }}
              />
            </li>
          )
        })}
      </ol>
    )
  }

  return (
    <section
      aria-labelledby={headingId}
      className='bg-card flex min-w-0 flex-col overflow-hidden rounded-lg border'
    >
      <header className='flex min-h-12 items-center gap-3 px-4 pt-3 sm:px-5'>
        <h2 id={headingId} className='text-title font-medium'>
          {t('Spend by model')}
        </h2>
      </header>
      <div className='flex flex-1 flex-col px-4 pt-4 pb-5 sm:px-5'>{body}</div>
    </section>
  )
}
