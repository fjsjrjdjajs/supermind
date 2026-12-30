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
  CaretDownIcon,
  CheckIcon,
  MagnifyingGlassIcon,
  SquaresFourIcon,
} from '@phosphor-icons/react'
import type { IVChart } from '@visactor/vchart'
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ModelIcon } from '@/components/model-icon'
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
import { useIsMobile } from '@/hooks/use-mobile'
import { toIntlLocale } from '@/i18n/languages'
import { getCurrencyDisplay } from '@/lib/currency'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'
import { VChart } from '@/lib/vchart'

type SeriesField = 'Model' | 'User' | 'model'
type SeriesPoint = Record<string, unknown>

interface SeriesChartProps {
  spec: ProcessedChartData['spec_line']
  field: SeriesField
  modelIcons?: ReadonlyMap<string, string | undefined>
  theme: string
  accent: string
}

const filterClassName =
  'aria-pressed:border-brand/40 aria-pressed:bg-brand-subtle aria-pressed:text-signal'

export function SeriesChart({
  spec,
  field,
  modelIcons,
  theme,
  accent,
}: SeriesChartProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const mobile = useIsMobile()
  const [previewName, setPreviewName] = useState<string | null>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const chart = useRef<IVChart | null>(null)
  const seriesPanel = useRef<HTMLDivElement>(null)
  const legend = useRef<HTMLDivElement>(null)
  const legendId = useId()
  const disclosure = useRef<HTMLButtonElement>(null)
  const [rankingExpanded, setRankingExpanded] = useState(false)
  const [rankingColumns, setRankingColumns] = useState(1)
  const selectedRow = useRef<HTMLButtonElement>(null)
  const centerSearchResult = useRef(false)
  const [selected, setSelected] = useState<string | null>(null)
  const [excluded, setExcluded] = useState<string | null>(null)
  const returnTo = useRef<string | null>(null)
  const previousSelection = useRef<string | null>(null)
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
          texture:
            field === 'model'
              ? spec.bar?.style?.texture?.({ model: name })
              : undefined,
          total,
          display: spend
            ? formatChartSpend(total, locale)
            : formatNumber(total, locale),
        }
      })
  }, [data, field, spec, spend, locale])

  const hasMultipleModels = field === 'Model' && series.length > 1
  const rankingGrid = field === 'model' && series.length > 2
  const remainder = rankingGrid
    ? data.values.find((point) => point.remainder)?.model
    : undefined
  const leader = series[0]
  const canExclude =
    hasMultipleModels && leader.total > series[1].total && series[1].total > 0
  const excluding = canExclude && excluded === leader.name
  if (excluded !== null && !excluding) setExcluded(null)
  const visibleSeries = excluding ? series.slice(1) : series
  const selectedIndex =
    selected === null
      ? -1
      : visibleSeries.findIndex((item) => item.name === selected)
  if (selected !== null && selectedIndex === -1) setSelected(null)
  // Only fold the legend. The complete series still drives the plot and totals.
  const legendSeries = rankingGrid
    ? visibleSeries.filter((item) => item.name !== remainder)
    : visibleSeries
  const previewSize = rankingColumns * 2
  const canExpand = rankingGrid && legendSeries.length > previewSize
  let legendItems = legendSeries
  if (canExpand && !rankingExpanded) {
    legendItems = legendSeries.slice(0, previewSize)
    const active = visibleSeries[selectedIndex]
    if (active && active.name !== remainder && !legendItems.includes(active)) {
      legendItems[previewSize - 1] = active
    }
  }

  useLayoutEffect(() => {
    const grid = legend.current
    if (!rankingGrid || !grid) return
    const measure = () => {
      const columns = Number(
        getComputedStyle(grid).getPropertyValue('--ranking-columns')
      )
      if (columns > 0) setRankingColumns(columns)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(grid)
    return () => observer.disconnect()
  }, [rankingGrid, visibleSeries.length])

  const maximum = visibleSeries[0]?.total ?? 0
  const periodTotal = hasMultipleModels
    ? series.reduce((sum, row) => sum + row.total, 0)
    : 0

  const focusModel =
    excluding && maximum > (visibleSeries[1]?.total ?? 0)
      ? visibleSeries[0].name
      : null

  useLayoutEffect(() => {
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
    } else if (!row && returnTo.current) {
      // A pinned selection can leave the two-row preview when deselected.
      disclosure.current?.focus({ preventScroll: true })
    } else if (selectedIndex < 0 && !returnTo.current) {
      list.scrollTop = 0
    }
    centerSearchResult.current = false
    returnTo.current = null
    if (!row || selected === null || typeof ResizeObserver === 'undefined') {
      return
    }
    const observer = new ResizeObserver(() => showSelection(false))
    observer.observe(row)
    observer.observe(list)
    return () => observer.disconnect()
  }, [selected, selectedIndex, excluded, visibleSeries.length])

  const firstVisible = visibleSeries[0]?.name
  const view = useMemo(() => {
    const base = {
      ...spec,
      theme,
      background: 'transparent',
      select: { trigger: [], triggerOff: [] },
    }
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
        totals.size,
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
    return {
      ...base,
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
  } else if (hasMultipleModels && leader.total === series[1].total) {
    label = t('Tied for first')
  }

  const showFullName = field === 'Model' && selected !== null

  const disclosureLabel = rankingExpanded
    ? t('Show fewer models')
    : t('Show all models')
  const filters = (
    <div
      className={cn(
        'flex shrink-0 items-center gap-1',
        rankingGrid && '@3xl/series:flex-col @3xl/series:items-stretch'
      )}
    >
      <Button
        type='button'
        size='sm'
        variant='outline'
        aria-label={showAll}
        title={showAll}
        aria-pressed={selected === null && !excluding}
        className={filterClassName}
        onClick={() => select(null)}
      >
        <SquaresFourIcon data-icon='inline-start' />
        {t('All')}
        {hasMultipleModels && (
          <span className='font-mono tabular-nums'>
            {formatNumber(series.length, locale)}
          </span>
        )}
      </Button>
      {typeof remainder === 'string' && (
        <Button
          type='button'
          size='sm'
          variant='outline'
          aria-pressed={selected === remainder}
          className={filterClassName}
          onMouseEnter={() => preview(remainder)}
          onMouseLeave={() => preview(null)}
          onFocus={() => preview(remainder)}
          onBlur={() => preview(null)}
          onClick={() => select(selected === remainder ? null : remainder)}
        >
          {remainder}
        </Button>
      )}
      {canExclude && (
        <Button
          type='button'
          size='sm'
          variant='outline'
          aria-pressed={excluding}
          className={filterClassName}
          onClick={() => select(excluding ? null : leader.name, 'except')}
        >
          {t('Without leader')}
        </Button>
      )}
    </div>
  )

  return (
    <div
      ref={seriesPanel}
      className='@container/series flex h-full min-w-0 scroll-mt-8 flex-col gap-2'
    >
      {field !== 'model' && (summary || series.length > 6) && (
        <div className='flex min-h-10 min-w-0 items-center gap-2 text-xs @md/series:min-h-7'>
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
      {/* Rankings let the legend wrap below a fixed plot. Reserve the same
          total height when the selected name takes a line above it. */}
      <div
        className={cn(
          'min-h-0 flex-1',
          field === 'model' && (selected === null ? 'basis-56' : 'basis-50')
        )}
      >
        <VChart
          // VChart caches the last hovered column by date even after its
          // dataset changes. A filtered ranking needs a fresh tooltip cache.
          key={`${theme}-${chartKind}-${field === 'model' ? (selected ?? '') : ''}`}
          spec={view}
          onPointerTap={
            field === 'model'
              ? ({ datum }: { datum?: { model?: string } }) => {
                  const name = datum?.model
                  if (!name) return
                  // A stationary pointer would keep the previous stack's total
                  // visible even after the chart switches to one model.
                  chart.current?.hideTooltip()
                  if (selected === name) clearSelection()
                  else {
                    centerSearchResult.current = true
                    select(name)
                  }
                }
              : undefined
          }
          onReady={(instance: IVChart) => {
            chart.current = instance
          }}
        />
      </div>
      {series.length > 0 &&
        (!mobile || series.length > 1 || field === 'model' || !summary) && (
          <div
            className={cn(
              'flex min-w-0 items-start gap-2 border-t pt-2',
              hasMultipleModels && 'flex-col gap-1',
              rankingGrid && 'flex-col @3xl/series:flex-row'
            )}
          >
            <div
              className={cn(
                'flex flex-wrap items-center gap-1',
                hasMultipleModels && 'w-full'
              )}
            >
              {filters}
              {hasMultipleModels && (
                <span className='text-muted-foreground ms-auto pe-2 text-xs whitespace-nowrap @max-2xs/series:sr-only'>
                  {t('Period total')}
                </span>
              )}
            </div>
            <ToggleGroup
              key={`${excluding}-${visibleSeries.length}`}
              ref={legend}
              id={legendId}
              aria-label={field === 'User' ? t('Users') : t('Models')}
              size='sm'
              orientation={
                hasMultipleModels || (rankingGrid && rankingColumns === 1)
                  ? 'vertical'
                  : 'horizontal'
              }
              spacing={1}
              value={selected === null ? [] : [selected]}
              onValueChange={(names) => {
                if (!names.length) clearSelection()
                else select(names[0] ?? null)
                // The last rows of the phone ranking can be a screen below the plot.
                const panel = seriesPanel.current
                if (
                  mobile &&
                  rankingGrid &&
                  panel &&
                  panel.getBoundingClientRect().top < 0
                ) {
                  panel.scrollIntoView({ block: 'start', inline: 'nearest' })
                }
              }}
              className={cn(
                'visible-scrollbar min-w-0 snap-y snap-mandatory scroll-py-0.5 overflow-y-auto overscroll-contain p-0.5 [overflow-anchor:none]',
                hasMultipleModels
                  ? 'grid max-h-51 w-full grid-cols-[auto_minmax(0,1fr)_auto] gap-x-2 gap-y-0 @sm/series:max-h-41 @sm/series:grid-cols-[auto_minmax(0,1fr)_minmax(5rem,0.85fr)_auto]'
                  : 'max-h-16 flex-1 flex-wrap content-start gap-1 px-1',
                field === 'model' && 'max-h-none',
                rankingGrid &&
                  'grid w-full flex-none grid-cols-[repeat(var(--ranking-columns),minmax(0,1fr))] items-stretch px-0 [--ranking-columns:1] @min-[20rem]/series:[--ranking-columns:2] @xl/series:[--ranking-columns:3] @3xl/series:flex-1 @3xl/series:[--ranking-columns:4] @6xl/series:[--ranking-columns:5]'
              )}
            >
              {legendItems.map(({ name, color, total, display, texture }) => {
                // Keep variant IDs readable when several models share a long prefix.
                const suffix =
                  field === 'Model' && name.length > 16
                    ? [...name].slice(-8).join('')
                    : ''
                let dot = name === focusModel ? accent : color
                if (selected !== null) {
                  dot = name === selected ? accent : 'var(--subtle-foreground)'
                }
                return (
                  <ToggleGroupItem
                    key={name}
                    ref={selected === name ? selectedRow : undefined}
                    value={name}
                    title={name}
                    aria-label={name}
                    aria-description={hasMultipleModels ? display : undefined}
                    onMouseEnter={() => preview(name)}
                    onMouseLeave={() => preview(null)}
                    onFocus={() => preview(name)}
                    onBlur={() => preview(null)}
                    className={cn(
                      'aria-pressed:border-brand/40 aria-pressed:bg-brand-subtle aria-pressed:text-signal max-w-full snap-start aria-pressed:font-semibold',
                      hasMultipleModels
                        ? 'col-span-full grid h-10 min-w-0 grid-cols-subgrid content-center gap-x-2 gap-y-1 text-start @sm/series:h-8'
                        : 'text-muted-foreground gap-1.5',
                      rankingGrid &&
                        'h-auto min-h-7 min-w-0 justify-start px-1.5 py-1 text-start whitespace-normal'
                    )}
                  >
                    <span
                      aria-hidden='true'
                      className='flex shrink-0 items-center gap-1.5'
                    >
                      {field === 'model' && (
                        <span
                          className={cn(
                            'bg-subtle-foreground h-3.5 w-1.5 rounded-xs',
                            texture === 'circle' &&
                              'bg-[radial-gradient(var(--card)_1px,transparent_1px)] bg-size-[6px_4px]',
                            texture === 'vertical-line' &&
                              'bg-[linear-gradient(90deg,transparent_0_2px,var(--card)_2px_4px,transparent_4px)]'
                          )}
                          style={{ backgroundColor: dot }}
                        />
                      )}
                      {selected === name && <CheckIcon weight='bold' />}
                      {selected !== name && field !== 'User' && (
                        <ModelIcon
                          name={name}
                          vendorIcon={modelIcons?.get(name)}
                          size={14}
                        />
                      )}
                      {field === 'User' && selected !== name && (
                        <span
                          className='bg-subtle-foreground size-2 rounded-sm'
                          style={{ backgroundColor: dot }}
                        />
                      )}
                    </span>
                    <span
                      className={cn(
                        'min-w-0',
                        rankingGrid ? 'line-clamp-2 wrap-anywhere' : 'truncate',
                        suffix && 'flex'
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
                    {hasMultipleModels && (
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
      {canExpand && (
        <Button
          ref={disclosure}
          type='button'
          variant='outline'
          size='sm'
          aria-expanded={rankingExpanded}
          aria-controls={legendId}
          aria-label={disclosureLabel}
          title={disclosureLabel}
          className='text-muted-foreground min-w-16 self-center rounded-full'
          onClick={() => {
            setRankingExpanded(!rankingExpanded)
            // Folding a long phone list can leave the entire chart above the viewport.
            const panel = seriesPanel.current
            if (
              rankingExpanded &&
              panel &&
              panel.getBoundingClientRect().top < 0
            ) {
              requestAnimationFrame(() =>
                panel.scrollIntoView({ block: 'end', inline: 'nearest' })
              )
            }
          }}
        >
          {!rankingExpanded && (
            <span className='font-mono tabular-nums'>
              +{formatNumber(legendSeries.length - previewSize, locale)}
            </span>
          )}
          <CaretDownIcon className='transition-transform group-aria-expanded/button:rotate-180 motion-reduce:transition-none' />
        </Button>
      )}
    </div>
  )
}
