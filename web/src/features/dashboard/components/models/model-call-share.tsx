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
import { Input } from '@/components/ui/input'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { formatModelShare } from '@/features/dashboard/lib/charts'
import type { ProcessedChartData } from '@/features/dashboard/types'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'
import { VChart } from '@/lib/vchart'

function ModelCallBreakdown({
  calls,
  activeModel,
  onHighlight,
}: {
  calls: ProcessedChartData['modelCalls']
  activeModel: string | null
  onHighlight: (model: string | null) => void
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [query, setQuery] = useState('')
  const activeRow = useRef<HTMLLIElement>(null)
  useEffect(() => {
    if (activeModel === null) return
    const row = activeRow.current
    const list = row?.parentElement
    if (!row || !list) return
    const { top, bottom } = row.getBoundingClientRect()
    const frame = list.getBoundingClientRect()
    if (top < frame.top) list.scrollTop += top - frame.top
    if (bottom > frame.bottom) list.scrollTop += bottom - frame.bottom
  }, [activeModel])
  const search = query.trim().toLowerCase()
  const matches = search
    ? calls.shares.filter((row) => row.Model.toLowerCase().includes(search))
    : calls.shares
  const share = (count: number) => formatModelShare(count, calls.total, locale)

  return (
    <div className='flex min-w-0 flex-col gap-3'>
      <ol
        aria-label={t('Share')}
        className='visible-scrollbar max-h-60 divide-y overflow-y-auto overscroll-contain pe-2 @lg:max-h-90'
      >
        {calls.shares.map((row) => (
          <li
            key={row.Model}
            ref={activeModel === row.Model ? activeRow : undefined}
            aria-current={activeModel === row.Model ? true : undefined}
            onMouseEnter={() => onHighlight(row.Model)}
            onMouseLeave={() => onHighlight(null)}
            onFocus={() => onHighlight(row.Model)}
            onBlur={() => onHighlight(null)}
            className='hover:bg-brand-subtle focus-within:bg-brand-subtle aria-current:bg-brand-subtle aria-current:text-signal flex min-h-10 items-center gap-2 rounded-sm px-1.5 py-1.5 text-xs'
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
      {calls.shares.length > 1 && (
        <Dialog onOpenChange={() => setQuery('')}>
          <DialogTrigger
            render={<Button type='button' variant='outline' size='sm' />}
          >
            {t('Show all models')} ({formatNumber(calls.shares.length, locale)})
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
                      <TableCell className='wrap-anywhere'>
                        {row.Model}
                      </TableCell>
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
      )}
    </div>
  )
}

export function ModelCallShare({
  chartData,
  themeName,
}: {
  chartData: ProcessedChartData
  themeName: string
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const count = chartData.modelCalls.shares.length
  const modelLabel = useMemo(() => {
    const form = new Intl.PluralRules(locale).select(count)
    if (form === 'one') return t('Model')
    if (form === 'few') return t('Models')
    return t('Models used')
  }, [count, locale, t])
  const shareChart = useRef<IVChart | null>(null)
  const [activeModel, setActiveModel] = useState<string | null>(null)
  const spec = useMemo(
    () => ({
      ...chartData.spec_pie,
      theme: themeName,
      background: 'transparent',
    }),
    [chartData.spec_pie, themeName]
  )
  return (
    <div
      className={cn(
        'mx-auto grid max-w-4xl items-center gap-3 px-2 @lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] @lg:gap-6',
        chartData.modelCalls.ranking.length > 1 ? '@lg:h-112' : '@lg:h-88'
      )}
    >
      <div className='relative mx-auto aspect-square w-full max-w-48 @lg:max-w-80'>
        <VChart
          key={themeName}
          spec={spec}
          onPointerOver={({ datum }: { datum?: { Model?: string } }) =>
            setActiveModel(datum?.Model ?? null)
          }
          onPointerOut={() => setActiveModel(null)}
          onReady={(chart: IVChart) => {
            shareChart.current = chart
          }}
        />
        <div
          aria-hidden='true'
          className='pointer-events-none absolute inset-0 flex flex-col items-center justify-center'
        >
          <span className='text-lg font-semibold tabular-nums @lg:text-xl'>
            {formatNumber(count, locale)}
          </span>
          <span className='text-muted-foreground text-xs'>{modelLabel}</span>
        </div>
      </div>
      <ModelCallBreakdown
        calls={chartData.modelCalls}
        activeModel={activeModel}
        onHighlight={(model) =>
          shareChart.current?.setHovered(
            model === null ? null : { Model: model }
          )
        }
      />
    </div>
  )
}
