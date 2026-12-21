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
import type { IGraphicContext, ITooltipSpec } from '@visactor/vchart'
import dayjs from 'dayjs'

import { MAX_CHART_TREND_POINTS } from '@/features/dashboard/constants'
import type {
  QuotaDataItem,
  ProcessedChartData,
  ProcessedUserChartData,
} from '@/features/dashboard/types'
import { getCurrencyDisplay } from '@/lib/currency'
import { formatNumber, formatPercent } from '@/lib/format'
import { formatChartTime, type TimeGranularity } from '@/lib/time'
import {
  accentSeriesColors,
  withAlpha,
  type ChartColors,
} from '@/lib/use-chart-theme'

type TFunction = (key: string) => string
type TooltipLineItem = {
  key: string
  value: string | number
  datum?: Record<string, unknown>
  hasShape?: boolean
  shapeType?: string
  shapeFill?: string
  shapeStroke?: string
  shapeSize?: number
}

export type DashboardChartColors = Pick<
  ChartColors,
  'series' | 'other' | 'neutral' | 'text' | 'grid' | 'surface'
>

// Without resolved theme colours the series fall to the registered chart
// theme; these only cover marks a spec has to colour itself.
const UNTHEMED_CHART_COLORS: DashboardChartColors = {
  series: [],
  other: 'gray',
  neutral: 'gray',
  text: 'gray',
  grid: '',
  surface: '',
}

/** Strength of the neutral for an aggregated "Other" series: the faintest. */
const OTHER_SERIES_ALPHA = 0.14

/**
 * The chart look the dashboard shares, in the accent scheme: `colorFor`
 * gives the leader of a ranked list the accent and the rest the neutral
 * steps, `separator` parts stacked segments with a hairline of the card,
 * hovering a legend entry brings its series forward, and the crosshair
 * marks the period under the pointer.
 */
export function dashboardChartLook(colors: DashboardChartColors) {
  const themed = colors.series.length > 0
  const other = themed
    ? withAlpha(colors.neutral, OTHER_SERIES_ALPHA)
    : colors.other
  const accent = themed ? colors.series[0] : undefined
  return {
    other,
    /**
     * Mark states for a hovered legend entry: its series takes the accent
     * and the others fade. `paint` names the property the mark draws with.
     */
    focusStates(paint: 'fill' | 'stroke') {
      return {
        highlight: accent ? { [paint]: accent } : {},
        blur: paint === 'fill' ? { fillOpacity: 0.25 } : { strokeOpacity: 0.2 },
      }
    },
    colorFor(ranked: string[], otherLabel: string) {
      return themed
        ? {
            type: 'ordinal',
            domain: ranked,
            range: accentSeriesColors(
              colors.series[0],
              colors.neutral,
              ranked.length
            ),
            specified: { [otherLabel]: other },
          }
        : { type: 'ordinal', domain: ranked }
    },
    separator: colors.surface ? { stroke: colors.surface, lineWidth: 1 } : {},
    legendHighlight: {
      interactions: [{ type: 'element-highlight-by-legend' }],
    },
    bandCrosshair: {
      crosshair: {
        xField: {
          visible: true,
          line: {
            type: 'rect',
            style: colors.grid ? { fill: colors.grid, fillOpacity: 0.5 } : {},
          },
        },
      },
    },
    lineCrosshair: {
      crosshair: {
        xField: {
          visible: true,
          line: {
            type: 'line',
            style: colors.grid
              ? { stroke: colors.grid, lineWidth: 1, lineDash: [0] }
              : {},
          },
        },
      },
    },
  }
}

// A VChart area combines its stroke and fill into one hit target. Separate
// the decorative fill so only a visible line can identify a series.
function trendSeries(
  seriesField: 'Model' | 'User',
  yField: 'Usage' | 'Count' | 'rawQuota',
  leader: string | undefined,
  openPeriod: string | undefined,
  look: ReturnType<typeof dashboardChartLook>
) {
  const fields = {
    xField: 'Time',
    yField,
    seriesField,
    stack: false,
    point: { visible: false },
  }
  const opacity = seriesField === 'Model' ? 0.08 : 0.15
  return [
    {
      ...fields,
      type: 'area',
      tooltip: { visible: false },
      line: { visible: false, interactive: false },
      area: {
        interactive: false,
        style: {
          curveType: 'monotone',
          fillOpacity: (datum: Record<string, unknown>) =>
            datum[seriesField] === leader ? opacity : 0,
        },
        state: {
          highlight: {
            ...look.focusStates('fill').highlight,
            fillOpacity: opacity,
          },
          blur: { fillOpacity: 0 },
        },
      },
    },
    {
      ...fields,
      type: 'line',
      line: {
        style: {
          curveType: 'monotone',
          lineWidth: 2,
          lineDash: (datum: Record<string, unknown>) =>
            openPeriod !== undefined && datum.Time === openPeriod
              ? [4, 4]
              : [0],
        },
        state: look.focusStates('stroke'),
      },
    },
  ]
}

const neighboringPixels = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
] as const

type TooltipUpdate = NonNullable<ITooltipSpec['updateElement']>
type TooltipParams = Parameters<TooltipUpdate>[2]

function hoveredLine(
  params: TooltipParams,
  field: 'Model' | 'User'
): string | undefined {
  if (params.mark?.name === 'line') {
    const datum = Array.isArray(params.datum) ? params.datum[0] : params.datum
    return datum?.[field]
  }
  // Segmented strokes can paint a pixel next to the one VChart picks.
  // Keep direct hits authoritative and leave ties between neighbors unfocused.
  const stage = params.chart?.getCompiler().getStage()
  if (!stage || !params.event) return
  const { viewX, viewY } = params.event
  let active: string | undefined
  for (const [dx, dy] of neighboringPixels) {
    const hit = stage.pick(viewX + dx, viewY + dy)
    if (!hit || hit.graphic?.type !== 'line') continue
    const context: Partial<IGraphicContext> | undefined = hit.graphic.context
    const name = context?.data?.[0]?.[field]
    if (context?.markType !== 'line' || typeof name !== 'string') continue
    if (active !== undefined && active !== name) return
    active = name
  }
  return active
}

// VChart caches the original rows while the pointer stays in one period.
// Always pick the active line from that full set before fitting the tooltip.
function periodTooltip(
  lineField: 'Model' | 'User' | undefined,
  measure: 'rawQuota' | 'Count',
  format: (value: number) => string,
  remainder: string
): TooltipUpdate {
  let previous: string | undefined
  let limit = Infinity
  return (element, spec, params) => {
    if (!spec.content?.length || !spec.data || !params.tooltipSpec) return
    const active = lineField && hoveredLine(params, lineField)
    if (previous === active && params.changePositionOnly) return
    if (!params.changePositionOnly) limit = Infinity
    const clipped = () =>
      element?.clientHeight > 0 &&
      element.scrollHeight > element.clientHeight + 1
    if (previous === undefined && active === undefined && !clipped()) return
    previous = active

    const [total, ...rows] = spec.content
    if (active !== undefined) {
      rows.sort((a, b) => Number(b.key === active) - Number(a.key === active))
    }
    if (clipped()) {
      limit = Math.max(
        1,
        Math.floor(
          (rows.length * element.clientHeight) / element.scrollHeight
        ) - 2
      )
    }
    const styled = rows.map((row) => {
      if (!lineField) return row
      const style =
        row.key === active
          ? { fontWeight: 700, fill: 'var(--chart-1-text)' }
          : {
              fontWeight: active === undefined ? 'inherit' : 400,
              fill: 'inherit',
            }
      return {
        ...row,
        keyStyle: { multiLine: true, ...row.keyStyle, ...style },
        valueStyle: { ...row.valueStyle, ...style },
      }
    })
    for (;;) {
      const content = [total, ...styled.slice(0, limit)]
      if (limit < rows.length) {
        let label = remainder
        for (let i = 2; rows.some((row) => row.key === label); i++) {
          label = `${remainder} (${i})`
        }
        const sum = rows
          .slice(limit)
          .reduce((n, row) => n + Number(row.datum?.[measure] ?? 0), 0)
        content.push({ key: label, value: format(sum), hasShape: false })
      }
      params.tooltip.tooltipHandler?.showTooltip(
        spec.activeType ?? 'dimension',
        spec.data,
        {
          ...params,
          changePositionOnly: false,
          activeTooltipSpec: { ...spec, content },
          tooltipSpec: { ...params.tooltipSpec, updateElement: undefined },
        }
      )
      if (!clipped() || limit <= 1) break
      limit = Math.max(1, Math.floor(Math.min(limit, rows.length) / 2))
    }
  }
}

// Keep period identity separate from the display label. A local hour can
// occur twice, and MM-DD repeats when a report spans multiple years.
function chartTimeline(
  data: QuotaDataItem[],
  granularity: TimeGranularity,
  minimumPoints: number,
  window?: { start: number; end: number }
) {
  const first =
    window?.start ??
    data.reduce(
      (earliest, row) => Math.min(earliest, Number(row.created_at)),
      Infinity
    )
  // Weeks run from the first day of the window (or the first observation).
  const anchor = dayjs.unix(first).startOf('day')
  const bucketStart = (timestamp: number) => {
    if (granularity === 'hour') return Math.floor(timestamp / 3600) * 3600
    const day = dayjs.unix(timestamp).startOf('day')
    if (granularity === 'day') return day.unix()
    return anchor.add(day.diff(anchor, 'week'), 'week').unix()
  }

  const rowStarts = data.map((row) => bucketStart(Number(row.created_at)))
  const starts = new Set(rowStarts)
  if (window) {
    for (
      let bucket = dayjs.unix(bucketStart(window.start));
      bucket.unix() <= window.end;
      bucket = bucket.add(1, granularity)
    ) {
      starts.add(bucket.unix())
    }
  }

  let ordered = [...starts].sort((a, b) => a - b)
  const last = ordered.at(-1) ?? first
  if (!window && ordered.length < minimumPoints) {
    const padded = Array.from({ length: minimumPoints }, (_, i) =>
      dayjs
        .unix(last)
        .subtract(minimumPoints - 1 - i, granularity)
        .unix()
    )
    // Keep sparse observations outside the short padded window.
    if (ordered.every((start) => padded.includes(start))) ordered = padded
  }

  const labels = new Map<number, string>()
  const seen = new Set<string>()
  const repeated = new Set<string>()
  for (const start of ordered) {
    const label = formatChartTime(start, granularity)
    if (seen.has(label)) repeated.add(label)
    seen.add(label)
    labels.set(start, label)
  }
  for (const [start, label] of labels) {
    if (!repeated.has(label)) continue
    const date = dayjs.unix(start)
    labels.set(
      start,
      granularity === 'hour'
        ? date.format('YYYY-MM-DD HH:mm Z')
        : date.format('YYYY-') + label
    )
  }
  const now = Date.now() / 1000
  return {
    times: [...labels.values()],
    rowLabels: rowStarts.map(
      (start) => labels.get(start) ?? formatChartTime(start, granularity)
    ),
    openPeriod:
      now >= last && now < dayjs.unix(last).add(1, granularity).unix()
        ? labels.get(last)
        : undefined,
  }
}

/**
 * Decimals for the ticks of a money axis whose largest value is `maxUsd`:
 * every tick takes the same count, enough to tell the smallest step apart
 * (two for cents, up to six for fractions of a cent, none past 100).
 */
export function moneyTickDecimals(maxUsd: number): number {
  if (!(maxUsd > 0)) return 2
  if (maxUsd >= 100) return 0
  return Math.min(6, Math.max(2, Math.ceil(-Math.log10(maxUsd)) + 1))
}

/**
 * The axes of a spend chart over time, ticked in the display currency.
 * `quotaPerValue` turns an axis value into raw quota: the quota per unit
 * for a chart drawn in USD, 1 for one drawn in raw quota.
 */
function moneyAxes(maxUsd: number, quotaPerValue: number) {
  const decimals = moneyTickDecimals(maxUsd)
  return [
    { orient: 'bottom', type: 'band' },
    {
      orient: 'left',
      type: 'linear',
      label: {
        formatMethod: (value: number) =>
          renderQuotaCompat((Number(value) || 0) * quotaPerValue, decimals),
      },
    },
  ]
}

/**
 * The axes of a chart of request counts: whole-number ticks only, so a
 * small count never repeats a rounded label such as "1, 1, 1, 0".
 */
function countChartAxes(formatInt: (value: number) => string) {
  return [
    { orient: 'bottom', type: 'band' },
    {
      orient: 'left',
      type: 'linear',
      tick: { noDecimals: true },
      label: { formatMethod: (value: number) => formatInt(value) },
    },
  ]
}

/**
 * Quota as money with a fixed number of decimals, or as a plain count in
 * token mode. A non-zero amount that would round to zero reads as less than
 * the smallest step ("<$0.01"), never as that step itself.
 */
export function renderQuotaCompat(rawQuota: number, digits = 4): string {
  const { config, meta } = getCurrencyDisplay()
  if (meta.kind === 'tokens') return rawQuota.toLocaleString()
  const usd = rawQuota / config.quotaPerUnit
  const rate = 'exchangeRate' in meta ? meta.exchangeRate : 1
  const symbol = 'symbol' in meta ? meta.symbol : '$'
  const value = usd * rate
  const fixed = value.toFixed(digits)
  if (Number.parseFloat(fixed) === 0 && rawQuota > 0 && value > 0) {
    return `<${symbol}${Math.pow(10, -digits).toFixed(digits)}`
  }
  return symbol + fixed
}

export function formatCallShare(
  count: number,
  total: number,
  locale?: Intl.LocalesArgument
) {
  const percent = total > 0 ? (count / total) * 100 : 0
  if (percent > 0 && percent < 0.01) return `<${formatPercent(0.01, locale)}`
  return formatPercent(percent, locale)
}

/**
 * Process and aggregate chart data. With a `window` (Unix seconds), the time
 * axis holds every bucket from its start to its end, empty ones included,
 * so a fixed period such as the overview's last 24 hours keeps its shape.
 */
export function processChartData(
  data: QuotaDataItem[],
  timeGranularity: TimeGranularity = 'day',
  t?: TFunction,
  chartCornerRadius?: number,
  colors: DashboardChartColors = UNTHEMED_CHART_COLORS,
  window?: { start: number; end: number },
  locale?: Intl.LocalesArgument
): ProcessedChartData {
  const tt: TFunction = t ?? ((x) => x)
  let otherLabel = tt('Other')
  const look = dashboardChartLook(colors)

  const formatInt = (value: number) =>
    Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(value)
  const formatQuotaValue = (value: number) => renderQuotaCompat(value, 4)
  const formatQuotaTotal = (value: number) => renderQuotaCompat(value, 2)

  const formatBreakdown = (
    items: TooltipLineItem[],
    limit = items.length,
    active?: string
  ) => {
    const total =
      items.length === 1
        ? Number(items[0].value)
        : Number(items[0]?.datum?.TimeSum) ||
          items.reduce((sum, item) => sum + Number(item.value), 0)
    const sorted = items
      .filter((item) => !active || Number(item.value) !== 0)
      .sort((a, b) => {
        if (a.key === b.key) return 0
        if (a.key === active || b.key === otherLabel) return -1
        if (b.key === active || a.key === otherLabel) return 1
        return Number(b.value) - Number(a.value)
      })
    const visible = sorted.slice(0, limit)
    if (sorted.length > limit) {
      visible.push({
        key: otherLabel,
        value: sorted
          .slice(limit)
          .reduce((sum, item) => sum + Number(item.value), 0),
        hasShape: true,
        shapeType: 'square',
        shapeFill: look.other,
        shapeStroke: look.other,
        shapeSize: 8,
      })
    }
    const emphasis = { fontWeight: 700, fill: 'var(--chart-1-text)' }
    const normal = { fontWeight: 'inherit', fill: 'inherit' }
    return [
      { key: tt('Total:'), value: formatQuotaValue(total) },
      ...visible.map((item) => ({
        ...item,
        datum: { ...item.datum, rawQuota: Number(item.value) },
        value: formatQuotaValue(Number(item.value)),
        keyStyle: {
          ...(item.key === active ? emphasis : normal),
          multiLine: true,
        },
        valueStyle: item.key === active ? emphasis : normal,
      })),
    ]
  }

  if (!data || data.length === 0) {
    return {
      spec_pie: {
        type: 'pie',
        data: [{ id: 'id0', values: [] }],
        outerRadius: 0.8,
        innerRadius: 0.5,
        padAngle: 0.6,
        valueField: 'Count',
        categoryField: 'Model',
        legends: { visible: false },
        label: { visible: false },
        tooltip: {
          mark: {
            content: [],
          },
        },
      },
      spec_line: {
        type: 'bar',
        data: [{ id: 'barData', values: [] }],
        xField: 'Time',
        yField: 'Usage',
        seriesField: 'Model',
        stack: true,
        legends: { visible: true, selectMode: 'single' },
      },
      spec_area: {
        type: 'area',
        data: [{ id: 'areaData', values: [] }],
        xField: 'Time',
        yField: 'Usage',
        seriesField: 'Model',
        stack: true,
        legends: { visible: true, selectMode: 'single' },
      },
      spec_model_line: {
        type: 'area',
        data: [{ id: 'lineData', values: [] }],
        xField: 'Time',
        yField: 'Count',
        seriesField: 'Model',
        legends: { visible: true, selectMode: 'single' },
      },
      spec_rank_bar: {
        type: 'bar',
        data: [{ id: 'rankData', values: [] }],
        xField: 'Model',
        yField: 'Count',
        seriesField: 'Model',
        legends: { visible: false },
      },
      modelCalls: { total: 0, all: [], slices: [] },
      totalQuotaDisplay: formatQuotaTotal(0),
    }
  }

  const { config } = getCurrencyDisplay()
  const quotaPerUnit = config.quotaPerUnit

  // Aggregate all metrics by time and model
  const timeModelMap = new Map<
    string,
    Map<string, { quota: number; count: number; tokens: number }>
  >()
  const modelTotalsMap = new Map<
    string,
    { quota: number; count: number; tokens: number }
  >()
  const {
    times: chartTimes,
    rowLabels,
    openPeriod,
  } = chartTimeline(data, timeGranularity, MAX_CHART_TREND_POINTS, window)

  data.forEach((item, index) => {
    const timeKey = rowLabels[index]
    const model = item.model_name || 'Unknown'
    const quota = Number(item.quota) || 0
    const count = Number(item.count) || 0
    const tokens = Number(item.token_used) || 0

    // Aggregate by time and model
    let modelMap = timeModelMap.get(timeKey)
    if (!modelMap) {
      modelMap = new Map()
      timeModelMap.set(timeKey, modelMap)
    }
    const existing = modelMap.get(model) || { quota: 0, count: 0, tokens: 0 }
    modelMap.set(model, {
      quota: existing.quota + quota,
      count: existing.count + count,
      tokens: existing.tokens + tokens,
    })

    // Calculate totals
    const totalExisting = modelTotalsMap.get(model) || {
      quota: 0,
      count: 0,
      tokens: 0,
    }
    modelTotalsMap.set(model, {
      quota: totalExisting.quota + quota,
      count: totalExisting.count + count,
      tokens: totalExisting.tokens + tokens,
    })
  })

  const allModels = [...modelTotalsMap.keys()]
  const sortedModels = [...allModels].sort()
  // The model that spent the most leads in the accent; the rest step down
  // through the neutral in rank order.
  const modelColorDomain = [...modelTotalsMap.entries()]
    .sort(
      ([nameA, a], [nameB, b]) =>
        b.quota - a.quota || nameA.localeCompare(nameB)
    )
    .map(([model]) => model)
  const modelRank = new Map(modelColorDomain.map((model, i) => [model, i]))
  for (let i = 2; modelTotalsMap.has(otherLabel); i++) {
    otherLabel = `${tt('Other')} (${i})`
  }
  const modelColor = look.colorFor(modelColorDomain, otherLabel)

  const isInProgress = (datum: Record<string, unknown>) =>
    openPeriod !== undefined && datum?.Time === openPeriod
  const periodTitle = {
    value: (datum: Record<string, unknown>) =>
      isInProgress(datum)
        ? `${String(datum.Time)} · ${tt('still counting')}`
        : String(datum?.Time ?? ''),
  }

  const totalTimes = [...modelTotalsMap.values()].reduce(
    (sum, x) => sum + (Number(x.count) || 0),
    0
  )
  const totalQuotaRaw = [...modelTotalsMap.values()].reduce(
    (sum, x) => sum + (Number(x.quota) || 0),
    0
  )

  const rankedCalls = [...modelTotalsMap.entries()]
    .map(([Model, stats]) => ({ Model, Count: stats.count }))
    .sort((a, b) => b.Count - a.Count || a.Model.localeCompare(b.Model))
  const calls = rankedCalls.filter((item) => item.Count > 0)
  const sliceLimit = 6
  const leaders = calls.slice(
    0,
    calls.length > sliceLimit ? sliceLimit - 1 : sliceLimit
  )
  const leaderNames = new Set(leaders.map((item) => item.Model))
  const pieColor = look.colorFor(
    modelColorDomain.filter((name) => leaderNames.has(name)),
    otherLabel
  )
  const slices = leaders.map((item) => ({
    ...item,
    color: pieColor.range?.[pieColor.domain.indexOf(item.Model)],
  }))
  if (calls.length > sliceLimit) {
    slices.push({
      Model: otherLabel,
      Count: calls
        .slice(slices.length)
        .reduce((sum, item) => sum + item.Count, 0),
      color: look.other,
    })
  }

  // Stacked bar: model quota distribution (quota -> USD)
  const lineValues: Array<{
    Time: string
    Model: string
    rawQuota: number
    Usage: number
    TimeSum: number
  }> = []

  chartTimes.forEach((time) => {
    let timeData = sortedModels.map((model) => {
      const stats = timeModelMap.get(time)?.get(model)
      const rawQuota = Number(stats?.quota) || 0
      // Drawn exact: the axis and tooltip round for display, the bar must
      // not, or a fraction of a cent would stand at zero.
      return {
        Time: time,
        Model: model,
        rawQuota,
        Usage: rawQuota / quotaPerUnit,
        TimeSum: 0,
      }
    })

    const timeSum = timeData.reduce((sum, item) => sum + item.rawQuota, 0)
    // Stack in overall rank so the leader sits on the baseline in every bar.
    timeData.sort(
      (a, b) => (modelRank.get(a.Model) ?? 0) - (modelRank.get(b.Model) ?? 0)
    )
    timeData = timeData.map((item) => ({ ...item, TimeSum: timeSum }))
    lineValues.push(...timeData)
  })

  const periodBreakdown = {
    title: periodTitle,
    content: [
      {
        key: (datum: Record<string, unknown>) => datum?.Model,
        value: (datum: Record<string, unknown>) => Number(datum?.rawQuota) || 0,
      },
    ],
  }
  const modelTooltip = {
    className: 'dashboard-model-tooltip',
    style: { keyLabel: { spacing: 12, multiLine: true } },
  }
  const segmentBreakdown = (
    items: TooltipLineItem[],
    _data?: unknown,
    params?: TooltipParams
  ) => {
    const datum = items[0]?.datum
    const chart = params?.chart?.getOption().globalInstance
    if (chart?.getLegendSelectedDataByIndex().length === 1) {
      return formatBreakdown(items, 6, String(datum?.Model))
    }
    const period = timeModelMap.get(String(datum?.Time))
    if (!period) return []
    const rows = Array.from(period, ([model, stats]) => ({
      key: model,
      value: stats.quota,
      datum,
      hasShape: true,
      shapeType: 'square',
      shapeSize: 8,
      shapeFill:
        modelColor.range?.[modelRank.get(model) ?? 0] ?? colors.neutral,
    }))
    return formatBreakdown(rows, 6, String(datum?.Model))
  }

  // Area chart: top models by quota + "Other" bucket (too many series = unreadable)
  const MAX_AREA_MODELS = 15
  const rankedQuotaModels = [...modelTotalsMap.entries()]
    .map(([model, stats]) => ({
      Model: model,
      Quota: Number(stats.quota) || 0,
    }))
    .sort((a, b) => b.Quota - a.Quota)
  const topAreaModels = new Set(
    rankedQuotaModels.slice(0, MAX_AREA_MODELS).map((m) => m.Model)
  )

  const areaValues: typeof lineValues = []
  chartTimes.forEach((time) => {
    const buckets = new Map<string, number>()
    const modelMap = timeModelMap.get(time)
    let timeSum = 0
    sortedModels.forEach((model) => {
      const stats = modelMap?.get(model)
      const rawQuota = Number(stats?.quota) || 0
      timeSum += rawQuota
      const key = topAreaModels.has(model) ? model : otherLabel
      buckets.set(key, (buckets.get(key) ?? 0) + rawQuota)
    })
    for (const [model, rawQuota] of buckets) {
      areaValues.push({
        Time: time,
        Model: model,
        rawQuota,
        Usage: rawQuota / quotaPerUnit,
        TimeSum: timeSum,
      })
    }
  })

  // Line chart: model call trend (top models + "Other" bucket)
  const MAX_TREND_MODELS = 20
  const topTrendModels = rankedCalls
    .slice(0, MAX_TREND_MODELS)
    .map((item) => item.Model)
  const otherTrendModels = rankedCalls
    .slice(MAX_TREND_MODELS)
    .map((item) => item.Model)

  const modelLineValues: Array<{
    Time: string
    Model: string
    Count: number
  }> = []
  chartTimes.forEach((time) => {
    const timeData = topTrendModels.map((model) => {
      const stats = timeModelMap.get(time)?.get(model)
      return {
        Time: time,
        Model: model,
        Count: Number(stats?.count) || 0,
      }
    })
    if (otherTrendModels.length > 0) {
      const otherCount = otherTrendModels.reduce((sum, model) => {
        const stats = timeModelMap.get(time)?.get(model)
        return sum + (Number(stats?.count) || 0)
      }, 0)
      timeData.push({
        Time: time,
        Model: otherLabel,
        Count: otherCount,
      })
    }
    modelLineValues.push(...timeData)
  })

  // Rank bar: model call count ranking (top 20 + "Other" bucket)
  const MAX_RANK_MODELS = 20
  let rankValues = rankedCalls
  if (rankedCalls.length > MAX_RANK_MODELS) {
    const topModels = rankedCalls.slice(0, MAX_RANK_MODELS)
    const otherCount = rankedCalls
      .slice(MAX_RANK_MODELS)
      .reduce((sum, item) => sum + item.Count, 0)
    rankValues = [...topModels, { Model: otherLabel, Count: otherCount }]
  }

  const maxOf = (values: number[]) => values.reduce((a, b) => Math.max(a, b), 0)
  const stackedAxes = moneyAxes(
    maxOf(lineValues.map((row) => row.TimeSum)) / quotaPerUnit,
    quotaPerUnit
  )
  const areaAxes = moneyAxes(
    maxOf(areaValues.map((row) => row.rawQuota)) / quotaPerUnit,
    quotaPerUnit
  )
  const countAxes = countChartAxes(formatInt)

  return {
    modelCalls: { total: totalTimes, all: calls, slices },
    spec_pie: {
      type: 'pie',
      data: [{ id: 'id0', values: slices }],
      outerRadius: 0.9,
      innerRadius: 0.63,
      padAngle: slices.length > 1 ? 0.8 : 0,
      valueField: 'Count',
      categoryField: 'Model',
      pie: {
        style: { cornerRadius: Math.min(chartCornerRadius ?? 0, 4) },
        state: {
          hover: {
            ...look.focusStates('fill').highlight,
            outerRadius: 0.94,
            stroke: colors.text,
            lineWidth: 1,
          },
          hover_reverse: look.focusStates('fill').blur,
          selected: { outerRadius: 0.94, stroke: colors.text, lineWidth: 1 },
        },
      },
      legends: { visible: false },
      label: { visible: false },
      color: pieColor,
      tooltip: {
        ...modelTooltip,
        mark: {
          title: { visible: false },
          content: [
            {
              key: (datum: Record<string, unknown>) => datum?.Model,
              value: (datum: Record<string, unknown>) => {
                const count = Number(datum?.Count) || 0
                return `${formatNumber(count, locale)} · ${formatCallShare(count, totalTimes, locale)}`
              },
            },
          ],
        },
      },
      background: { fill: 'transparent' },
      animation: true,
    },
    spec_line: {
      type: 'bar',
      data: [{ id: 'barData', values: lineValues }],
      xField: 'Time',
      yField: 'Usage',
      seriesField: 'Model',
      stack: true,
      legends: { visible: true, selectMode: 'single' },
      color: modelColor,
      axes: stackedAxes,
      ...look.bandCrosshair,
      ...look.legendHighlight,
      bar: {
        style: {
          ...look.separator,
          texture: (datum: Record<string, unknown>) =>
            isInProgress(datum) ? 'bias-rl' : undefined,
          textureColor: colors.surface || undefined,
          textureSize: 6,
          texturePadding: 0,
        },
        state: {
          hover: { stroke: colors.text, lineWidth: 1 },
          ...look.focusStates('fill'),
        },
      },
      tooltip: {
        ...modelTooltip,
        updateElement: periodTooltip(
          undefined,
          'rawQuota',
          formatQuotaValue,
          tt('Remaining series')
        ),
        mark: { ...periodBreakdown, updateContent: segmentBreakdown },
        dimension: {
          ...periodBreakdown,
          updateContent: (items: TooltipLineItem[]) =>
            formatBreakdown(items, 15),
        },
      },
      background: { fill: 'transparent' },
      animation: true,
    },
    spec_area: {
      type: 'common',
      data: [{ id: 'areaData', values: areaValues }],
      series: trendSeries(
        'Model',
        'Usage',
        modelColorDomain[0],
        openPeriod,
        look
      ),
      legends: { visible: true, selectMode: 'single' },
      color: modelColor,
      axes: areaAxes,
      ...look.lineCrosshair,
      ...look.legendHighlight,
      tooltip: {
        updateElement: periodTooltip(
          'Model',
          'rawQuota',
          formatQuotaValue,
          tt('Remaining series')
        ),
        ...modelTooltip,
        mark: { visible: false },
        dimension: {
          ...periodBreakdown,
          updateContent: (items: TooltipLineItem[]) => formatBreakdown(items),
        },
      },
      background: { fill: 'transparent' },
      animation: true,
    },
    spec_model_line: {
      type: 'common',
      data: [{ id: 'lineData', values: modelLineValues }],
      series: trendSeries(
        'Model',
        'Count',
        modelColorDomain[0],
        openPeriod,
        look
      ),
      legends: { visible: true, selectMode: 'single' },
      color: modelColor,
      axes: countAxes,
      ...look.lineCrosshair,
      ...look.legendHighlight,
      tooltip: {
        updateElement: periodTooltip(
          'Model',
          'Count',
          formatInt,
          tt('Remaining series')
        ),
        ...modelTooltip,
        // The breakdown of the period under the pointer, not one segment.
        mark: { visible: false },
        dimension: {
          title: periodTitle,
          content: [
            {
              key: (datum: Record<string, unknown>) => datum?.Model,
              value: (datum: Record<string, unknown>) =>
                Number(datum?.Count) || 0,
            },
          ],
          updateContent: (
            array: Array<{
              key: string
              value: string | number
            }>
          ) => {
            const modelItems = array.filter((item) => item.key !== otherLabel)
            const otherItems = array.filter((item) => item.key === otherLabel)
            modelItems.sort(
              (a, b) => (Number(b.value) || 0) - (Number(a.value) || 0)
            )
            array = [...modelItems, ...otherItems]

            let sum = 0
            for (let i = 0; i < array.length; i++) {
              const v = Number(array[i].value) || 0
              sum += v
              array[i].value = formatInt(v)
            }
            array.unshift({
              key: tt('Total:'),
              value: formatInt(sum),
            })
            return array
          },
        },
      },
      background: { fill: 'transparent' },
      animation: true,
    },
    spec_rank_bar: {
      type: 'bar',
      data: [{ id: 'rankData', values: rankValues }],
      xField: 'Model',
      yField: 'Count',
      seriesField: 'Model',
      // The axis names every bar, so a legend would only repeat it.
      legends: { visible: false },
      barMaxWidth: 48,
      color: modelColor,
      axes: countChartAxes(formatInt),
      ...look.bandCrosshair,
      bar: {
        state: {
          hover: { stroke: colors.text, lineWidth: 1 },
        },
      },
      tooltip: {
        ...modelTooltip,
        mark: {
          title: { visible: false },
          content: [
            {
              key: (datum: Record<string, unknown>) => datum?.Model,
              value: (datum: Record<string, unknown>) =>
                formatInt(Number(datum?.Count) || 0),
            },
          ],
        },
      },
      background: { fill: 'transparent' },
      animation: true,
    },
    totalQuotaDisplay: formatQuotaTotal(totalQuotaRaw),
  }
}

export function processUserChartData(
  data: QuotaDataItem[],
  timeGranularity: TimeGranularity = 'day',
  t?: TFunction,
  limit = 10,
  colors: DashboardChartColors = UNTHEMED_CHART_COLORS
): ProcessedUserChartData {
  const tt: TFunction = t ?? ((x) => x)
  const { config } = getCurrencyDisplay()
  const quotaPerUnit = config.quotaPerUnit
  const look = dashboardChartLook(colors)

  const formatVal = (raw: number) => renderQuotaCompat(raw, 2)

  const emptyResult: ProcessedUserChartData = {
    rankedUserCount: 0,
    spec_user_rank: {
      type: 'bar',
      data: [{ id: 'userRankData', values: [] }],
      xField: 'rawQuota',
      yField: 'User',
      seriesField: 'User',
      direction: 'horizontal',
      legends: { visible: false },
      background: { fill: 'transparent' },
    },
    spec_user_trend: {
      type: 'area',
      data: [{ id: 'userTrendData', values: [] }],
      xField: 'Time',
      yField: 'rawQuota',
      seriesField: 'User',
      legends: { visible: true, selectMode: 'single' },
      point: { visible: false },
      background: { fill: 'transparent' },
    },
    totalQuotaDisplay: formatVal(0),
  }

  if (!data || data.length === 0) return emptyResult

  const userQuotaTotal = new Map<string, number>()
  data.forEach((item) => {
    const username = item.username || 'unknown'
    const prev = userQuotaTotal.get(username) || 0
    userQuotaTotal.set(username, prev + (Number(item.quota) || 0))
  })

  const sorted = [...userQuotaTotal.entries()].sort((a, b) => b[1] - a[1])
  const topUsers = sorted.slice(0, limit).map(([u]) => u)
  const topUserSet = new Set(topUsers)
  const totalQuota = sorted.slice(0, limit).reduce((s, [, q]) => s + q, 0)

  const rankValues = sorted.slice(0, limit).map(([username, quota]) => ({
    User: username,
    rawQuota: quota,
  }))
  // The widest formatted value can be a small amount such as "<$0.01".
  // Reserve space for the label and gap even when a bar fills the axis.
  const labelWidth =
    Math.max(
      ...rankValues.map(({ rawQuota }) => formatVal(rawQuota).length),
      0
    ) *
      8 +
    12

  // The user who spent the most leads in the accent; the rest step down
  // through the neutral in rank order.
  const userColors = accentSeriesColors(
    colors.series[0] ?? '',
    colors.neutral,
    topUsers.length
  )
  const userColor =
    userColors.length > 0
      ? {
          color: {
            specified: Object.fromEntries(
              topUsers.map((user, index) => [user, userColors[index]])
            ),
          },
        }
      : {}

  const timeUserMap = new Map<string, Map<string, number>>()
  const {
    times: sortedTimePoints,
    rowLabels,
    openPeriod,
  } = chartTimeline(data, timeGranularity, 0)

  data.forEach((item, index) => {
    const timeKey = rowLabels[index]
    const user = item.username || 'unknown'
    if (!topUserSet.has(user)) return
    let map = timeUserMap.get(timeKey)
    if (!map) {
      map = new Map()
      timeUserMap.set(timeKey, map)
    }
    map.set(user, (map.get(user) || 0) + (Number(item.quota) || 0))
  })

  const trendValues: Array<{
    Time: string
    User: string
    rawQuota: number
  }> = []

  sortedTimePoints.forEach((time) => {
    topUsers.forEach((user) => {
      const q = timeUserMap.get(time)?.get(user) || 0
      trendValues.push({
        Time: time,
        User: user,
        rawQuota: q,
      })
    })
  })

  return {
    rankedUserCount: rankValues.length,
    spec_user_rank: {
      type: 'bar',
      data: [{ id: 'userRankData', values: rankValues }],
      xField: 'rawQuota',
      yField: 'User',
      seriesField: 'User',
      direction: 'horizontal',
      // A short ranking keeps bars of a readable thickness.
      barMaxWidth: 28,
      padding: { top: 20, bottom: 20, left: 20, right: labelWidth },
      legends: { visible: false },
      bar: {
        state: { hover: { stroke: colors.text, lineWidth: 1 } },
      },
      label: {
        visible: true,
        position: 'outside',
        offset: 6,
        formatMethod: (value: number) => formatVal(value),
        style: { fontSize: 11, fill: colors.text || undefined, lineWidth: 0 },
        // VChart otherwise moves the longest bar's label back inside it.
        overlap: {
          padding: { top: 0, bottom: 0, left: 0, right: labelWidth },
          strategy: [],
          clampForce: false,
          hideOnHit: true,
          avoidBaseMark: true,
        },
      },
      axes: [
        { orient: 'left', type: 'band' },
        { orient: 'bottom', type: 'linear', visible: false },
      ],
      tooltip: {
        mark: {
          content: [
            {
              key: (datum: Record<string, unknown>) => datum?.User,
              value: (datum: Record<string, unknown>) =>
                formatVal(Number(datum?.rawQuota) || 0),
            },
          ],
          updateContent: (
            array: Array<{
              key: string
              value: string | number
              datum?: Record<string, unknown>
            }>
          ) => {
            for (let i = 0; i < array.length; i++) {
              const rawQuota = array[i].datum?.rawQuota
              const value =
                rawQuota === undefined ? array[i].value : Number(rawQuota)
              array[i].value = formatVal(Number(value) || 0)
            }
            return array
          },
        },
      },
      ...userColor,
      background: { fill: 'transparent' },
      animation: true,
    },
    spec_user_trend: {
      type: 'common',
      data: [{ id: 'userTrendData', values: trendValues }],
      series: trendSeries('User', 'rawQuota', topUsers[0], openPeriod, look),
      legends: { visible: true, selectMode: 'single' },
      axes: moneyAxes(
        trendValues.reduce((max, row) => Math.max(max, row.rawQuota), 0) /
          quotaPerUnit,
        1
      ),
      ...look.lineCrosshair,
      ...look.legendHighlight,
      tooltip: {
        className: 'dashboard-model-tooltip',
        updateElement: periodTooltip(
          'User',
          'rawQuota',
          formatVal,
          tt('Remaining series')
        ),
        // The breakdown of the period under the pointer, not one segment.
        mark: { visible: false },
        dimension: {
          content: [
            {
              key: (datum: Record<string, unknown>) => datum?.User,
              value: (datum: Record<string, unknown>) =>
                Number(datum?.rawQuota) || 0,
            },
          ],
          updateContent: (
            array: Array<{
              key: string
              value: string | number
            }>
          ) => {
            array.sort(
              (a, b) => (Number(b.value) || 0) - (Number(a.value) || 0)
            )
            let sum = 0
            for (let i = 0; i < array.length; i++) {
              const v = Number(array[i].value) || 0
              sum += v
              array[i].value = formatVal(v)
            }
            array.unshift({
              key: tt('Total:'),
              value: formatVal(sum),
            })
            return array
          },
        },
      },
      ...userColor,
      background: { fill: 'transparent' },
      animation: true,
    },
    totalQuotaDisplay: formatVal(totalQuota),
  }
}
