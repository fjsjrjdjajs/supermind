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
import { CheckIcon, SquaresFourIcon } from '@phosphor-icons/react'
import type { IVChart } from '@visactor/vchart'
import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { moneyAxes } from '@/features/dashboard/lib/charts'
import type { ProcessedChartData } from '@/features/dashboard/types'
import { getCurrencyDisplay } from '@/lib/currency'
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
  const { t } = useTranslation()
  const chart = useRef<IVChart | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const data: { id: string; values: SeriesPoint[] } = spec.data[0]
  const series = useMemo(() => {
    const names = new Set(data.values.map((row) => String(row[field])))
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
      field === 'model' ? new Set([...palette.keys(), ...names]) : names
    return [...ordered]
      .filter((name) => names.has(name))
      .map((name) => ({ name, color: palette.get(name) }))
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
    if (selected !== null || !chart.current) return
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

  return (
    <div className='flex h-full min-w-0 flex-col gap-2'>
      {selected !== null && (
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
          key={theme}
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
            onClick={() => setSelected(null)}
          >
            <SquaresFourIcon data-icon='inline-start' />
            {t('All')}
          </Button>
          <ToggleGroup
            aria-label={field === 'User' ? t('Users') : t('Models')}
            size='sm'
            spacing={1}
            value={selected === null ? [] : [selected]}
            onValueChange={(names) => {
              chart.current?.setSelected(null)
              setSelected(names[0] ?? null)
            }}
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
