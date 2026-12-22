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
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { moneyAxes } from '@/features/dashboard/lib/charts'
import type { ProcessedChartData } from '@/features/dashboard/types'
import { toIntlLocale } from '@/i18n/languages'
import { getCurrencyDisplay } from '@/lib/currency'
import { formatLogQuota, formatNumber } from '@/lib/format'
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
  const [selected, setSelected] = useState<string | null>(null)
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
      .map((name) => ({
        name,
        color: palette.get(name),
        total: totals.get(name) ?? 0,
      }))
  }, [data, field, spec.color])

  if (selected !== null && !series.some((item) => item.name === selected)) {
    setSelected(null)
  }

  const view = useMemo(() => {
    const base = {
      ...spec,
      theme,
      background: 'transparent',
      select: { trigger: [], triggerOff: [] },
    }
    if (selected === null) return base
    const values: SeriesPoint[] = data.values
      .filter((row) => row[field] === selected)
      .map((row) => ({ ...row, seriesOnly: true }))
    let axes = spec.axes
    if (typeof values[0]?.rawQuota === 'number') {
      const { quotaPerUnit } = getCurrencyDisplay().config
      const max = values.reduce(
        (n, row) => Math.max(n, Number(row.rawQuota)),
        0
      )
      axes = moneyAxes(max / quotaPerUnit, field === 'User' ? 1 : quotaPerUnit)
    }
    return {
      ...base,
      axes,
      data: [{ ...data, values }],
      color: { specified: { [selected]: accent } },
    }
  }, [spec, data, field, theme, accent, selected])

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

  const select = (name: string | null) => {
    chart.current?.setSelected(null)
    setPreviewName(null)
    setSelected(name)
  }
  const formatValue = (total: number) =>
    spend ? formatLogQuota(total) : formatNumber(total, locale)
  const target = series.find((item) => item.name === (selected ?? previewName))
  const summary = target ?? (series[0]?.total > 0 ? series[0] : undefined)
  const searchLabel =
    field === 'User' ? t('Filter by username') : t('Search models')
  let label = spend ? t('Highest spend') : t('Most calls')
  if (selected !== null) label = t('Selected series')
  else if (target) label = t('Series preview')

  return (
    <div className='@container/series flex h-full min-w-0 flex-col gap-2'>
      {field !== 'model' && (summary || series.length > 6) && (
        <div className='flex h-10 min-w-0 items-center gap-2 text-xs @md/series:h-7'>
          {summary && (
            <div
              role={selected !== null ? 'status' : undefined}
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
                {formatValue(summary.total)}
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
                    {series.map((item) => (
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
                          {formatValue(item.total)}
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
        <div className='flex min-w-0 items-start gap-2 border-t pt-2'>
          <Button
            type='button'
            size='sm'
            variant='outline'
            aria-label={showAll}
            title={showAll}
            aria-pressed={selected === null}
            className='aria-pressed:border-brand/40 aria-pressed:bg-brand-subtle aria-pressed:text-signal shrink-0'
            onClick={() => select(null)}
          >
            <SquaresFourIcon data-icon='inline-start' />
            {t('All')}
          </Button>
          <ToggleGroup
            aria-label={field === 'User' ? t('Users') : t('Models')}
            size='sm'
            spacing={1}
            value={selected === null ? [] : [selected]}
            onValueChange={(names) => select(names[0] ?? null)}
            className='visible-scrollbar max-h-16 min-w-0 flex-1 snap-y snap-mandatory scroll-py-0.5 flex-wrap content-start gap-x-1 gap-y-1 overflow-y-auto overscroll-contain px-1 py-0.5'
          >
            {series.map(({ name, color }) => (
              <ToggleGroupItem
                key={name}
                value={name}
                title={name}
                aria-label={name}
                onMouseEnter={() => preview(name)}
                onMouseLeave={() => preview(null)}
                onFocus={() => preview(name)}
                onBlur={() => preview(null)}
                className='text-muted-foreground aria-pressed:border-brand/40 aria-pressed:bg-brand-subtle aria-pressed:text-signal max-w-full snap-start gap-1.5 aria-pressed:font-semibold'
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
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
      )}
    </div>
  )
}
