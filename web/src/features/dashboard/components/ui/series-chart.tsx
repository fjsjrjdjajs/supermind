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
  CheckIcon,
  MagnifyingGlassIcon,
  SquaresFourIcon,
} from '@phosphor-icons/react'
import type { IVChart } from '@visactor/vchart'
import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { Progress } from '@/components/ui/progress'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { formatModelShare, moneyAxes } from '@/features/dashboard/lib/charts'
import type { ProcessedChartData } from '@/features/dashboard/types'
import { toIntlLocale } from '@/i18n/languages'
import { getCurrencyDisplay } from '@/lib/currency'
import { formatLogQuota, formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'
import { VChart } from '@/lib/vchart'

type SeriesField = 'Model' | 'User' | 'model'
type SeriesPoint = Record<string, unknown>

interface SeriesChartProps {
  spec: ProcessedChartData['spec_line']
  field: SeriesField
  theme: string
  accent: string
}

export function SeriesChart({ spec, field, theme, accent }: SeriesChartProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [previewName, setPreviewName] = useState<string | null>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const chart = useRef<IVChart | null>(null)
  const legend = useRef<HTMLDivElement>(null)
  const [filter, setFilter] = useState<{
    name: string
    mode: 'only' | 'except'
  } | null>(null)
  const selected = filter?.mode === 'only' ? filter.name : null
  const excluded = filter?.mode === 'except' ? filter.name : null
  const data: { id: string; values: SeriesPoint[] } = spec.data[0]
  const chartKind = spec.series?.[0]?.point?.visible ? 'points' : spec.type
  const spend = typeof data.values[0]?.rawQuota === 'number'
  const series = useMemo(() => {
    const totals = new Map<string, number>()
    for (const row of data.values) {
      const name = String(row[field])
      const value = Number(row.rawQuota ?? row.Count ?? row.tokens ?? 0)
      totals.set(name, (totals.get(name) ?? 0) + value)
    }
    const scale: {
      domain?: string[]
      range?: string[]
      specified?: Record<string, string>
    } = spec.color ?? {}
    const palette = new Map(
      scale.domain?.map((name, index) => [name, scale.range?.[index]])
    )
    for (const [name, color] of Object.entries(scale.specified ?? {})) {
      palette.set(name, color)
    }
    const ordered =
      field === 'model'
        ? new Set([...palette.keys(), ...totals.keys()])
        : totals.keys()
    return [...ordered]
      .filter((name) => totals.has(name))
      .map((name) => {
        const total = totals.get(name) ?? 0
        return {
          name,
          color: palette.get(name),
          total,
          display: spend
            ? formatLogQuota(total, locale)
            : formatNumber(total, locale),
        }
      })
  }, [data, field, spec.color, spend, locale])

  const compare = field === 'Model' && series.length > 1
  const leader = series[0]
  const canExclude =
    compare && leader.total > series[1].total && series[1].total > 0
  const excluding = canExclude && excluded === leader.name
  if (
    (excluded !== null && !excluding) ||
    (selected !== null && !series.some((item) => item.name === selected))
  ) {
    setFilter(null)
  }
  const visibleSeries = excluding ? series.slice(1) : series
  const maximum = visibleSeries[0]?.total ?? 0
  const periodTotal = compare
    ? series.reduce((sum, row) => sum + row.total, 0)
    : 0

  const view = useMemo(() => {
    const base = {
      ...spec,
      theme,
      background: 'transparent',
      select: { trigger: [], triggerOff: [] },
    }
    if (selected === null && !excluding) return base
    const rows = data.values.filter((row) =>
      excluding ? row[field] !== excluded : row[field] === selected
    )
    const totals = new Map<unknown, number>()
    let axes = spec.axes
    if (spend) {
      let maxQuota = 0
      for (const row of rows) {
        const total = (totals.get(row.Time) ?? 0) + Number(row.rawQuota)
        totals.set(row.Time, total)
        maxQuota = Math.max(maxQuota, total)
      }
      const { quotaPerUnit } = getCurrencyDisplay().config
      axes = moneyAxes(
        maxQuota / quotaPerUnit,
        field === 'User' ? 1 : quotaPerUnit,
        locale
      )
    }
    const values = rows.map((row) => ({
      ...row,
      ...(excluding ? { excludedModel: excluded } : { seriesOnly: true }),
      ...(spend && { TimeSum: totals.get(row.Time) }),
    }))
    return {
      ...base,
      axes,
      data: [{ ...data, values }],
      color:
        selected === null ? spec.color : { specified: { [selected]: accent } },
    }
  }, [
    spec,
    data,
    field,
    theme,
    accent,
    selected,
    excluded,
    excluding,
    spend,
    locale,
  ])

  const showAll = field === 'User' ? t('All users') : t('All models')
  const preview = (name: string | null) => {
    if (selected !== null) return
    setPreviewName(name)
    if (!chart.current) return
    if (name === null) {
      chart.current.setSelected(null)
      return
    }
    const target =
      spec.type === 'bar'
        ? data.values
            .filter((row) => row[field] === name)
            .map((row) => ({ [field]: name, [spec.xField]: row[spec.xField] }))
        : { [field]: name }
    chart.current.setSelected(target)
  }

  const select = (name: string | null, mode: 'only' | 'except' = 'only') => {
    chart.current?.setSelected(null)
    setPreviewName(null)
    if (legend.current && compare && (name === null || mode === 'except')) {
      legend.current.scrollTop = 0
    }
    setFilter(name === null ? null : { name, mode })
  }
  const target = visibleSeries.find(
    (item) => item.name === (selected ?? previewName)
  )
  let summary = target ?? (leader?.total > 0 ? leader : undefined)
  if (excluding && !target) {
    const total = periodTotal - leader.total
    summary = {
      ...leader,
      total,
      display: spend
        ? formatLogQuota(total, locale)
        : formatNumber(total, locale),
    }
  }
  const searchLabel =
    field === 'User' ? t('Filter by username') : t('Search models')
  let label = spend ? t('Highest spend') : t('Most calls')
  if (selected !== null) {
    label = t('Selected series')
  } else if (target) {
    label = t('Series preview')
  } else if (excluding) {
    label = t('Total excluding')
  } else if (compare && leader.total === series[1].total) {
    label = t('Tied for first')
  }

  return (
    <div className='@container/series flex h-full min-w-0 flex-col gap-2'>
      {field !== 'model' && (summary || series.length > 6) && (
        <div className='flex h-10 min-w-0 items-center gap-2 text-xs @md/series:h-7'>
          {summary && (
            <div
              role={selected !== null || excluding ? 'status' : undefined}
              className='grid min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-1.5 gap-y-0.5 @md/series:flex'
            >
              {selected !== null ? (
                <CheckIcon
                  weight='bold'
                  className='text-signal size-3.5 shrink-0'
                />
              ) : (
                <span
                  aria-hidden='true'
                  className='bg-chart-1 size-2 shrink-0 rounded-full'
                />
              )}
              <span className='text-muted-foreground col-span-2 shrink-0'>
                {label}
              </span>
              <span
                className='col-span-2 truncate font-medium'
                title={summary.name}
              >
                {summary.name}
              </span>
              <span className='text-signal shrink-0 font-mono font-semibold tabular-nums'>
                {summary.display}
                {periodTotal > 0 && (
                  <span className='text-muted-foreground ms-1.5 font-normal'>
                    · {formatModelShare(summary.total, periodTotal, locale)}
                  </span>
                )}
              </span>
            </div>
          )}
          {series.length > 6 && (
            <Popover open={searchOpen} onOpenChange={setSearchOpen}>
              <PopoverTrigger
                render={
                  <Button
                    type='button'
                    variant='ghost'
                    size='icon-sm'
                    className='ms-auto shrink-0'
                    aria-label={searchLabel}
                    title={searchLabel}
                  />
                }
              >
                <MagnifyingGlassIcon />
              </PopoverTrigger>
              <PopoverContent
                align='end'
                className='w-[min(24rem,calc(100vw-2rem))] p-0'
              >
                <Command label={searchLabel}>
                  <CommandInput placeholder={searchLabel} />
                  <CommandList>
                    <CommandEmpty>{t('No results found')}</CommandEmpty>
                    {visibleSeries.map((item) => (
                      <CommandItem
                        key={item.name}
                        value={item.name}
                        onSelect={() => {
                          select(item.name === selected ? null : item.name)
                          setSearchOpen(false)
                        }}
                      >
                        <span className='min-w-0 flex-1 wrap-anywhere'>
                          {item.name}
                        </span>
                        <span className='font-mono text-xs tabular-nums'>
                          {item.display}
                        </span>
                        {item.name === selected && <CheckIcon weight='bold' />}
                      </CommandItem>
                    ))}
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
          )}
        </div>
      )}
      {field === 'model' && selected !== null && (
        <div
          role='status'
          title={selected}
          className='text-signal flex min-w-0 items-center justify-center gap-1.5 text-xs font-semibold'
        >
          <CheckIcon weight='bold' className='size-3.5 shrink-0' />
          <span className='truncate'>{selected}</span>
        </div>
      )}
      <div className='min-h-0 flex-1'>
        <VChart
          key={`${theme}-${chartKind}`}
          spec={view}
          onReady={(instance: IVChart) => {
            chart.current = instance
          }}
        />
      </div>
      {series.length > 0 && (
        <div
          className={cn(
            'flex min-w-0 items-start gap-2 border-t pt-2',
            compare && 'flex-col gap-1'
          )}
        >
          <div className={cn('flex items-center gap-1', compare && 'w-full')}>
            <Button
              type='button'
              size='sm'
              variant='outline'
              aria-label={showAll}
              title={showAll}
              aria-pressed={selected === null && !excluding}
              className='aria-pressed:border-brand/40 aria-pressed:bg-brand-subtle aria-pressed:text-signal shrink-0'
              onClick={() => select(null)}
            >
              <SquaresFourIcon data-icon='inline-start' />
              {t('All')}
              {compare && (
                <span className='font-mono tabular-nums'>
                  {formatNumber(series.length, locale)}
                </span>
              )}
            </Button>
            {canExclude && (
              <Button
                type='button'
                size='sm'
                variant='ghost'
                aria-pressed={excluding}
                className='text-muted-foreground aria-pressed:bg-brand-subtle aria-pressed:text-signal'
                onClick={() => select(excluding ? null : leader.name, 'except')}
              >
                {t('Without leader')}
              </Button>
            )}
            {compare && (
              <span className='text-muted-foreground ms-auto pe-2 text-xs whitespace-nowrap @max-2xs/series:sr-only'>
                {t('Period total')}
              </span>
            )}
          </div>
          <ToggleGroup
            ref={legend}
            aria-label={field === 'User' ? t('Users') : t('Models')}
            size='sm'
            orientation={compare ? 'vertical' : 'horizontal'}
            spacing={1}
            value={selected === null ? [] : [selected]}
            onValueChange={(names) => select(names[0] ?? null)}
            className={cn(
              'visible-scrollbar min-w-0 snap-y snap-mandatory scroll-py-0.5 overflow-y-auto overscroll-contain p-0.5',
              compare
                ? 'grid max-h-41 w-full grid-cols-[auto_minmax(0,1fr)_auto] gap-x-2 gap-y-0 @sm/series:grid-cols-[auto_minmax(0,1fr)_minmax(5rem,0.85fr)_auto]'
                : 'max-h-16 flex-1 flex-wrap content-start gap-1 px-1'
            )}
          >
            {visibleSeries.map(({ name, color, total, display }) => (
              <ToggleGroupItem
                key={name}
                value={name}
                title={name}
                aria-label={name}
                aria-description={compare ? display : undefined}
                onMouseEnter={() => preview(name)}
                onMouseLeave={() => preview(null)}
                onFocus={() => preview(name)}
                onBlur={() => preview(null)}
                className={cn(
                  'aria-pressed:border-brand/40 aria-pressed:bg-brand-subtle aria-pressed:text-signal max-w-full snap-start aria-pressed:font-semibold',
                  compare
                    ? 'col-span-full grid h-10 min-w-0 grid-cols-subgrid content-center gap-x-2 gap-y-1 text-start @sm/series:h-8'
                    : 'text-muted-foreground gap-1.5'
                )}
              >
                {selected === name ? (
                  <CheckIcon weight='bold' />
                ) : (
                  <span
                    aria-hidden='true'
                    className='bg-subtle-foreground size-2 shrink-0 rounded-sm'
                    style={{ backgroundColor: color }}
                  />
                )}
                <span className='min-w-0 truncate'>{name}</span>
                {compare && (
                  <>
                    <Progress
                      aria-hidden='true'
                      value={maximum ? (total / maximum) * 100 : 0}
                      className='col-span-2 col-start-2 row-start-2 min-w-0 @sm/series:col-auto @sm/series:row-auto [&_[data-slot=progress-indicator]]:bg-current'
                      style={{ color: selected === name ? accent : color }}
                    />
                    <span className='text-end font-mono tabular-nums'>
                      {display}
                    </span>
                  </>
                )}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
      )}
    </div>
  )
}
