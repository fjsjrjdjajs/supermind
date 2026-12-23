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
  ArrowLeftIcon,
  CheckIcon,
  MagnifyingGlassIcon,
  SquaresFourIcon,
} from '@phosphor-icons/react'
import type { IVChart } from '@visactor/vchart'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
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
import { CHART_POINT_BUDGET } from '@/features/dashboard/constants'
import {
  formatChartSpend,
  formatModelShare,
  moneyAxes,
} from '@/features/dashboard/lib/charts'
import type { ProcessedChartData } from '@/features/dashboard/types'
import { toIntlLocale } from '@/i18n/languages'
import { getCurrencyDisplay } from '@/lib/currency'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'
import { VChart } from '@/lib/vchart'

import {
  ModelComparisonHeader,
  ModelComparisonValues,
} from '../models/model-comparison'

type SeriesField = 'Model' | 'User' | 'model'
type SeriesPoint = Record<string, unknown>

interface SeriesChartProps {
  spec: ProcessedChartData['spec_line']
  field: SeriesField
  theme: string
  accent: string
  comparison?: boolean
  openPeriod?: string
  periodLabels?: string[]
  periodOffsets?: number[]
}

export function SeriesChart({
  spec,
  field,
  theme,
  accent,
  openPeriod,
  periodLabels,
  periodOffsets,
  comparison = false,
}: SeriesChartProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [previewName, setPreviewName] = useState<string | null>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const chart = useRef<IVChart | null>(null)
  const legend = useRef<HTMLDivElement>(null)
  const selectedRow = useRef<HTMLButtonElement>(null)
  const allButton = useRef<HTMLButtonElement>(null)
  const excludeButton = useRef<HTMLButtonElement>(null)
  const restoreFilter = useRef<'all' | 'except' | null>(null)
  const centerSearchResult = useRef(false)
  const [selected, setSelected] = useState<string | null>(null)
  const [excluded, setExcluded] = useState<string | null>(null)
  const returnTo = useRef<string | null>(null)
  const previousSelection = useRef<string | null>(null)
  const data: { id: string; values: SeriesPoint[] } = spec.data[0]
  const chartKind = spec.series?.[0]?.point?.visible ? 'points' : spec.type
  const spend = typeof data.values[0]?.rawQuota === 'number'
  const { series, periods } = useMemo(() => {
    const totals = new Map<string, number>()
    const timelines = new Map<string, number[]>()
    const times = new Set<string>()
    for (const row of data.values) {
      const name = String(row[field])
      const value = Number(row.rawQuota ?? row.Count ?? row.tokens ?? 0)
      totals.set(name, (totals.get(name) ?? 0) + value)
      if (field === 'Model') {
        times.add(String(row.Time))
        const values = timelines.get(name) ?? []
        values.push(value)
        timelines.set(name, values)
      }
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
    const series = [...ordered]
      .filter((name) => totals.has(name))
      .map((name) => {
        const total = totals.get(name) ?? 0
        return {
          name,
          color: palette.get(name),
          total,
          timeline: timelines.get(name) ?? [],
          display: spend
            ? formatChartSpend(total, locale)
            : formatNumber(total, locale),
        }
      })
    return { series, periods: [...times] }
  }, [data, field, spec.color, spend, locale])

  const compare = field === 'Model' && series.length > 1
  const leader = series[0]
  const canExclude =
    compare && leader.total > series[1].total && series[1].total > 0
  const excluding = canExclude && excluded === leader.name
  if (excluded !== null && !excluding) setExcluded(null)
  const visibleSeries = excluding ? series.slice(1) : series
  const selectedIndex =
    selected === null
      ? -1
      : visibleSeries.findIndex((item) => item.name === selected)
  if (selected !== null && selectedIndex === -1) setSelected(null)
  const maximum = visibleSeries[0]?.total ?? 0
  const periodTotal = compare
    ? series.reduce((sum, row) => sum + row.total, 0)
    : 0

  const detailed = compare && comparison
  const current = openPeriod !== undefined && openPeriod === periods.at(-1)
  const separate = detailed && selected === null
  const focusModel =
    excluding && maximum > (visibleSeries[1]?.total ?? 0)
      ? visibleSeries[0].name
      : null
  const formatValue = (value: number) =>
    spend ? formatChartSpend(value, locale) : formatNumber(value, locale)
  const totalsByTime = useMemo(() => {
    const totals = Array<number>(periods.length).fill(0)
    if (separate) {
      for (const row of series) {
        if (row.name === excluded) continue
        row.timeline.forEach((value, i) => {
          totals[i] += value
        })
      }
    }
    return totals
  }, [separate, periods.length, series, excluded])

  const hasTrend = totalsByTime.filter((value) => value > 0).length > 1
  const paired = periods.length === 2 && hasTrend
  const second = visibleSeries[1]?.total ?? 0
  const zoom = !hasTrend && second > 0 && maximum > 10 * second
  const scale = {
    trend: hasTrend && !paired,
    offsets: periodOffsets,
    total: excluding ? periodTotal - leader.total : periodTotal,
    periodTotal,
    current,
    spend,
    paired,
    zoom,
    maximum: zoom ? second : maximum,
    formatValue,
  }

  useLayoutEffect(() => {
    if (separate) chart.current = null
    const list = legend.current
    if (!list) return
    const row = returnTo.current
      ? [...list.querySelectorAll('button')].find(
          (el) => el.getAttribute('aria-label') === returnTo.current
        )
      : selectedRow.current
    const showSelection = (center: boolean) => {
      if (!row) return
      const item = row.getBoundingClientRect()
      const frame = list.getBoundingClientRect()
      if (center || item.top < frame.top || item.bottom > frame.bottom) {
        list.scrollTop +=
          item.top - frame.top + (item.height - frame.height) / 2
      }
    }
    // Centre a search result or a model that changed rank after a date
    // change. Keep a direct click in place so the same row can be toggled.
    const moved = selected !== null && previousSelection.current === selected
    previousSelection.current = selected
    if (row && (centerSearchResult.current || moved)) {
      showSelection(true)
      if (returnTo.current) row.focus({ preventScroll: true })
    } else if (selectedIndex < 0 && !returnTo.current) {
      list.scrollTop = 0
    }
    if (restoreFilter.current === 'all') {
      allButton.current?.focus({ preventScroll: true })
    }
    if (restoreFilter.current === 'except') {
      excludeButton.current?.focus({ preventScroll: true })
    }
    restoreFilter.current = null
    centerSearchResult.current = false
    returnTo.current = null
    if (!row || selected === null || typeof ResizeObserver === 'undefined') {
      return
    }
    const observer = new ResizeObserver(() => showSelection(false))
    observer.observe(row)
    observer.observe(list)
    return () => observer.disconnect()
  }, [selected, selectedIndex, excluded, separate, visibleSeries.length])

  const firstVisible = visibleSeries[0]?.name
  const view = useMemo(() => {
    const base = {
      ...spec,
      theme,
      background: 'transparent',
      select: { trigger: [], triggerOff: [] },
    }
    if (separate) return base
    let points = data.values
    if (
      field === 'Model' &&
      spec.type === 'bar' &&
      selected === null &&
      points.length > CHART_POINT_BUDGET
    ) {
      // Skip zero-height rectangles on dense plots. The first interval keeps
      // the series order, and one complete series keeps every empty interval.
      const firstTime = points[0].Time
      points = points.filter(
        (row) =>
          row.rawQuota !== 0 ||
          row.Time === firstTime ||
          row.Model === firstVisible
      )
    }
    if (selected === null && !excluding) {
      return points === data.values
        ? base
        : { ...base, data: [{ ...data, values: points }] }
    }
    const rows = points.filter((row) =>
      selected !== null ? row[field] === selected : row[field] !== excluded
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
      ...(selected === null
        ? { excludedModel: excluded, focusModel }
        : { seriesOnly: true }),
      ...(spend && { TimeSum: totals.get(row.Time) }),
    }))
    let color = spec.color
    if (selected !== null) {
      color = { specified: { [selected]: accent } }
    } else if (focusModel !== null) {
      color = { ...spec.color, specified: { [focusModel]: accent } }
    }
    if (
      detailed &&
      selected !== null &&
      periodLabels?.length === periods.length &&
      periods.length <= 2
    ) {
      const [xAxis, yAxis] = axes
      const axisLabels = new Map(
        rows.map((point, index) => {
          const value = Number(point.rawQuota ?? point.Count ?? 0)
          const display = spend
            ? formatChartSpend(value, locale)
            : formatNumber(value, locale)
          const lines = [periodLabels[index], display]
          if (current && index === rows.length - 1) {
            lines.push(t('still counting'))
          }
          return [point.Time, lines]
        })
      )
      axes = [
        {
          ...xAxis,
          sampling: false,
          label: {
            ...xAxis.label,
            autoHideSeparation: 2,
            style: { ...xAxis.label?.style, fontSize: 11 },
            formatMethod: (time: string) => axisLabels.get(time) ?? time,
          },
        },
        yAxis,
      ]
    }
    return {
      ...base,
      ...(detailed &&
        selected !== null &&
        spec.type === 'bar' && { barMaxWidth: 64 }),
      axes,
      data: [{ ...data, values }],
      color,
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
    focusModel,
    firstVisible,
    separate,
    detailed,
    periods.length,
    periodLabels,
    current,
    t,
  ])

  const showAll = field === 'User' ? t('All users') : t('All models')
  const preview = (name: string | null) => {
    if (selected !== null || separate) return
    setPreviewName(name)
    if (!chart.current) return
    if (name === null) {
      chart.current.setSelected(null)
      return
    }
    const target =
      spec.type === 'bar'
        ? data.values
            .filter(
              (row) => row[field] === name && Number(row[spec.yField]) > 0
            )
            .map((row) => ({ [field]: name, [spec.xField]: row[spec.xField] }))
        : { [field]: name }
    chart.current.setSelected(
      Array.isArray(target) && !target.length ? null : target
    )
  }

  const select = (name: string | null, mode: 'only' | 'except' = 'only') => {
    chart.current?.setSelected(null)
    setPreviewName(null)
    if (mode === 'except' || name === null) {
      if (detailed && selected !== null) {
        if (document.activeElement === allButton.current) {
          restoreFilter.current = 'all'
        }
        if (document.activeElement === excludeButton.current) {
          restoreFilter.current = 'except'
        }
      }
      setExcluded(name)
      setSelected(null)
      if (legend.current) legend.current.scrollTop = 0
    } else {
      setSelected(name)
    }
  }

  const clearSelection = () => {
    returnTo.current = selected
    centerSearchResult.current = true
    setSelected(null)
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
        ? formatChartSpend(total, locale)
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

  const showFullName = field === 'Model' && selected !== null

  const filters = (
    <div className='flex shrink-0 items-center gap-1'>
      <Button
        type='button'
        size='sm'
        variant='outline'
        ref={allButton}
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
          ref={excludeButton}
          aria-pressed={excluding}
          className='text-muted-foreground aria-pressed:bg-brand-subtle aria-pressed:text-signal'
          onClick={() => select(excluding ? null : leader.name, 'except')}
        >
          {t('Without leader')}
        </Button>
      )}
    </div>
  )

  return (
    <div className='@container/series flex h-full min-w-0 flex-col gap-2'>
      {field !== 'model' && (summary || series.length > 6) && (
        <div
          className={cn(
            'flex min-w-0 items-center gap-2 text-xs',
            !separate && 'min-h-10 @md/series:min-h-7'
          )}
        >
          {separate && filters}
          {summary && !separate && (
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
              <span
                className={cn(
                  'text-muted-foreground shrink-0',
                  showFullName ? 'truncate' : 'col-span-2'
                )}
              >
                {label}
              </span>
              <span
                className={cn(
                  'min-w-0 font-medium',
                  showFullName
                    ? 'line-clamp-2 wrap-anywhere @max-md/series:order-last @max-md/series:col-span-full'
                    : 'col-span-2 truncate'
                )}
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
                          if (item.name === selected) {
                            clearSelection()
                          } else {
                            centerSearchResult.current = true
                            select(item.name)
                          }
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
      {!separate && (
        <div className='min-h-0 flex-1'>
          <VChart
            key={`${theme}-${chartKind}`}
            spec={view}
            onReady={(instance: IVChart) => {
              chart.current = instance
            }}
          />
        </div>
      )}
      {series.length > 0 && (
        <div
          className={cn(
            'flex min-w-0 items-start gap-2 border-t pt-2',
            compare && 'flex-col gap-1',
            separate &&
              'grid min-h-0 flex-1 grid-cols-[auto_minmax(0,1fr)_auto] grid-rows-[auto_minmax(0,1fr)] items-stretch gap-x-2 border-0 pt-0 @lg/series:grid-cols-[auto_minmax(0,1.1fr)_minmax(0,1fr)_minmax(5.5rem,max-content)_minmax(4rem,max-content)]'
          )}
        >
          {!separate && (
            <div
              className={cn(
                'flex flex-wrap items-center gap-1',
                compare && 'w-full'
              )}
            >
              {filters}
              {compare && !detailed && (
                <span className='text-muted-foreground ms-auto pe-2 text-xs whitespace-nowrap @max-2xs/series:sr-only'>
                  {t('Period total')}
                </span>
              )}
              {detailed && selected !== null && (
                <Button
                  variant='ghost'
                  size='sm'
                  aria-label={t('Clear selection')}
                  title={t('Clear selection')}
                  className='ms-auto shrink-0 @max-xs/series:size-7 @max-xs/series:p-0'
                  onClick={clearSelection}
                >
                  <ArrowLeftIcon />
                  <span className='@max-xs/series:sr-only'>
                    {t('Clear selection')}
                  </span>
                </Button>
              )}
            </div>
          )}
          {separate && (
            <ModelComparisonHeader
              scale={scale}
              labels={periodLabels ?? periods}
              totals={totalsByTime}
              excluding={excluding}
            />
          )}
          <ToggleGroup
            key={`${excluding}-${visibleSeries.length}`}
            ref={legend}
            aria-label={field === 'User' ? t('Users') : t('Models')}
            size='sm'
            orientation={compare ? 'vertical' : 'horizontal'}
            spacing={1}
            value={selected === null ? [] : [selected]}
            onValueChange={(names) => {
              if (separate && names[0]) {
                centerSearchResult.current = true
              }
              if (!names.length) clearSelection()
              else select(names[0] ?? null)
            }}
            className={cn(
              'visible-scrollbar min-w-0 snap-y snap-mandatory scroll-py-0.5 overflow-y-auto overscroll-contain p-0.5 [overflow-anchor:none]',
              compare
                ? 'grid w-full gap-x-2 gap-y-0'
                : 'max-h-16 flex-1 flex-wrap content-start gap-1 px-1',
              detailed &&
                !separate &&
                'max-h-51 grid-cols-[auto_minmax(0,1fr)_auto] @sm/series:max-h-41 @sm/series:grid-cols-[auto_minmax(0,1fr)_auto_auto]',
              compare &&
                !detailed &&
                !separate &&
                'max-h-51 grid-cols-[auto_minmax(0,1fr)_auto] @sm/series:max-h-41 @sm/series:grid-cols-[auto_minmax(0,1fr)_minmax(5rem,0.85fr)_auto]',
              separate &&
                'col-span-full min-h-0 auto-rows-[20%] grid-cols-subgrid content-start gap-y-0 border-t p-0 scroll-p-0 @lg/series:auto-rows-[calc(100%/7)]'
            )}
          >
            {visibleSeries.map(({ name, color, total, display, timeline }) => {
              const share = detailed
                ? formatModelShare(total, periodTotal, locale)
                : ''
              // Keep variant IDs readable when several models share a long prefix.
              const suffix =
                field === 'Model' && name.length > 16
                  ? [...name].slice(-8).join('')
                  : ''
              let dot = name === focusModel ? accent : color
              if (selected !== null) {
                dot = name === selected ? accent : 'var(--subtle-foreground)'
              } else if (separate && maximum === second && total === maximum) {
                dot = undefined
              }
              const isLeader =
                !selected &&
                total > 0 &&
                total === maximum &&
                total !== visibleSeries[1]?.total
              const description =
                separate && periods.length === 2
                  ? `${periodLabels?.[0] ?? periods[0]}: ${formatValue(timeline[0])}, ${periodLabels?.[1] ?? periods[1]}: ${formatValue(timeline[1])}. `
                  : ''
              return (
                <ToggleGroupItem
                  key={name}
                  ref={selected === name ? selectedRow : undefined}
                  value={name}
                  title={description ? `${name}\n${description.trim()}` : name}
                  aria-label={name}
                  aria-description={
                    compare
                      ? description + display + (detailed ? ' · ' + share : '')
                      : undefined
                  }
                  onMouseEnter={() => preview(name)}
                  onMouseLeave={() => preview(null)}
                  onFocus={() => preview(name)}
                  onBlur={() => preview(null)}
                  className={cn(
                    'aria-pressed:border-brand/40 aria-pressed:bg-brand-subtle aria-pressed:text-signal max-w-full snap-start aria-pressed:font-semibold',
                    compare
                      ? 'col-span-full grid h-10 min-w-0 grid-cols-subgrid content-center gap-x-2 gap-y-1 text-start'
                      : 'text-muted-foreground gap-1.5',
                    compare && !separate && '@sm/series:h-8',
                    detailed &&
                      !separate &&
                      '@max-sm/series:gap-y-0 @max-sm/series:leading-4',
                    separate &&
                      'group/row h-full min-h-0 px-2 focus-visible:outline-offset-[-2px]',
                    separate && isLeader && 'bg-brand-subtle/50'
                  )}
                >
                  {selected === name ? (
                    <CheckIcon weight='bold' />
                  ) : (
                    <span
                      aria-hidden='true'
                      className='bg-subtle-foreground size-2 shrink-0 rounded-sm'
                      style={{ backgroundColor: dot }}
                    />
                  )}
                  <span
                    className={cn(
                      'min-w-0 truncate',
                      suffix && 'flex',
                      detailed && !separate && '@max-sm/series:col-span-2'
                    )}
                  >
                    {suffix ? (
                      <>
                        <span className='truncate'>
                          {name.slice(0, -suffix.length)}
                        </span>
                        <span className='shrink-0'>{suffix}</span>
                      </>
                    ) : (
                      name
                    )}
                  </span>
                  {separate && (
                    <ModelComparisonValues
                      scale={scale}
                      total={total}
                      display={display}
                      timeline={timeline}
                      share={share}
                      leader={isLeader}
                    />
                  )}
                  {!separate && detailed && (
                    <>
                      <span className='text-end font-mono tabular-nums @max-sm/series:col-start-2 @max-sm/series:text-start'>
                        {display}
                      </span>
                      <span className='text-muted-foreground min-w-14 text-end font-mono tabular-nums'>
                        {share}
                      </span>
                    </>
                  )}
                  {!separate && !detailed && compare && (
                    <>
                      <Progress
                        aria-hidden='true'
                        value={maximum ? (total / maximum) * 100 : 0}
                        className='col-span-2 col-start-2 row-start-2 min-w-0 @sm/series:col-auto @sm/series:row-auto [&_[data-slot=progress-indicator]]:bg-current'
                        style={{ color: dot }}
                      />
                      <span className='text-end font-mono tabular-nums'>
                        {display}
                      </span>
                    </>
                  )}
                </ToggleGroupItem>
              )
            })}
          </ToggleGroup>
        </div>
      )}
    </div>
  )
}
