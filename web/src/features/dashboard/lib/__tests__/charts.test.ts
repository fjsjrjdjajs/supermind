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
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import type { QuotaDataItem } from '@/features/dashboard/types'
import { toIntlLocale } from '@/i18n/languages'
import type { TimeGranularity } from '@/lib/time'

import {
  formatChartSpend,
  formatModelShare,
  moneyTickDecimals,
  processChartData,
  processUserChartData,
  renderQuotaCompat,
} from '../charts'
import { rankModelSpend } from '../overview'

test('distinguishes unnamed users from real account names in both spend charts', () => {
  const data = [
    { username: 'unknown', quota: 5 },
    { username: 'Unknown user', quota: 4 },
    { username: '', quota: 3 },
    { user_id: 7, quota: 2 },
    { user_id: 8, quota: 1 },
  ].map((row) => ({ ...row, created_at: 1700000000 }))
  const result = processUserChartData(data)
  const rank = result.spec_user_rank.data[0].values
  expect(rank.map((p: { rawQuota: number }) => p.rawQuota)).toEqual([
    5, 4, 3, 2, 1,
  ])
  expect(result.spec_user_trend.data[0].values).toMatchObject(rank)
  expect(new Set(rank.map((p: { User: string }) => p.User)).size).toBe(5)
})

test('keeps spend precise across the unit threshold and distinguishes a small remainder from 100%', () => {
  expect(formatChartSpend(500001, 'en-US')).toBe('$1.000002')
  expect(formatChartSpend(500001, 'ru-RU')).toMatch(/1,000002\s\$/)
  expect(formatChartSpend(500001, toIntlLocale('not_an_intl_tag'))).toBe(
    formatChartSpend(500001)
  )
  expect(formatModelShare(999999, 1000000, 'en-US')).toBe('>99.99%')
  expect(formatModelShare(1, 1000000, 'ru-RU')).toMatch(/<0,01\s%/)
  expect(formatModelShare(2000, 2000, 'en-US')).toBe('100%')
  expect(formatModelShare(0, 0, 'en-US')).toBe('0%')
})

const cases: Array<{
  granularity: TimeGranularity
  start: string
  interval: number
  labels: string[]
}> = [
  {
    granularity: 'hour',
    start: '2025-12-31T20:00:00',
    interval: 3600,
    labels: [
      '12-31 20:00',
      '12-31 21:00',
      '12-31 22:00',
      '12-31 23:00',
      '01-01 00:00',
      '01-01 01:00',
      '01-01 02:00',
      '01-01 03:00',
    ],
  },
  {
    granularity: 'day',
    start: '2025-12-27T12:00:00',
    interval: 86400,
    labels: [
      '12-27',
      '12-28',
      '12-29',
      '12-30',
      '12-31',
      '01-01',
      '01-02',
      '01-03',
    ],
  },
  {
    granularity: 'week',
    start: '2025-11-29T12:00:00',
    interval: 604800,
    labels: [
      '11-29 - 12-05',
      '12-06 - 12-12',
      '12-13 - 12-19',
      '12-20 - 12-26',
      '12-27 - 01-02',
      '01-03 - 01-09',
      '01-10 - 01-16',
      '01-17 - 01-23',
    ],
  },
]

function unorderedUsage(start: string, interval: number): QuotaDataItem[] {
  const first = new Date(start).getTime() / 1000
  const rows = Array.from({ length: 8 }, (_, i) => ({
    created_at: first + i * interval,
    model_name: 'model-a',
    username: 'alice',
    quota: (i + 1) * 500000,
    count: i + 1,
  }))
  // Same hour, or a second hourly record within the same day/week label.
  const duplicate = {
    ...rows[0],
    created_at: first + (interval === 3600 ? 0 : 3600),
    quota: 5000000,
    count: 10,
  }
  return [
    rows[7],
    rows[2],
    duplicate,
    rows[5],
    rows[0],
    rows[6],
    rows[1],
    rows[4],
    rows[3],
  ]
}

describe.each(cases)('dashboard $granularity chart chronology', (scenario) => {
  test('retains the earliest measured bucket even when the displayed series is sparse', () => {
    const rows = unorderedUsage(scenario.start, scenario.interval)
    const result = processChartData([rows[0], rows[4]], scenario.granularity)
    expect(result.spec_model_line.data[0].values).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ Time: scenario.labels[0], Count: 1 }),
        expect.objectContaining({ Time: scenario.labels[7], Count: 8 }),
      ])
    )
  })
  test('orders model buckets across New Year while aggregating repeated labels', () => {
    const data = unorderedUsage(scenario.start, scenario.interval)
    const original = structuredClone(data)
    const result = processChartData(data, scenario.granularity)

    for (const key of ['spec_line', 'spec_area', 'spec_model_line'] as const) {
      const values: Array<{ Time: string; rawQuota: number; Count: number }> =
        result[key].data[0].values
      expect(values.map((row) => row.Time)).toEqual(scenario.labels)
      expect(
        values.map((row) =>
          key === 'spec_model_line' ? row.Count : row.rawQuota / 500000
        )
      ).toEqual([11, 2, 3, 4, 5, 6, 7, 8])
    }
    expect(data).toEqual(original)
  })

  test('orders user buckets across New Year while aggregating repeated labels', () => {
    const data = unorderedUsage(scenario.start, scenario.interval)
    const original = structuredClone(data)
    const result = processUserChartData(data, scenario.granularity)
    const values: Array<{ Time: string; rawQuota: number }> =
      result.spec_user_trend.data[0].values

    expect(values.map((row) => row.Time)).toEqual(scenario.labels)
    expect(values.map((row) => row.rawQuota / 500000)).toEqual([
      11, 2, 3, 4, 5, 6, 7, 8,
    ])
    expect(data).toEqual(original)
  })

  test('keeps the existing seven padded model buckets in chronological order', () => {
    const data = [unorderedUsage(scenario.start, scenario.interval)[0]]
    const result = processChartData(data, scenario.granularity)

    for (const key of ['spec_line', 'spec_area', 'spec_model_line'] as const) {
      const values: Array<{ Time: string; rawQuota: number; Count: number }> =
        result[key].data[0].values
      expect(values.map((row) => row.Time)).toEqual(scenario.labels.slice(1))
      expect(
        values.map((row) =>
          key === 'spec_model_line' ? row.Count : row.rawQuota / 500000
        )
      ).toEqual([0, 0, 0, 0, 0, 0, 8])
    }
  })
})

describe('dashboard chart colours', () => {
  const series = ['rgba(1, 1, 1, 1.00)', 'rgba(2, 2, 2, 1.00)']
  const colors = {
    series,
    other: 'rgba(9, 9, 9, 1.00)',
    neutral: 'rgba(5, 5, 5, 1.00)',
    text: 'rgba(0, 0, 0, 1.00)',
    grid: 'rgba(7, 7, 7, 1.00)',
    surface: 'rgba(8, 8, 8, 1.00)',
  }
  const usage = (
    model: string,
    user: string,
    quota: number
  ): QuotaDataItem => ({
    created_at: new Date('2025-06-01T12:00:00').getTime() / 1000,
    model_name: model,
    username: user,
    quota,
    count: 1,
  })
  const data = [
    usage('small', 'alice', 1000),
    usage('large', 'bob', 9000),
    usage('medium', 'carol', 5000),
  ]

  test('accents the ten-call model across call views and the seven-call model across spend views', () => {
    const rows = [
      { ...data[0], count: 6 },
      { ...data[1], count: 7 },
      { ...data[2], count: 0 },
      { ...data[0], count: 4, created_at: data[0].created_at + 86400 },
    ]
    const result = processChartData(rows, 'day', undefined, undefined, colors)
    const range = [series[0], 'rgba(5, 5, 5, 0.62)', 'rgba(5, 5, 5, 0.44)']

    expect(result.spec_area.color).toEqual({
      type: 'ordinal',
      domain: ['large', 'medium', 'small'],
      range,
    })
    expect(result.spec_line.color).toEqual(result.spec_area.color)
    expect(result.spec_model_line.color).toEqual({
      type: 'ordinal',
      domain: ['small', 'large', 'medium'],
      range,
    })
    expect(result.spec_pie.color).toEqual(result.spec_model_line.color)
    const ranking = [
      { Model: 'small', Count: 10, color: range[0] },
      { Model: 'large', Count: 7, color: range[1] },
      { Model: 'medium', Count: 0, color: range[2] },
    ]
    expect(result.modelCalls.ranking).toEqual(ranking)
    expect(result.modelCalls.shares).toEqual(ranking.slice(0, 2))
  })

  test('resolves a shared lead by model name in either input order', () => {
    const rows = [
      { ...usage('zulu', 'alice', 2000), count: 10 },
      { ...usage('alpha', 'alice', 2000), count: 10 },
      { ...usage('bravo', 'alice', 500), count: 1 },
    ]
    for (const input of [rows, [...rows].reverse()]) {
      const result = processChartData(
        input,
        'day',
        undefined,
        undefined,
        colors
      )
      const domain = ['alpha', 'zulu', 'bravo']
      expect(result.spec_area.color.domain).toEqual(domain)
      expect(result.spec_model_line.color.domain).toEqual(domain)
      expect(result.modelCalls.ranking.map((row) => row.Model)).toEqual(domain)
      expect(result.modelCalls.shares[0].color).toBe(series[0])
      expect(result.modelCalls.shares[1].color).not.toBe(series[0])
    }
  })

  test('keeps zero activity neutral and zero-call models out of the pie', () => {
    const rows = data.map((row) => ({ ...row, count: 0, quota: 0 }))
    const result = processChartData(rows, 'day', undefined, undefined, colors)
    expect(result.modelCalls.ranking).toHaveLength(rows.length)
    expect(result.modelCalls.shares).toEqual([])
    expect(result.spec_pie.data[0].values).toEqual([])
    expect(result.modelCalls.ranking.map((row) => row.color)).toEqual(
      rows.map(() => colors.neutral)
    )
    expect(result.spec_model_line.color.range).not.toContain(series[0])
    expect(result.spec_area.color.range).not.toContain(series[0])
  })

  test('keeps the call share readable without dropping models or merging a real Other', () => {
    const calls = Array.from({ length: 45 }, (_, i) => ({
      ...usage(i === 0 ? 'Other' : `model-${i}`, 'alice', i + 1),
      count: 45 - i,
    }))
    const { spec_pie, modelCalls } = processChartData(
      [...calls, { ...calls[0], count: 3 }],
      'day',
      undefined,
      undefined,
      colors
    )
    expect(spec_pie.label.visible).toBe(false)
    expect(spec_pie.legends.visible).toBe(false)
    expect(modelCalls.shares).toHaveLength(45)
    expect(modelCalls.total).toBe(1038)
    expect(modelCalls.shares[0]).toMatchObject({ Model: 'Other', Count: 48 })
    expect(new Set(modelCalls.shares.map((item) => item.Model)).size).toBe(45)
    expect(spec_pie.data[0].values).toEqual(modelCalls.shares)
    expect(modelCalls.shares.reduce((sum, item) => sum + item.Count, 0)).toBe(
      1038
    )
    const small = processChartData(calls.slice(0, 6), 'hour').modelCalls
    expect(small.shares.map((item) => item.Model)).toEqual(
      calls.slice(0, 6).map((item) => item.model_name)
    )
  })

  test('shows each of 42 models in share, ranking, calls and spend with no synthetic leader', () => {
    const calls = Array.from({ length: 42 }, (_, i) => ({
      ...usage(`model-${i}`, 'alice', i + 1),
      count: [8, 6, 4, 3, 3, 3, 3, 3][i] ?? 2,
    }))
    const charts = processChartData(calls, 'day')
    expect(charts.modelCalls.total).toBe(101)
    for (const spec of [
      charts.spec_pie,
      charts.spec_model_line,
      charts.spec_area,
      charts.spec_line,
    ]) {
      const points: Array<{
        Model: string
        Time?: string
        Count?: number
        rawQuota?: number
      }> = spec.data[0].values
      const models = points.filter(
        (p) => p.Time === undefined || p.Time === '06-01'
      )
      expect(models.map((p) => p.Model).sort()).toEqual(
        calls.map((p) => p.model_name).sort()
      )
      if (models[0].Count !== undefined) {
        expect(Math.max(...models.map((p) => p.Count ?? 0))).toBe(8)
        expect(models.reduce((sum, p) => sum + (p.Count ?? 0), 0)).toBe(101)
      } else {
        expect(models.reduce((sum, p) => sum + (p.rawQuota ?? 0), 0)).toBe(903)
      }
    }
  })

  test('follows the hovered stack segment down to the smallest amount and counts it once', () => {
    const rows = Array.from({ length: 20 }, (_, i) =>
      usage(`model-${i}`, 'alice', (20 - i) * 500)
    )
    const { spec_line } = processChartData(
      rows,
      'day',
      undefined,
      undefined,
      colors
    )
    const breakdown = (model: string) =>
      spec_line.tooltip.mark.updateContent([
        { key: model, datum: { Model: model, Time: '06-01' } },
      ]) as Array<{
        key: string
        value: string
        keyStyle?: { fontWeight: number }
      }>
    for (const [model, amount] of [
      ['model-0', '$0.0200'],
      ['model-19', '$0.0010'],
    ]) {
      const tip = breakdown(model)
      expect(tip[0]).toMatchObject({ key: 'Total:', value: '$0.2100' })
      expect(tip[1]).toMatchObject({
        key: model,
        value: amount,
        keyStyle: { fontWeight: 700 },
      })
      expect(
        tip.filter((item) => item.keyStyle?.fontWeight === 700)
      ).toHaveLength(1)
      expect(tip.filter((item) => item.key === model)).toHaveLength(1)
      expect(
        tip.slice(1).reduce((sum, item) => sum + Number(item.value.slice(1)), 0)
      ).toBeCloseTo(0.21)
      expect(
        tip
          .slice(1)
          .map((item) => item.key)
          .sort()
      ).toEqual(rows.map((item) => item.model_name).sort())
    }
    const tip = spec_line.tooltip.dimension.updateContent([
      {
        key: 'model-0',
        value: 10000,
        datum: { TimeSum: 105000, rawQuota: 10000 },
      },
      {
        key: 'model-1',
        value: 9500,
        datum: { TimeSum: 105000, rawQuota: 9500 },
      },
    ])
    expect(tip[0].value).toBe('$0.2100')
    expect(tip[1].keyStyle).toEqual({
      fontWeight: 'inherit',
      fill: 'inherit',
      multiLine: true,
    })
    expect(tip[1].valueStyle).toEqual({
      fontWeight: 'inherit',
      fill: 'inherit',
    })
  })

  test('a single legend selection limits the spend total and breakdown on the bar, in gaps, and on an area', () => {
    const { spec_line, spec_area } = processChartData(data, 'day')
    const selected = {
      key: 'small',
      value: 1000,
      datum: {
        Model: 'small',
        Time: '06-01',
        TimeSum: 15000,
        rawQuota: 1000,
        seriesOnly: true,
      },
    }
    for (const tooltip of [
      spec_line.tooltip.mark,
      spec_line.tooltip.dimension,
      spec_area.tooltip.dimension,
    ]) {
      expect(tooltip.updateContent([selected])).toMatchObject([
        { key: 'Total:', value: '$0.0020' },
        { key: 'small', value: '$0.0020' },
      ])
    }
    const zero = {
      ...selected,
      value: 0,
      datum: { ...selected.datum, rawQuota: 0 },
    }
    expect(spec_area.tooltip.dimension.updateContent([zero])[0].value).toBe(
      '$0.0000'
    )
    const all = spec_line.tooltip.mark.updateContent([
      { ...selected, datum: { ...selected.datum, seriesOnly: false } },
    ])
    expect(all).toHaveLength(4)
    expect(all[0].value).toBe('$0.0300')
  })

  test('excludes the leader and keeps the new accent in the hovered bar breakdown', () => {
    const { spec_line } = processChartData(
      data,
      'day',
      undefined,
      undefined,
      colors
    )
    const visible = spec_line.tooltip.mark.updateContent([
      {
        key: 'small',
        value: 1000,
        datum: {
          Model: 'small',
          Time: '06-01',
          TimeSum: 6000,
          rawQuota: 1000,
          excludedModel: 'large',
          focusModel: 'medium',
        },
      },
    ])
    expect(visible).toMatchObject([
      { key: 'Total:', value: '$0.0120' },
      { key: 'small', value: '$0.0020' },
      { key: 'medium', value: '$0.0100', shapeFill: colors.series[0] },
    ])
  })

  test('localizes spend ticks and distinguishes single quota units in the same tooltip', () => {
    const rows = [usage('a', 'alice', 1), usage('b', 'bob', 2)]
    const { spec_line, spec_area, totalQuotaDisplay } = processChartData(
      rows,
      'day',
      undefined,
      undefined,
      undefined,
      undefined,
      'ru-RU'
    )
    expect(totalQuotaDisplay).toMatch(/0,000006\s\$/)
    for (const spec of [spec_line, spec_area]) {
      const tick = spec.axes[1].label.formatMethod
      expect(tick(0.000002)).toMatch(/0,000002\s\$/)
      expect(tick(0)).toMatch(/0,000000\s\$/)
      const list = spec.tooltip.dimension.updateContent([
        { key: 'a', value: 1 },
        { key: 'b', value: 2 },
      ])
      expect(list[0].value).toMatch(/0,000006\s\$/)
      expect(list[1].value).toMatch(/0,000004\s\$/)
      expect(list[2].value).toMatch(/0,000002\s\$/)
    }
  })

  test('separates unnamed usage from real model names in the overview and both charts', () => {
    const rows = ['Unknown', 'Unknown model', 'Unknown model (2)', ''].map(
      (name, i) => ({
        ...usage(name, 'alice', i + 1),
        count: i + 1,
      })
    )
    const charts = processChartData(rows, 'day')
    const expected = [
      'Unknown model (3)',
      'Unknown model (2)',
      'Unknown model',
      'Unknown',
    ]
    expect(charts.modelCalls.ranking.map((r) => r.Model)).toEqual(expected)
    expect(charts.modelCalls.ranking.map((r) => r.Count)).toEqual([4, 3, 2, 1])
    expect(rankModelSpend(rows).leaders.map((r) => r.model)).toEqual(expected)
    expect(charts.spec_line.color.domain).toEqual(expected)
    expect(charts.modelCalls.total).toBe(10)
  })

  test('resolves ties consistently without reserving a translated name or adding phantom calls', () => {
    const calls = [
      'zulu',
      'alpha',
      'charlie',
      'delta',
      'bravo',
      'foxtrot',
      'Другое',
    ].map((name) => usage(name, 'alice', 100))
    const summaries = (rows: QuotaDataItem[]) =>
      processChartData(rows, 'day', (s) => (s === 'Other' ? 'Другое' : s))
        .modelCalls
    const breakdown = summaries(calls)
    expect(summaries([...calls].reverse())).toEqual(breakdown)
    expect(breakdown.shares).toHaveLength(7)
    expect(
      breakdown.shares.find((entry) => entry.Model === 'Другое')
    ).toMatchObject({
      Model: 'Другое',
      Count: 1,
    })
    const six = summaries([...calls.slice(1), { ...calls[0], count: 0 }])
    expect(six.shares).toHaveLength(6)
    expect(six.shares.some((row) => row.Model === 'zulu')).toBe(false)
    expect(summaries([])).toEqual({ total: 0, shares: [], ranking: [] })
  })

  test('keeps every area series and the original period breakdown outside the bar', () => {
    const models = Array.from({ length: 21 }, (_, i) =>
      usage(`series-${i}`, 'alice', (i + 1) * 500)
    )
    const { spec_area, spec_line } = processChartData(models, 'day')
    for (const spec of [spec_area, spec_line]) {
      const points: Array<{
        Model: string
        Time: string
        rawQuota: number
        TimeSum: number
      }> = spec.data[0].values
      const rows = points
        .filter((datum) => datum.Time === '06-01')
        .map((datum) => ({
          key: datum.Model,
          value: datum.rawQuota,
          datum,
        }))
      const before = structuredClone(rows)
      const tip: Array<{ key: string; value: string }> =
        spec.tooltip.dimension.updateContent(rows)
      expect(tip).toHaveLength(22)
      expect(tip.at(0)?.value).toBe('$0.2310')
      expect(tip.at(-1)).toMatchObject({ key: 'series-0', value: '$0.0010' })
      expect(tip).toContainEqual(
        expect.objectContaining({ key: 'series-6', value: '$0.0070' })
      )
      expect(rows).toEqual(before)
    }
  })

  test('uses the height of each band for its own spend and highlights the band under the pointer', () => {
    const { spec_area: area } = processChartData(data, 'day')
    expect(area).toMatchObject({
      type: 'area',
      stack: true,
      yField: 'Usage',
      seriesField: 'Model',
      animation: false,
      area: { style: { curveType: 'linear' } },
      line: { style: { curveType: 'linear' } },
    })
    const points = area.data[0].values.filter(
      (row: { rawQuota: number }) => row.rawQuota > 0
    )
    expect(points.map((p: { rawQuota: number }) => p.rawQuota)).toEqual([
      9000, 5000, 1000,
    ])
    const content = area.tooltip.dimension.updateContent(
      points.map((datum: { Model: string; rawQuota: number }) => ({
        key: datum.Model,
        value: datum.rawQuota,
        datum,
      }))
    )
    const showTooltip = vi.fn()
    for (const point of points) {
      area.tooltip.updateElement(
        undefined,
        { content, data: [] },
        {
          mark: { name: 'area' },
          datum: [point],
          tooltipSpec: area.tooltip,
          tooltip: { tooltipHandler: { showTooltip } },
          changePositionOnly: true,
        }
      )
      const rows = showTooltip.mock.lastCall?.[2].activeTooltipSpec.content
      expect(rows[0].value).toBe('$0.0300')
      expect(rows[1]).toMatchObject({
        key: point.Model,
        value: `$${(point.rawQuota / 500000).toFixed(4)}`,
        keyStyle: { fontWeight: 700 },
      })
      expect(rows).toHaveLength(4)
    }
  })

  test('keeps individual call and user lines independent of the spend bands', () => {
    const { spec_model_line: calls } = processChartData(data, 'hour')
    const users = processUserChartData(data, 'hour').spec_user_trend
    for (const spec of [calls, users]) {
      expect(spec.series).toHaveLength(1)
      expect(spec.series[0]).toMatchObject({
        type: 'line',
        stack: false,
        line: { style: { curveType: 'linear' } },
      })
    }
    expect(users.series[0].point.visible).toBe(true)
  })

  test('shows a real column and individual points for a window with just one bucket', () => {
    const start = Number(data[0].created_at)
    const result = processChartData(
      data,
      'hour',
      undefined,
      undefined,
      colors,
      {
        start,
        end: start + 1,
      }
    )
    expect(result.spec_area).toMatchObject({ type: 'bar', stack: true })
    expect(result.spec_model_line.series[0].point.visible).toBe(true)
  })

  test.each(['Model', 'User'] as const)(
    'highlights every %s sharing a point in a single interval',
    (field) => {
      const start = Number(data[0].created_at)
      const window = { start, end: start + 1 }
      const chart =
        field === 'Model'
          ? processChartData(data, 'hour', undefined, undefined, colors, window)
              .spec_model_line
          : processUserChartData(data, 'hour', undefined, 10, colors, window)
              .spec_user_trend
      const tooltip = chart.tooltip
      const measure = field === 'Model' ? 'Count' : 'rawQuota'
      const rows = ['one', 'two', 'three'].map((key, i) => ({
        key,
        value: i === 0 ? '3' : '7',
        datum: { [field]: key, [measure]: i === 0 ? 3 : 7 },
      }))
      const showTooltip = vi.fn()
      const point = (index: number, viewY?: number) => {
        tooltip.updateElement(
          undefined,
          { content: [{ key: 'Total:', value: '17' }, ...rows], data: [] },
          {
            tooltipSpec: tooltip,
            tooltip: { tooltipHandler: { showTooltip } },
            mark: { name: 'point' },
            datum: rows[index].datum,
            event: viewY === undefined ? undefined : { viewY },
            chart: {
              getAllSeries: () => [
                {
                  type: 'line',
                  getRegion: () => ({ getLayoutStartPoint: () => ({ y: 10 }) }),
                  dataToPositionY: (datum: Record<string, number>) =>
                    20 - datum[measure],
                },
              ],
            },
            changePositionOnly: true,
          }
        )
        return showTooltip.mock.lastCall?.[2].activeTooltipSpec.content
          .filter(
            (row: { keyStyle?: { fontWeight?: number } }) =>
              row.keyStyle?.fontWeight === 700
          )
          .map((row: { key: string }) => row.key)
      }
      expect(point(0)).toEqual(['one'])
      expect(point(1)).toEqual(['two', 'three'])
      expect(point(2)).toEqual(['two', 'three'])
      expect(point(0)).toEqual(['one'])
      expect(point(0, 23)).toEqual(['two', 'three'])
      expect(point(2, 27)).toEqual(['one'])
    }
  )

  test.each(['Model', 'User'] as const)(
    'tracks the nearest %s line above the pointer, including crossings and exact ties',
    (field) => {
      const chart =
        field === 'Model'
          ? processChartData(data, 'hour').spec_model_line
          : processUserChartData(data, 'hour').spec_user_trend
      const tooltip = chart.tooltip
      const showTooltip = vi.fn()
      const content = [
        { key: 'Total:', value: '12' },
        { key: 'large', value: '7' },
        { key: 'small', value: '5' },
      ]
      const graphics = ['large', 'small'].map((name, index) => ({
        context: {
          data: [
            { [field]: name, x: 0, y: index ? 70 : 10 },
            { [field]: name, x: 100, y: index ? 10 : 70 },
          ],
        },
      }))
      const series = {
        type: 'line',
        getMarkInName: () => ({ getGraphics: () => graphics }),
        getRegion: () => ({ getLayoutStartPoint: () => ({ x: 10, y: 15 }) }),
        dataToPositionX: (p: { x: number }) => p.x,
        dataToPositionY: (p: { y: number }) => p.y,
      }
      const move = (x: number, y: number) => {
        tooltip.updateElement(
          undefined,
          { content, data: [] },
          {
            event: { viewX: x + 10, viewY: y + 15 },
            chart: { getAllSeries: () => [series] },
            tooltipSpec: tooltip,
            tooltip: { tooltipHandler: { showTooltip } },
            changePositionOnly: true,
          }
        )
        return showTooltip.mock.lastCall?.[2].activeTooltipSpec.content
          .filter(
            (item: { keyStyle?: { fontWeight?: number } }) =>
              item.keyStyle?.fontWeight === 700
          )
          .map((item: { key: string }) => item.key)
      }
      expect(move(25, 30)).toEqual(['large'])
      expect(move(25, 60)).toEqual(['small'])
      expect(move(75, 38)).toEqual(['small'])
      expect(move(75, 55)).toEqual(['large'])
      expect(move(50, 45)).toEqual(['large', 'small'])
      expect(move(25, 55)).toEqual(['small'])
      expect(move(25, 5)).toEqual([])

      // Interpolating a steep segment can slightly change the last bit
      // of the end point shared with a horizontal segment.
      graphics[0].context.data[0].y = 280 * (1 - 19 / 30)
      graphics[0].context.data[1].y = 280 * (1 - 5 / 30)
      for (const point of graphics[1].context.data) point.y = 280 * (1 - 5 / 30)
      expect(move(100, 234)).toEqual(['large', 'small'])

      content.push({ key: 'third', value: '0' })
      const cluster = ['large', 'small', 'third'].map((name, index) => ({
        context: {
          data: [0, 100].map((x) => ({
            [field]: name,
            x,
            y: [39.9992, 40, 40.0005][index],
          })),
        },
      }))
      graphics.splice(0, graphics.length, ...cluster)
      expect(move(50, 50)).toEqual([])
      graphics.reverse()
      expect(move(50, 50)).toEqual([])
    }
  )

  test('follows coincident lower lines and accounts for every call within the tooltip limit', () => {
    const counts = [
      21,
      11,
      10,
      5,
      4,
      4,
      ...Array(24).fill(3),
      ...Array(6).fill(2),
      ...Array(6).fill(1),
    ]
    const rows = counts.map((count, i) => ({
      ...usage(`m-${i}`, 'user', 20),
      count,
    }))
    const tooltip = processChartData(rows, 'week').spec_model_line.tooltip
    const points = rows.map(({ model_name: Model, count: Count }) => ({
      Model,
      Count,
    }))
    const content = tooltip.dimension.updateContent(
      points.map((datum) => ({
        key: datum.Model,
        value: datum.Count,
        datum,
      }))
    )
    const cached = structuredClone(content)
    const graphics = points.map(({ Model, Count }) => ({
      context: {
        data: [
          { Model, x: 0, y: 130 },
          { Model, x: 100, y: 130 - 5 * Count },
        ],
      },
    }))
    const series = {
      type: 'line',
      getMarkInName: () => ({ getGraphics: () => graphics }),
      getRegion: () => ({ getLayoutStartPoint: () => ({ x: 0, y: 0 }) }),
      dataToPositionX: (p: { x: number }) => p.x,
      dataToPositionY: (p: { y: number }) => p.y,
    }
    const showTooltip = vi.fn()
    const move = (viewY: number) => {
      tooltip.updateElement(
        undefined,
        { content, data: [] },
        {
          chart: { getAllSeries: () => [series] },
          event: { viewX: 80, viewY },
          tooltipSpec: tooltip,
          tooltip: { tooltipHandler: { showTooltip } },
          changePositionOnly: true,
        }
      )
      const shown = showTooltip.mock.lastCall?.[2].activeTooltipSpec.content
      expect(shown[0]).toMatchObject({ key: 'Total:', value: '145' })
      expect(shown.length).toBeLessThanOrEqual(8)
      expect(
        shown
          .slice(1)
          .reduce(
            (sum: number, row: { value: string }) => sum + Number(row.value),
            0
          )
      ).toBe(145)
      return shown
    }
    const highlight = {
      keyStyle: { fontWeight: 700 },
      valueStyle: { fontWeight: 700 },
    }
    expect(move(111)[1]).toMatchObject({ key: 'm-3', ...highlight })
    expect(move(114).slice(1, 3)).toMatchObject([
      { key: 'm-4', value: '4', ...highlight },
      { key: 'm-5', value: '4', ...highlight },
    ])
    move(115)
    expect(showTooltip).toHaveBeenCalledTimes(2)
    const group = move(119)
    expect(group[1]).toMatchObject({ key: 'm-6', value: '3', ...highlight })
    expect(group[5]).toMatchObject({ key: 'm-10', value: '3', ...highlight })
    expect(group[6]).toMatchObject({
      key: 'More on this line (19)',
      value: '57',
    })
    expect(group[7]).toMatchObject({ key: 'Remaining series', value: '73' })
    expect(move(126)[1]).toMatchObject({
      key: 'm-36',
      value: '1',
      ...highlight,
    })
    expect(move(1)[1]).toMatchObject({
      key: 'm-0',
      keyStyle: { fontWeight: 'inherit' },
    })
    expect(content).toEqual(cached)
  })

  test('keeps dense tooltips short, with the selected model and an exact remainder', () => {
    const rows = Array.from({ length: 42 }, (_, i) => ({
      ...usage(`m-${i}`, 'user', 20),
      count: i + 1,
    }))
    const tooltip = processChartData(rows, 'day').spec_model_line.tooltip
    const content = tooltip.dimension.updateContent(
      rows.map((item) => ({
        key: item.model_name,
        value: item.count,
        datum: { Count: item.count },
      }))
    )
    const showTooltip = vi.fn()
    tooltip.updateElement(
      { clientHeight: 1500, scrollHeight: 1500 },
      { content, data: [] },
      {
        mark: { name: 'line' },
        datum: [{ Model: 'm-0' }],
        tooltipSpec: tooltip,
        tooltip: { tooltipHandler: { showTooltip } },
      }
    )
    const actual = showTooltip.mock.lastCall?.[2].activeTooltipSpec.content
    expect(actual.length).toBeLessThanOrEqual(8)
    expect(actual[1]).toMatchObject({ key: 'm-0', value: '1' })
    expect(actual.at(-1)).toMatchObject({
      key: 'Remaining series',
      value: '702',
    })
    expect(actual[0].value).toBe('903')
  })

  test('focuses a zero-valued trend line and restores the same period on leaving it', () => {
    const { spec_area } = processChartData(data, 'day')
    const redraw = vi.fn()
    const content = [
      { key: 'Total:', value: '$1.00' },
      { key: 'large', value: '$1.00', datum: { Model: 'large' } },
      { key: 'small', value: '$0.00', datum: { Model: 'small' } },
    ]
    const spec = { content, data: [] }
    const params = {
      changePositionOnly: true,
      tooltipSpec: spec_area.tooltip,
      tooltip: { tooltipHandler: { showTooltip: redraw } },
    }
    spec_area.tooltip.updateElement(undefined, spec, {
      ...params,
      mark: { name: 'line' },
      datum: [{ Model: 'small' }],
    })
    expect(redraw.mock.lastCall?.[2].activeTooltipSpec.content).toMatchObject([
      content[0],
      {
        ...content[2],
        keyStyle: { fontWeight: 700 },
        valueStyle: { fontWeight: 700 },
      },
      content[1],
    ])
    const boundaries = [39, 51]
    const series = {
      type: 'line',
      getRegion: () => ({ getLayoutStartPoint: () => ({ x: 0, y: 0 }) }),
      getMarkInName: () => ({
        getGraphics: () =>
          ['large', 'small'].map((Model, index) => ({
            context: {
              data: [
                { Model, x: 0, y: boundaries[index] },
                { Model, x: 60, y: boundaries[index] },
              ],
            },
          })),
      }),
      dataToPositionX: (p: { x: number }) => p.x,
      dataToPositionY: (p: { y: number }) => p.y,
    }
    const nearby = {
      ...params,
      event: { viewX: 20, viewY: 40 },
      chart: { getAllSeries: () => [series] },
    }
    spec_area.tooltip.updateElement(undefined, spec, nearby)
    expect(
      redraw.mock.lastCall?.[2].activeTooltipSpec.content[1]
    ).toMatchObject({
      key: 'large',
      keyStyle: { fontWeight: 700 },
    })
    boundaries[1] = 41
    spec_area.tooltip.updateElement(undefined, spec, nearby)
    expect(redraw.mock.lastCall?.[2].activeTooltipSpec.content).toMatchObject([
      content[0],
      content[1],
      { ...content[2], keyStyle: { fontWeight: 'inherit' } },
    ])
  })

  test('an overflowing trend keeps the hovered aggregate separate from the sum of omitted rows', () => {
    const { spec_model_line } = processChartData(data, 'day')
    const tooltip = spec_model_line.tooltip
    const values = Array.from({ length: 21 }, (_, i) => ({
      Model: i === 20 ? 'Other' : `series-${i}`,
      Count: i + 1,
    }))
    const content = tooltip.dimension.updateContent(
      values.map((datum) => ({
        key: datum.Model,
        value: datum.Count,
        datum,
      }))
    )
    const cached = structuredClone(content)
    const showTooltip = vi.fn()
    const params = {
      tooltipSpec: tooltip,
      tooltip: { tooltipHandler: { showTooltip } },
    }
    const el = { clientHeight: 450, scrollHeight: 930 }
    tooltip.updateElement(
      el,
      { content, data: [] },
      {
        ...params,
        mark: { name: 'line' },
        datum: [values[20]],
      }
    )
    const visible = showTooltip.mock.lastCall?.[2].activeTooltipSpec.content
    expect(visible).toBeDefined()
    expect(visible.length).toBeLessThan(content.length)
    expect(visible[0]).toMatchObject({ key: 'Total:', value: '231' })
    expect(visible[1]).toMatchObject({
      key: 'Other',
      value: '21',
      keyStyle: { fontWeight: 700 },
    })
    expect(visible.at(-1).key).toBe('Remaining series')
    expect(
      visible
        .slice(1)
        .reduce(
          (sum: number, row: { value: string }) => sum + Number(row.value),
          0
        )
    ).toBe(231)
    expect(content).toEqual(cached)
    tooltip.updateElement(
      { clientHeight: 300, scrollHeight: 300 },
      { content, data: [] },
      {
        ...params,
        changePositionOnly: true,
        mark: { name: 'line' },
        datum: [values[0]],
      }
    )
    expect(
      showTooltip.mock.lastCall?.[2].activeTooltipSpec.content[1]
    ).toMatchObject({ key: 'series-0', value: '1' })
    expect(
      showTooltip.mock.lastCall?.[2].activeTooltipSpec.content.at(-1).key
    ).toBe('Remaining series')
    expect(content).toEqual(cached)
  })

  test('formats the pie tooltip with the console locale even for a tiny non-zero slice', () => {
    const items = [
      { ...usage('main', 'alice', 7), count: 10000 },
      { ...usage('other', 'alice', 2), count: 3333 },
      { ...usage('rare', 'alice', 1), count: 1 },
    ]
    const { spec_pie } = processChartData(
      items,
      'day',
      undefined,
      undefined,
      colors,
      undefined,
      'ru-RU'
    )
    const value = spec_pie.tooltip.mark.content[0].value
    expect(value({ Count: 3333 })).toMatch(/3\s333 · 25\s%/)
    expect(value({ Count: 1 })).toMatch(/1 · <0,01\s%/)
  })

  test('keeps the visible call leaders distinguishable even when the most expensive models are in the tail', () => {
    const rows = Array.from({ length: 24 }, (_, i) => ({
      ...usage(`sample-${i}`, 'alice', 24 - i),
      count: i % 4 === 1 ? i + 2 : 1,
    }))
    const { modelCalls } = processChartData(
      rows,
      'hour',
      undefined,
      undefined,
      colors
    )
    const palette = new Set(modelCalls.shares.map((item) => item.color))
    expect(palette.size).toBeGreaterThanOrEqual(5)
    expect(palette.has(series[0])).toBe(true)
  })

  test('stacks every bar in overall rank so the leader sits on the baseline', () => {
    const later = (model: string, quota: number): QuotaDataItem => ({
      ...usage(model, 'alice', quota),
      created_at: new Date('2025-06-02T12:00:00').getTime() / 1000,
    })
    // On the second day "small" outspends "large", yet keeps its place.
    const result = processChartData(
      [...data, later('small', 8000), later('large', 100)],
      'day',
      undefined,
      undefined,
      colors
    )
    const values = (
      result.spec_line.data as Array<{
        values: Array<{ Time: string; Model: string }>
      }>
    )[0].values
    const days = [...new Set(values.map((row) => row.Time))]

    expect(days.length).toBeGreaterThan(1)
    for (const day of days) {
      expect(
        values.filter((row) => row.Time === day).map((row) => row.Model)
      ).toEqual(['large', 'small', 'medium'])
    }
  })

  test('labels the spend axes in the display currency', () => {
    const result = processChartData(data, 'day', undefined, undefined, colors)
    const axes = result.spec_line.axes as Array<{
      orient: string
      label?: { formatMethod?: (value: number) => string }
    }>
    const left = axes.find((axis) => axis.orient === 'left')

    // The bar reaches $0.03, so every tick carries three decimals.
    expect(left?.label?.formatMethod?.(0.01)).toBe('$0.010')
  })

  test.each([
    [0, 2],
    [0.00000144, 7],
    [0.000144, 5],
    [0.0004, 5],
    [0.004, 4],
    [0.03, 3],
    [0.85, 2],
    [12, 2],
    [99, 2],
    [100, 0],
    [2500, 0],
  ])('ticks a spend axis up to %s with %s decimals', (max, decimals) => {
    expect(moneyTickDecimals(max)).toBe(decimals)
  })

  test('distinguishes all axis ticks when one quota unit spans the plot', () => {
    const rows = [
      { model_name: 'tiny', created_at: 1700000000, quota: 1, count: 1 },
    ]
    const { spec_line, spec_area } = processChartData(rows, 'day')
    const { spec_user_trend } = processUserChartData(rows, 'day')

    for (const spec of [spec_line, spec_area, spec_user_trend]) {
      const formatTick = spec.axes[1].label.formatMethod
      const peak = spec === spec_user_trend ? 1 : 0.000002
      const ticks = [0, 0.25, 0.5, 0.75, 1].map((part) =>
        formatTick(part * peak)
      )
      expect(new Set(ticks).size).toBe(ticks.length)
    }
  })

  test('draws spend at its exact height, however small', () => {
    // 72 quota is $0.000144 and 20 quota $0.00004: a bar rounded to four
    // decimals would stand at $0.0001 and the second at nothing.
    const small = (model: string, quota: number): QuotaDataItem => ({
      created_at: 1_700_000_000,
      model_name: model,
      quota,
      count: 1,
    })
    const result = processChartData([small('a', 72), small('b', 20)], 'hour')

    for (const key of ['spec_line', 'spec_area'] as const) {
      const usage = Object.fromEntries(
        (
          result[key].data[0].values as Array<{ Model: string; Usage: number }>
        ).map((row) => [row.Model, row.Usage])
      )
      expect(usage).toEqual({ a: 0.000144, b: 0.00004 })
    }
  })

  test('shows an amount below the smallest step as less than it', () => {
    // 72 quota is $0.000144 at the default 500,000 quota per dollar.
    expect(renderQuotaCompat(72, 2)).toBe('<$0.01')
    expect(renderQuotaCompat(72, 4)).toBe('$0.0001')
    expect(renderQuotaCompat(0, 2)).toBe('$0.00')
  })

  test('keeps spend labels outside a full-width ranking bar in the theme text colour', () => {
    const rank = (quota: number) =>
      processUserChartData(
        [usage('small', 'alice', quota)],
        'day',
        undefined,
        10,
        colors
      ).spec_user_rank
    const small = rank(1000)
    expect(small.label.formatMethod(1000)).toBe('$0.002')
    const { spec_user_trend: userTrend, totalQuotaDisplay } =
      processUserChartData(
        [
          usage('a', 'first', 17500),
          usage('b', 'second', 17500),
          usage('c', 'third', 7000),
        ],
        'hour'
      )
    expect(totalQuotaDisplay).toBe('$0.084')
    expect(
      userTrend.tooltip.dimension
        .updateContent([
          { key: 'first', value: 17500 },
          { key: 'second', value: 17500 },
          { key: 'third', value: 7000 },
        ])
        .map((row: { value: string }) => row.value)
    ).toEqual(['$0.084', '$0.035', '$0.035', '$0.014'])
    expect(small.label.position).toBe('outside')
    expect(small.label.style.fill).toBe(colors.text)
    expect(small.label.overlap).toMatchObject({
      clampForce: false,
      strategy: [],
    })
    expect(small.padding.right).toBeGreaterThanOrEqual(44)
    expect(rank(987654321000).padding.right).toBeGreaterThan(
      small.padding.right
    )
  })

  test('ticks the request count axes in whole numbers', () => {
    const result = processChartData(data, 'day', undefined, undefined, colors)

    const axis = (
      result.spec_model_line.axes as Array<{
        orient: string
        tick?: { noDecimals?: boolean }
      }>
    ).find((axis) => axis.orient === 'left')
    expect(axis?.tick?.noDecimals).toBe(true)
  })

  test('leaves the chart name to the panel, not the canvas', () => {
    const result = processChartData(data, 'day', undefined, undefined, colors)
    const users = processUserChartData(data, 'day', undefined, 10, colors)

    for (const spec of [
      result.spec_pie,
      result.spec_model_line,
      users.spec_user_rank,
      users.spec_user_trend,
    ]) {
      expect(spec.title).toBeUndefined()
    }
    expect(users.totalQuotaDisplay).toBe('$0.03')
  })

  test('gives the user who spent the most the accent and the rest the neutral steps', () => {
    const result = processUserChartData(data, 'day', undefined, 10, colors)

    expect(result.spec_user_rank.color).toEqual({
      specified: {
        bob: series[0],
        carol: 'rgba(5, 5, 5, 0.62)',
        alice: 'rgba(5, 5, 5, 0.44)',
      },
    })
  })

  test('leaves the series colours to the chart theme when none are passed', () => {
    const result = processChartData(data, 'day')

    expect(result.spec_area.color).toEqual({
      type: 'ordinal',
      domain: ['large', 'medium', 'small'],
    })
  })
})

describe('the period that holds the present', () => {
  const hourly = (hour: number, quota: number): QuotaDataItem => ({
    created_at:
      new Date(`2025-06-01T${String(hour).padStart(2, '0')}:00:00`).getTime() /
      1000,
    model_name: 'model-a',
    username: 'alice',
    quota,
    count: 1,
  })
  const data = [hourly(10, 9000), hourly(11, 8000), hourly(12, 1000)]
  type Style = Record<string, (datum: Record<string, unknown>) => unknown>
  type Spec = {
    bar?: { style: Style }
    series?: { type: string; line?: { style: Style } }[]
    tooltip: {
      dimension: { title: { value: (datum: object) => string } }
    }
  }

  afterEach(() => {
    vi.useRealTimers()
  })

  test('hatches the open hour, dashes the line into it and names it in the tooltip', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2025-06-01T12:40:00'))
    const result = processChartData(data, 'hour', (key) => key)
    const bar = result.spec_line as Spec
    const trend = result.spec_model_line as Spec
    const line = trend.series?.find((series) => series.type === 'line')?.line
    const open = { Time: '06-01 12:00' }
    const closed = { Time: '06-01 11:00' }

    expect(bar.bar?.style.texture(open)).toBe('bias-rl')
    expect(bar.bar?.style.texture(closed)).toBeUndefined()
    expect(line?.style.lineDash(open)).toEqual([4, 4])
    expect(line?.style.lineDash(closed)).toEqual([0])
    expect(bar.tooltip.dimension.title.value(open)).toBe(
      '06-01 12:00 · still counting'
    )
    expect(bar.tooltip.dimension.title.value(closed)).toBe('06-01 11:00')
    const users = processUserChartData(data, 'hour').spec_user_trend as Spec
    expect(users.tooltip.dimension.title.value(open)).toBe(
      '06-01 12:00 · still counting'
    )
    expect(users.tooltip.dimension.title.value(closed)).toBe('06-01 11:00')
  })

  test('draws every period whole once the last one has closed', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2025-06-01T13:05:00'))
    const result = processChartData(data, 'hour', (key) => key)
    const bar = result.spec_line as Spec

    expect(bar.bar?.style.texture({ Time: '06-01 12:00' })).toBeUndefined()
    expect(bar.tooltip.dimension.title.value({ Time: '06-01 12:00' })).toBe(
      '06-01 12:00'
    )
  })

  test('pads only through the open hour and retains a later observation', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2025-06-01T12:40:00'))
    const window = {
      start: hourly(10, 0).created_at,
      end: hourly(16, 0).created_at,
    }
    const bare = processChartData(
      data.slice(0, 1),
      'hour',
      undefined,
      undefined,
      undefined,
      window
    ).spec_line
    const observed = processChartData(
      [...data.slice(0, 1), hourly(15, 700)],
      'hour',
      undefined,
      undefined,
      undefined,
      window
    ).spec_line
    for (const spec of [bare, observed]) {
      expect(spec.bar.style.texture({ Time: '06-01 12:00' })).toBe('bias-rl')
      expect(
        spec.data[0].values
          .slice(0, 3)
          .map((point: { Time: string }) => point.Time)
      ).toEqual(['06-01 10:00', '06-01 11:00', '06-01 12:00'])
    }
    expect(bare.data[0].values).toHaveLength(3)
    expect(observed.data[0].values).toHaveLength(4)
    expect(observed.data[0].values.at(-1)).toMatchObject({ rawQuota: 700 })
  })

  test('ticks the user spend trend in currency, not in raw quota', () => {
    const result = processUserChartData(data, 'hour')
    const axes = result.spec_user_trend.axes as Array<{
      orient: string
      label?: { formatMethod?: (value: number) => string }
    }>
    const left = axes.find((axis) => axis.orient === 'left')

    // The trend is drawn in raw quota; 9,000 is $0.018 at the default rate,
    // and the busiest hour sets three decimals.
    expect(left?.label?.formatMethod?.(9000)).toBe('$0.018')
  })
})

describe('a fixed window', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2027-01-01T12:00Z'), toFake: ['Date'] })
  })
  afterEach(() => vi.useRealTimers())

  const at = (time: string) => new Date(time).getTime() / 1000
  const row = (time: string, quota: number): QuotaDataItem => ({
    created_at: at(time),
    model_name: 'model-a',
    username: 'alice',
    quota,
    count: 1,
  })

  test('keeps both weekly labels available when the first week is empty', () => {
    const charts = processChartData(
      [row('2025-12-22T13:00:00', 42)],
      'week',
      undefined,
      undefined,
      undefined,
      { start: at('2025-12-10T00:00:00'), end: at('2025-12-23T23:59:59') }
    )
    for (const spec of [
      charts.spec_line,
      charts.spec_area,
      charts.spec_model_line,
    ]) {
      expect(spec.axes[0]).toMatchObject({
        sampling: false,
        label: { autoHide: true, lastVisible: true },
      })
      const points: { Time: string }[] = spec.data[0].values
      expect(points.map((point) => point.Time)).toEqual([
        '12-10 - 12-16',
        '12-17 - 12-23',
      ])
    }
  })

  test('anchors five weekly buckets to the 30-day query across New Year and clips the final week', () => {
    const window = {
      start: at('2025-12-12T00:00:00'),
      end: at('2026-01-10T16:30:00'),
    }
    const rows = [row('2026-01-10T16:00:00', 3), row('2025-12-26T14:00:00', 5)]
    const charts = processChartData(
      rows,
      'week',
      undefined,
      undefined,
      undefined,
      window
    )
    const users = processUserChartData(
      rows,
      'week',
      undefined,
      10,
      undefined,
      window
    )
    for (const spec of [
      charts.spec_line,
      charts.spec_area,
      charts.spec_model_line,
      users.spec_user_trend,
    ]) {
      expect(spec.axes[0]).toMatchObject({
        sampling: true,
        label: { lastVisible: true, flush: true },
      })
      const points: { Time: string; rawQuota?: number; Count?: number }[] =
        spec.data[0].values
      expect(points.map((point) => point.Time)).toEqual([
        '12-12 - 12-18',
        '12-19 - 12-25',
        '12-26 - 01-01',
        '01-02 - 01-08',
        '01-09 - 01-10',
      ])
      expect(points.map((point) => point.rawQuota ?? point.Count)).toEqual(
        spec === charts.spec_model_line ? [0, 0, 1, 0, 1] : [0, 0, 5, 0, 3]
      )
    }
  })

  test('keeps observations and their neighboring empty hours across a sparse multi-year request', () => {
    const rows = Array.from({ length: 42 }, (_, i) => ({
      ...row('2025-12-03T16:00:00', i + 1),
      model_name: `model-${i}`,
    }))
    const charts = processChartData(
      rows,
      'hour',
      undefined,
      undefined,
      undefined,
      {
        start: at('2020-03-01T10:00:00'),
        end: at('2026-12-09T19:30:00'),
      }
    )
    const points: { Time: string; Count: number }[] =
      charts.spec_model_line.data[0].values
    expect([...new Set(points.map((p) => p.Time))]).toEqual([
      '2020-03-01 10:00',
      '… 2025-12-03 15:00',
      '2025-12-03 16:00',
      '2025-12-03 17:00',
      '… 2026-12-09 19:00',
    ])
    expect(points.reduce((sum, p) => sum + p.Count, 0)).toBe(42)
  })

  test('holds every hour from the start to the open one, empty ones included', () => {
    const result = processChartData(
      [row('2025-06-01T10:00:00', 500000), row('2025-06-01T12:00:00', 500000)],
      'hour',
      undefined,
      undefined,
      undefined,
      { start: at('2025-06-01T08:00:00'), end: at('2025-06-01T12:40:00') }
    )
    const values: Array<{ Time: string; rawQuota: number }> =
      result.spec_line.data[0].values

    expect(values.map((value) => value.Time)).toEqual([
      '06-01 08:00',
      '06-01 09:00',
      '06-01 10:00',
      '06-01 11:00',
      '06-01 12:00',
    ])
    expect(values.map((value) => value.rawQuota / 500000)).toEqual([
      0, 0, 1, 0, 1,
    ])
  })

  test('steps from a start on the UTC hour in a zone half an hour off it', () => {
    const zone = process.env.TZ
    process.env.TZ = 'Asia/Kolkata'
    try {
      const utc = (time: string) => Date.parse(`${time}Z`) / 1000
      const stamped = (time: string): QuotaDataItem => ({
        created_at: utc(time),
        model_name: 'model-a',
        username: 'alice',
        quota: 500000,
        count: 1,
      })
      const result = processChartData(
        [stamped('2025-06-01T08:00:00'), stamped('2025-06-01T10:00:00')],
        'hour',
        undefined,
        undefined,
        undefined,
        // 13:30 to 16:10 in India.
        { start: utc('2025-06-01T08:00:00'), end: utc('2025-06-01T10:40:00') }
      )
      const values: Array<{ Time: string; rawQuota: number }> =
        result.spec_line.data[0].values

      // Each row lands in its own bar; no bar is left that no row can fill.
      expect(values.map((value) => value.Time)).toEqual([
        '06-01 13:30',
        '06-01 14:30',
        '06-01 15:30',
      ])
      expect(values.map((value) => value.rawQuota / 500000)).toEqual([1, 0, 1])
    } finally {
      if (zone === undefined) delete process.env.TZ
      else process.env.TZ = zone
    }
  })

  test('is not padded out to seven points when it is shorter', () => {
    const result = processChartData(
      [row('2025-06-01T10:00:00', 500000)],
      'day',
      undefined,
      undefined,
      undefined,
      { start: at('2025-05-30T00:00:00'), end: at('2025-06-01T12:40:00') }
    )
    const values: Array<{ Time: string }> = result.spec_line.data[0].values

    expect(values.map((value) => value.Time)).toEqual([
      '05-30',
      '05-31',
      '06-01',
    ])
  })
})

describe('calendar boundaries in dashboard series', () => {
  const zone = process.env.TZ
  afterEach(() => {
    vi.useRealTimers()
    if (zone === undefined) delete process.env.TZ
    else process.env.TZ = zone
  })

  const row = (time: string, quota: number): QuotaDataItem => ({
    created_at: Date.parse(time) / 1000,
    username: 'alice',
    model_name: 'model-a',
    quota,
    count: quota,
  })
  type Point = { Time: string; rawQuota: number }

  test('groups seven calendar days into a week across the spring clock change', () => {
    process.env.TZ = 'America/New_York'
    const rows = [
      row('2025-03-15T04:00Z', 4),
      row('2025-03-08T05:00Z', 1),
      row('2025-03-14T20:00Z', 2),
    ]
    const model = processChartData(rows, 'week')
    const user = processUserChartData(rows, 'week')
    for (const spec of [
      model.spec_line,
      model.spec_area,
      user.spec_user_trend,
    ]) {
      const values: Point[] = spec.data[0].values
      expect(
        values.filter((v) => v.rawQuota).map((v) => [v.Time, v.rawQuota])
      ).toEqual([
        ['03-08 - 03-14', 3],
        ['03-15 - 03-21', 4],
      ])
    }
  })

  test('closes the clipped final week after its last calendar day, including across DST', () => {
    process.env.TZ = 'America/New_York'
    vi.useFakeTimers({ toFake: ['Date'] })
    const measure = () =>
      processChartData(
        [row('2025-03-10T12:00Z', 2)],
        'week',
        undefined,
        undefined,
        undefined,
        {
          start: Date.parse('2025-03-01T05:00Z') / 1000,
          end: Date.parse('2025-03-10T14:00Z') / 1000,
        }
      ).spec_line
    vi.setSystemTime(new Date('2025-03-10T14:00Z'))
    const open = measure()
    const last = open.data[0].values.at(-1)
    expect(last).toMatchObject({ Time: '03-08 - 03-10', rawQuota: 2 })
    expect(open.bar.style.texture(last)).toBe('bias-rl')
    vi.setSystemTime(new Date('2025-03-11T12:00Z'))
    expect(measure().bar.style.texture(last)).toBeUndefined()
  })

  test('ends each week at its observed date if a later record is ahead of the clock', () => {
    vi.useFakeTimers({ now: new Date('2025-03-10T12:15:00'), toFake: ['Date'] })
    const report = processChartData(
      [row('2025-03-10T12:00', 1), row('2025-03-20T12:00', 2)],
      'week',
      undefined,
      undefined,
      undefined,
      {
        start: new Date('2025-03-08T00:00:00').getTime() / 1000,
        end: new Date('2025-03-31T12:00:00').getTime() / 1000,
      }
    ).spec_line
    const points: Point[] = report.data[0].values
    expect(points.map(({ Time, rawQuota }) => [Time, rawQuota])).toEqual([
      ['03-08 - 03-10', 1],
      ['03-15 - 03-20', 2],
    ])
    expect(report.bar.style.texture(points[0])).toBe('bias-rl')
    expect(report.bar.style.texture(points[1])).toBeUndefined()
  })

  test('keeps both occurrences of a repeated hour in a 24-hour window', () => {
    process.env.TZ = 'America/New_York'
    const rows = [row('2025-11-02T05:00Z', 3), row('2025-11-02T06:00Z', 5)]
    const model = processChartData(
      rows,
      'hour',
      undefined,
      undefined,
      undefined,
      {
        start: Date.parse('2025-11-01T07:00Z') / 1000,
        end: Date.parse('2025-11-02T06:30Z') / 1000,
      }
    )
    const points: Point[] = model.spec_line.data[0].values
    expect(new Set(points.map((v) => v.Time)).size).toBe(24)
    expect(points.slice(-2).map((v) => v.rawQuota)).toEqual([3, 5])
    const pair = processChartData(
      rows,
      'hour',
      undefined,
      undefined,
      undefined,
      { start: rows[0].created_at, end: rows[1].created_at },
      'en-US'
    )
    const hours: Point[] = pair.spec_line.data[0].values
    expect(new Set(hours.map((v) => v.Time)).size).toBe(2)
    const users: Point[] = processUserChartData(rows, 'hour').spec_user_trend
      .data[0].values
    expect(users.map((v) => v.rawQuota)).toEqual([3, 5])
  })

  test('pads by local days even when the previous day only had 23 hours', () => {
    process.env.TZ = 'America/New_York'
    const model = processChartData([row('2025-03-10T04:00Z', 1)], 'day')
    const points: Point[] = model.spec_line.data[0].values
    expect(points.slice(-3).map((v) => v.Time)).toEqual([
      '03-08',
      '03-09',
      '03-10',
    ])
  })

  test('does not merge the same calendar date in two years', () => {
    const rows = [row('2025-06-01T12:00', 3), row('2026-06-01T12:00', 4)]
    const points: Point[] = processUserChartData(rows, 'day').spec_user_trend
      .data[0].values
    expect(points.map((v) => v.rawQuota)).toEqual([3, 4])
    expect(points[0].Time).not.toEqual(points[1].Time)
  })

  test('keeps the UTC hour open after local minutes roll over in India', () => {
    process.env.TZ = 'Asia/Kolkata'
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2025-06-01T10:40Z'))
    const model = processChartData([row('2025-06-01T10:00Z', 1)], 'hour')
    const bar = model.spec_line as {
      bar: { style: { texture: (point: Point) => unknown } }
    }
    expect(bar.bar.style.texture(model.spec_line.data[0].values.at(-1))).toBe(
      'bias-rl'
    )
  })
})

describe('hovering independent trends', () => {
  const rows = unorderedUsage('2025-02-01T10:00:00', 3600).map((row, i) => ({
    ...row,
    model_name: i === 0 ? 'small' : 'large',
    username: i === 0 ? 'small' : 'large',
  }))

  test.each(['Model', 'User'] as const)(
    'highlights the %s line just above the pointer and clears it in empty space',
    (field) => {
      const chart =
        field === 'Model'
          ? processChartData(rows, 'hour').spec_model_line
          : processUserChartData(rows, 'hour').spec_user_trend
      const tooltip = chart.tooltip
      const content = [
        { key: 'Total:', value: '12' },
        { key: 'small', value: '5' },
        { key: 'large', value: '7' },
      ]
      const showTooltip = vi.fn()
      const series = {
        type: 'line',
        getRegion: () => ({ getLayoutStartPoint: () => ({ x: 0, y: 0 }) }),
        getMarkInName: () => ({
          getGraphics: () =>
            ['large', 'small'].map((value, index) => ({
              context: {
                data: [
                  { [field]: value, x: 0, y: index ? 35 : 10 },
                  { [field]: value, x: 80, y: index ? 35 : 10 },
                ],
              },
            })),
        }),
        dataToPositionX: (p: { x: number }) => p.x,
        dataToPositionY: (p: { y: number }) => p.y,
      }
      const params = {
        event: { viewX: 40, viewY: 3 },
        chart: { getAllSeries: () => [series] },
        tooltipSpec: tooltip,
        tooltip: { tooltipHandler: { showTooltip } },
        changePositionOnly: true,
      }
      const inside = { ...params, event: { viewX: 40, viewY: 20 } }
      const actual = { content, data: [] }
      tooltip.updateElement(undefined, actual, inside)
      expect(
        showTooltip.mock.lastCall?.[2].activeTooltipSpec.content[1]
      ).toMatchObject({
        key: 'large',
        keyStyle: { fontWeight: 700 },
      })

      tooltip.updateElement(undefined, actual, {
        ...params,
        event: { viewX: 40, viewY: 34 },
      })
      expect(
        showTooltip.mock.lastCall?.[2].activeTooltipSpec.content[1]
      ).toMatchObject({
        key: 'small',
        keyStyle: { fontWeight: 700 },
      })

      tooltip.updateElement(undefined, actual, params)
      expect(
        showTooltip.mock.lastCall?.[2].activeTooltipSpec.content
      ).toMatchObject([
        content[0],
        { ...content[1], keyStyle: { fontWeight: 'inherit' } },
        { ...content[2], keyStyle: { fontWeight: 'inherit' } },
      ])
    }
  )
})
