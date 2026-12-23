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
import { ArrowRightIcon, CrownSimpleIcon } from '@phosphor-icons/react'
import { useTranslation } from 'react-i18next'

import { Progress } from '@/components/ui/progress'
import { formatModelShare } from '@/features/dashboard/lib/charts'
import { toIntlLocale } from '@/i18n/languages'
import { cn } from '@/lib/utils'

import { ModelActivity } from './model-activity'

interface ComparisonScale {
  trend: boolean
  current: boolean
  spend: boolean
  zoom: boolean
  paired: boolean
  maximum: number
  offsets?: number[]
  total: number
  periodTotal: number
  formatValue: (value: number) => string
}

export function ModelComparisonHeader({
  scale,
  labels,
  totals,
  excluding,
}: {
  scale: ComparisonScale
  labels: string[]
  totals: number[]
  excluding: boolean
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { formatValue, total, periodTotal, maximum } = scale
  let caption = t('Bar scale up to {{value}}', { value: formatValue(maximum) })
  if (scale.trend) caption = t('Own scale per row')
  else if (scale.paired) caption = t('Previous → current')
  else if (scale.zoom) {
    caption = t('Bar scale without leader up to {{value}}', {
      value: formatValue(maximum),
    })
  }
  const title = excluding ? t('Remaining total') : t('Total')
  return (
    <div className='text-muted-foreground col-span-full grid min-w-0 grid-cols-subgrid gap-y-2 py-1 text-xs'>
      {totals.length > 2 ? (
        <div
          role={excluding ? 'status' : undefined}
          className='bg-muted/50 col-span-full grid grid-cols-subgrid items-center gap-y-1 rounded-md border px-2 py-2'
        >
          <div className='col-span-2 min-w-0'>
            <div className='text-foreground font-medium'>{title}</div>
            <div className='flex flex-wrap gap-x-1 text-[0.6875rem]'>
              <span>{labels[0]}</span>
              {scale.current && <span>· {t('still counting')}</span>}
            </div>
          </div>
          <span className='text-foreground col-span-2 col-start-1 row-start-2 h-6 min-w-0 @lg/series:col-auto @lg/series:row-auto @lg/series:h-8'>
            <ModelActivity
              values={totals}
              kind={scale.spend ? 'area' : 'line'}
              current={scale.current}
              offsets={scale.offsets}
            />
          </span>
          <span className='text-foreground text-end font-mono font-semibold tabular-nums'>
            {formatValue(total)}
          </span>
          <span className='col-start-3 row-start-2 text-end font-mono tabular-nums @lg/series:col-auto @lg/series:row-auto'>
            {formatModelShare(total, periodTotal, locale)}
          </span>
        </div>
      ) : (
        <div className='col-span-full space-y-1.5'>
          <div
            className={cn(
              'bg-muted/50 grid rounded-md border',
              labels.length === 2 && 'grid-cols-2 divide-x'
            )}
          >
            {labels.map((label, index) => (
              <div
                key={label}
                className='flex min-w-0 flex-col justify-between gap-1 px-2.5 py-2 @xl/series:flex-row @xl/series:items-center @xl/series:px-3'
              >
                <span className='flex min-w-0 flex-wrap items-center gap-x-1 text-[0.6875rem] @sm/series:text-xs'>
                  <span>{label}</span>
                  {scale.current && index === labels.length - 1 && (
                    <span className='hidden @xs/series:inline'>
                      · {t('still counting')}
                    </span>
                  )}
                </span>
                <span className='text-foreground font-mono font-semibold tabular-nums'>
                  {formatValue(totals[index])}
                </span>
              </div>
            ))}
          </div>
          {scale.current && (
            <div className='text-end text-[0.6875rem] @xs/series:hidden'>
              {t('Current interval still counting')}
            </div>
          )}
          {excluding && (
            <div
              role='status'
              className='flex items-center justify-between gap-1 px-2'
            >
              <span>{title}</span>
              <span className='font-mono tabular-nums'>
                {formatValue(total)} ·{' '}
                {formatModelShare(total, periodTotal, locale)}
              </span>
            </div>
          )}
        </div>
      )}
      <div className='col-span-full flex items-center justify-between gap-2 px-2 text-[0.6875rem]'>
        <span>{caption}</span>
        <span className='shrink-0'>
          <span className='@max-sm/series:hidden'>{t('Period total')} · </span>
          {t('Share of total')}
        </span>
      </div>
    </div>
  )
}

export function ModelComparisonValues({
  scale,
  timeline,
  total,
  display,
  share,
  leader,
}: {
  scale: ComparisonScale
  timeline: number[]
  total: number
  display: string
  share: string
  leader: boolean
}) {
  const { t } = useTranslation()
  let chart = (
    <Progress
      aria-hidden='true'
      value={scale.maximum ? Math.min(100, (total / scale.maximum) * 100) : 0}
      className='w-full [&_[data-slot=progress-indicator]]:bg-current [&_[data-slot=progress-track]]:h-1.5'
    />
  )
  if (scale.trend) {
    chart = (
      <ModelActivity
        values={timeline}
        kind={scale.spend ? 'area' : 'line'}
        current={scale.current}
        offsets={scale.offsets}
      />
    )
  } else if (scale.paired) {
    chart = (
      <span className='grid w-full grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-1 font-mono text-[0.6875rem] tabular-nums @xl/series:text-xs [&>span]:truncate [&>span:last-child]:text-end'>
        <span>{scale.formatValue(timeline[0])}</span>
        <ArrowRightIcon className='size-3' />
        <span>{scale.formatValue(timeline[1])}</span>
      </span>
    )
  } else if (scale.zoom && leader) {
    chart = (
      <span className='flex items-center gap-1.5 text-xs font-medium'>
        <CrownSimpleIcon className='size-3.5' />
        {t('Leader')}
      </span>
    )
  }
  return (
    <>
      <span
        className={cn(
          'text-muted-foreground group-hover/row:text-signal group-focus-visible/row:text-signal col-span-2 col-start-1 row-start-2 flex h-5 min-w-0 items-center @lg/series:col-auto @lg/series:row-auto @lg/series:h-8',
          leader && 'text-signal'
        )}
      >
        {chart}
      </span>
      <span className='text-end font-mono font-semibold tabular-nums @lg/series:ps-1.5'>
        {display}
      </span>
      <span className='text-muted-foreground col-start-3 row-start-2 min-w-14 text-end font-mono tabular-nums @lg/series:col-auto @lg/series:row-auto @lg/series:min-w-16'>
        {share}
      </span>
    </>
  )
}
