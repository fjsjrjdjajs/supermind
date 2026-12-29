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
import i18next, { type TFunction } from 'i18next'
import { describe, expect, test } from 'vitest'

import { buildModelHistorySpec } from '../lib/model-history-chart'
import { openBucketTimestamp } from '../lib/ranking-period-chart'
import type { ModelHistorySeries, RankingPeriod } from '../types'

const series = ['rgba(1, 1, 1, 1.00)', 'rgba(2, 2, 2, 1.00)']
const colors = {
  series,
  other: 'rgba(9, 9, 9, 1.00)',
  neutral: 'rgba(5, 5, 5, 1.00)',
  text: 'rgba(0, 0, 0, 1.00)',
  grid: 'rgba(7, 7, 7, 1.00)',
  surface: 'rgba(8, 8, 8, 1.00)',
}

// As in src/i18n/config.ts: keys such as "Total:" hold a literal colon.
const t = ((key: string, options?: object) =>
  i18next.t(key, { nsSeparator: false, ...options })) as TFunction

const DAY_1 = '2026-12-08T00:00:00Z'
const DAY_2 = '2026-12-09T00:00:00Z'

const point = (ts: string, label: string, model: string, tokens: number) => ({
  ts,
  label,
  model,
  vendor: 'V',
  tokens,
})

// Deliberately out of order: the server's order is not the stacking order.
const history: ModelHistorySeries = {
  buckets: 2,
  models: [
    { name: 'alpha', vendor: 'A', total: 900 },
    { name: 'beta', vendor: 'B', total: 500 },
    { name: 'gamma', vendor: 'C', total: 200 },
    { name: 'Others', remainder: true, vendor: 'Various', total: 50 },
  ],
  points: [
    point(DAY_2, 'Dec 9', 'Others', 20),
    point(DAY_2, 'Dec 9', 'gamma', 100),
    point(DAY_2, 'Dec 9', 'alpha', 400),
    point(DAY_1, 'Dec 8', 'beta', 300),
    point(DAY_1, 'Dec 8', 'alpha', 500),
    point(DAY_2, 'Dec 9', 'beta', 200),
    point(DAY_1, 'Dec 8', 'Others', 30),
    point(DAY_1, 'Dec 8', 'gamma', 100),
  ],
}

type Datum = Record<string, unknown>
type Row = { key: string; value: string | number } & Datum
type Spec = {
  data: Array<{ values: Array<{ label: string; model: string }> }>
  color: unknown
  legends: {
    visible: boolean
  }
  interactions: unknown
  bar: {
    style: { texture: (datum: Datum) => unknown }
    state: Record<string, unknown>
  }
  tooltip: {
    dimension: {
      title: { value: (datum: Datum) => string }
      updateContent: (rows: Row[]) => Row[]
    }
  }
}

function specAt(now: string, period: RankingPeriod = 'week', from = history) {
  return buildModelHistorySpec({
    history: from,
    period,
    colors,
    t,
    now: Date.parse(now),
  }) as unknown as Spec
}

describe('Top Models chart', () => {
  test('keeps a model named Other models separate from the translated remainder', () => {
    const models = [
      { name: 'Other models', vendor: 'A', total: 3 },
      { name: 'Other models (2)', vendor: 'B', total: 2 },
      { name: 'Others', remainder: true, vendor: 'Various', total: 5 },
    ]
    const spec = specAt('2026-12-10T00:00:00Z', 'week', {
      buckets: 1,
      models,
      points: models.map((model) =>
        point(DAY_1, 'Dec 8', model.name, model.total)
      ),
    })
    expect(spec.data[0].values.map((row) => row.model)).toEqual([
      'Other models',
      'Other models (2)',
      'Other models (3)',
    ])
    expect(
      spec.tooltip.dimension
        .updateContent([
          { key: 'Other models (3)', value: 5 },
          { key: 'Other models', value: 3 },
          { key: 'Other models (2)', value: 2 },
        ])
        .map((row) => row.key)
    ).toEqual([
      'Total:',
      'Other models',
      'Other models (2)',
      'Other models (3)',
    ])
  })
  test('gives the leading model the accent, steps the rest down through the neutral and keeps the remainder faintest', () => {
    expect(specAt('2026-12-20T00:00:00Z').color).toEqual({
      type: 'ordinal',
      domain: ['alpha', 'beta', 'gamma'],
      range: [series[0], 'rgba(5, 5, 5, 0.62)', 'rgba(5, 5, 5, 0.44)'],
      specified: { 'Other models': 'rgba(5, 5, 5, 0.14)' },
    })
  })

  test('keeps twenty distinct rank swatches and separates a literal Others from the remainder', () => {
    const models = Array.from({ length: 20 }, (_, i) => ({
      name: i === 0 ? 'Others' : `model-${i}`,
      vendor: 'Various',
      total: 20 - i,
    }))
    const rows = [
      ...models,
      { name: 'Others (2)', vendor: 'Various', total: 3, remainder: true },
    ]
    const spec = specAt('2026-12-10', 'week', {
      models: rows,
      buckets: 1,
      points: rows.map((row) => point(DAY_1, 'Dec 8', row.name, row.total)),
    })
    expect(spec.data[0].values.map((row) => row.model)).toEqual([
      ...models.map((row) => row.name),
      'Other models',
    ])
    const colors = spec.color as { range: string[] }
    expect(colors.range[0]).toBe(series[0])
    expect(new Set(colors.range).size).toBe(20)
    expect(spec.bar.style.texture({ model: 'model-4' })).toBe('circle')
    expect(spec.bar.style.texture({ model: 'model-7' })).toBe('vertical-line')
    expect(spec.bar.style.texture({ model: 'Others' })).toBeUndefined()
  })

  test('leaves the colours to the chart theme until the theme is read', () => {
    const spec = buildModelHistorySpec({
      history,
      period: 'week',
      colors: { ...colors, series: [], surface: '' },
      t,
      now: Date.parse('2026-12-20T00:00:00Z'),
    }) as unknown as Spec

    expect(spec.color).toEqual({
      type: 'ordinal',
      domain: ['alpha', 'beta', 'gamma'],
    })
  })

  test('stacks every bar in overall rank, leader at the bottom, and names the remainder in the reader’s words', () => {
    const values = specAt('2026-12-20T00:00:00Z').data[0].values

    expect(values.map((row) => `${row.label} ${row.model}`)).toEqual([
      'Dec 8 alpha',
      'Dec 8 beta',
      'Dec 8 gamma',
      'Dec 8 Other models',
      'Dec 9 alpha',
      'Dec 9 beta',
      'Dec 9 gamma',
      'Dec 9 Other models',
    ])
  })

  test('lists a period in the tooltip largest first, "Other models" last, each row with its swatch', () => {
    const swatch = (fill: string) => ({ hasShape: true, shapeFill: fill })
    const rows = specAt('2026-12-20T00:00:00Z').tooltip.dimension.updateContent(
      [
        { key: 'beta', value: 300, ...swatch('b') },
        { key: 'Other models', value: 900, ...swatch('o') },
        { key: 'alpha', value: 500, ...swatch('a') },
      ]
    )

    expect(rows).toEqual([
      { key: 'Total:', value: '1.7K' },
      { key: 'alpha', value: '500', ...swatch('a') },
      { key: 'beta', value: '300', ...swatch('b') },
      { key: 'Other models', value: '900', ...swatch('o') },
    ])
  })

  test('hatches the day still under way and names it in the tooltip', () => {
    const spec = specAt('2026-12-09T15:00:00Z')
    const open = { ts: DAY_2, label: 'Dec 9' }
    const closed = { ts: DAY_1, label: 'Dec 8' }

    expect(spec.bar.style.texture(open)).toBe('bias-rl')
    expect(spec.bar.style.texture(closed)).toBeUndefined()
    expect(spec.tooltip.dimension.title.value(open)).toBe(
      'Dec 9 · still counting'
    )
    expect(spec.tooltip.dimension.title.value(closed)).toBe('Dec 8')
  })

  test('draws every bar whole once the last period has closed', () => {
    const spec = specAt('2026-12-10T00:00:00Z')

    expect(spec.bar.style.texture({ label: 'Dec 9' })).toBeUndefined()
    expect(spec.tooltip.dimension.title.value({ label: 'Dec 9' })).toBe('Dec 9')
  })

  test.each([
    ['today', '2026-12-09T00:59:59Z', DAY_2],
    ['today', '2026-12-09T01:00:00Z', undefined],
    ['month', '2026-12-09T23:59:59Z', DAY_2],
    ['year', '2026-12-15T23:59:59Z', DAY_2],
    ['year', '2026-12-16T00:00:00Z', undefined],
  ] as const)(
    'in the %s view, at %s, the open bar is %s',
    (period, now, label) => {
      expect(openBucketTimestamp(history, period, Date.parse(now))).toBe(label)
    }
  )

  test('has nothing to draw without points', () => {
    expect(
      buildModelHistorySpec({
        history: { ...history, points: [] },
        period: 'week',
        colors,
        t,
        now: Date.parse('2026-12-09T15:00:00Z'),
      })
    ).toBeNull()
  })
})
