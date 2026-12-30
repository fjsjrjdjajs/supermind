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
import type { ITooltipSpec } from '@visactor/vchart'
import dayjs from 'dayjs'

import {
  CHART_POINT_BUDGET,
  MAX_CHART_TREND_POINTS,
} from '@/features/dashboard/constants'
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

import { missingModelLabel, uniqueSeriesLabel } from './text'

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
    /**
     * Mark states for a hovered legend entry: its series takes the accent
     * and the others fade. `paint` names the property the mark draws with.
     */
    focusStates(paint: 'fill' | 'stroke') {
      return {
        selected: accent ? { [paint]: accent } : {},
        selected_reverse:
          paint === 'fill' ? { fillOpacity: 0.25 } : { strokeOpacity: 0.2 },
      }
    },
    colorFor(
      ranked: string[],
      otherLabel?: string
    ): {
      type: 'ordinal'
      domain: string[]
      range?: string[]
      specified?: Record<string, string>
    } {
      return themed
        ? {
            type: 'ordinal',
            domain: ranked,
            range: accentSeriesColors(
              colors.series[0],
              colors.neutral,
              ranked.length
            ),
            ...(otherLabel ? { specified: { [otherLabel]: other } } : {}),
          }
        : { type: 'ordinal', domain: ranked }
    },
    separator: colors.surface ? { stroke: colors.surface, lineWidth: 1 } : {},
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

function chartPeriodTitle(openPeriod: string | undefined, t: TFunction) {
  return {
    value: (datum: Record<string, unknown>) => {
      const label = String(datum?.Time ?? '')
      return openPeriod === label ? `${label} · ${t('still counting')}` : label
    },
  }
}

function trendSeries(
  seriesField: 'Model' | 'User',
  yField: 'Count' | 'rawQuota',
  leader: string | undefined,
  openPeriod: string | undefined,
  look: ReturnType<typeof dashboardChartLook>,
  singlePeriod: boolean
) {
  return [
    {
      type: 'line',
      xField: 'Time',
      yField,
      seriesField,
      stack: false,
      point: {
        visible: singlePeriod,
        style: { size: 8 },
        state: look.focusStates('fill'),
      },
      line: {
        style: {
          curveType: 'linear',
          lineWidth: (datum: Record<string, unknown>) =>
            datum.seriesOnly ||
            datum[seriesField] === (datum.focusModel ?? leader)
              ? 2.5
              : 1.75,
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

type TooltipUpdate = NonNullable<ITooltipSpec['updateElement']>
type TooltipParams = Parameters<TooltipUpdate>[2]

function hoveredTrendSeries(
  params: TooltipParams,
  field: 'Model' | 'User',
  content: NonNullable<Parameters<TooltipUpdate>[1]['content']>
): string[] {
  const datum = Array.isArray(params.datum) ? params.datum[0] : params.datum
  const markName = params.mark?.name
  const series = params.chart?.getAllSeries()[0]
  const direct =
    (markName === 'point' || markName === 'area' || markName === 'line') &&
    typeof datum?.[field] === 'string'
      ? [datum[field]]
      : []
  if (markName === 'point') {
    const value = field === 'User' ? 'rawQuota' : 'Count'
    let level = datum?.[value]
    // Hit areas for adjacent points overlap. The topmost circle is not
    // necessarily the one whose centre the pointer is closest to.
    if (params.event && series?.type === 'line') {
      const y = params.event.viewY - series.getRegion().getLayoutStartPoint().y
      let nearest = Infinity
      for (const row of content) {
        if (row.datum?.[value] == null) continue
        const center = series.dataToPositionY(row.datum)
        if (center == null) continue
        const distance = Math.abs(center - y)
        if (distance < nearest) {
          nearest = distance
          level = row.datum[value]
        }
      }
    }
    if (level == null) return direct
    const names = content
      .filter((row) => row.datum?.[value] === level)
      .map((row) => String(row.key))
    return names.length ? names : direct
  }
  if (!params.event || (series?.type !== 'line' && series?.type !== 'area')) {
    return direct
  }

  const marks = series.getMarkInName(series.type)?.getGraphics()
  const points = marks?.[0]?.context?.data
  if (!marks || !points || points.length < 2) return direct
  const offset = series.getRegion().getLayoutStartPoint()
  const x = params.event.viewX - offset.x
  const y = params.event.viewY - offset.y
  const start = series.dataToPositionX(points[0])
  const end = series.dataToPositionX(points.at(-1) ?? points[0])
  if (start == null || end == null || end <= start) return []
  if (x < start - 1 || x > end + 1) return []
  const cursor =
    ((Math.min(end, Math.max(x, start)) - start) * (points.length - 1)) /
    (end - start)
  const left = Math.min(points.length - 2, Math.floor(cursor))
  const fraction = cursor - left
  let nearest = Infinity
  let hitOffset = 0
  const focused: string[] = []
  for (const mark of marks) {
    const a = mark.context?.data?.[left]
    const b = mark.context?.data?.[left + 1]
    if (!a || !b) continue
    if (
      series.type === 'area' &&
      (1 - fraction) * a.rawQuota + fraction * b.rawQuota <= 0
    ) {
      continue
    }
    const first = series.dataToPositionY(a)
    const last = series.dataToPositionY(b)
    if (first == null || last == null) continue
    const delta = y - (first + (last - first) * fraction)
    if (delta < (series.type === 'area' ? 0 : -1.5)) continue
    const distance = Math.abs(delta)
    if (distance < nearest - 0.001) {
      nearest = distance
      hitOffset = delta
      focused.length = 0
      focused.push(a[field])
    } else if (Math.abs(distance - nearest) <= 0.001) {
      nearest = Math.min(nearest, distance)
      // Coincident lines share the same signed offset. Two different lines
      // equally far above and below the pointer do not share a hit.
      if (
        series.type === 'line' &&
        focused.length &&
        Math.abs(delta - hitOffset) < 1e-9
      ) {
        focused.push(a[field])
      } else {
        focused.length = 0
      }
    }
  }
  return focused
}

// VChart caches the original rows while the pointer stays in one period.
// Always pick the active row from that full set before fitting the tooltip.
export function periodTooltip(
  focus:
    | 'Model'
    | 'User'
    | ((params: TooltipParams) => string | undefined)
    | undefined,
  measure: 'rawQuota' | 'Count' | 'tokens' | 'share',
  format: (value: number) => string,
  remainder: string,
  maxRows = 6,
  moreOnLine?: (count: number) => string
): TooltipUpdate {
  let previous: string[] = []
  let limit = maxRows
  return (element, spec, params) => {
    if (!spec.content?.length || !spec.data || !params.tooltipSpec) return
    let active: string[] = []
    if (typeof focus === 'function') {
      const name = focus(params)
      if (name !== undefined) active.push(name)
    } else if (focus) {
      active = hoveredTrendSeries(params, focus, spec.content)
    }
    if (
      params.changePositionOnly &&
      previous.length === active.length &&
      active.every((name, i) => previous[i] === name)
    ) {
      return
    }
    if (!params.changePositionOnly) limit = maxRows
    const clipped = () =>
      element?.clientHeight > 0 &&
      element.scrollHeight > element.clientHeight + 1
    if (
      !previous.length &&
      !active.length &&
      spec.content.length <= limit + 1 &&
      !clipped()
    ) {
      return
    }
    previous = active

    const [total, ...entries] = spec.content
    const names = new Set(active)
    const matched: typeof entries = []
    const others: typeof entries = []
    for (const row of entries) {
      if (names.has(String(row.key))) matched.push(row)
      else if (entries.length <= limit || Number(row.datum?.[measure]) !== 0) {
        others.push(row)
      }
    }
    const rows = [...matched, ...others]
    if (clipped()) {
      limit = Math.max(
        1,
        Math.min(
          limit,
          Math.floor(
            (rows.length * element.clientHeight) / element.scrollHeight
          ) - 2
        )
      )
    }
    const styled = rows.slice(0, limit).map((row, i) => {
      if (!focus) return row
      const style =
        i < matched.length
          ? { fontWeight: 700, fill: 'var(--chart-1-text)' }
          : {
              fontWeight: active.length ? 400 : 'inherit',
              fill: 'inherit',
            }
      return {
        ...row,
        keyStyle: { multiLine: true, ...row.keyStyle, ...style },
        valueStyle: { ...row.valueStyle, ...style },
      }
    })
    const subtotal = (label: string, hidden: typeof entries) => {
      const key = uniqueSeriesLabel(
        label,
        new Set(rows.map((row) => String(row.key)))
      )
      const sum = hidden.reduce(
        (n, row) => n + Number(row.datum?.[measure] ?? 0),
        0
      )
      return { key, value: format(sum), hasShape: false }
    }
    for (;;) {
      const content = [total, ...styled.slice(0, limit)]
      if (moreOnLine && matched.length > limit && limit > 1) {
        // Reserve a row for the hidden matches. They must not be counted
        // a second time in the remainder of the period.
        const hidden = matched.slice(limit - 1)
        content[limit] = subtotal(moreOnLine(hidden.length), hidden)
        if (others.length) content.push(subtotal(remainder, others))
      } else if (limit < rows.length) {
        content.push(subtotal(remainder, rows.slice(limit)))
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

export type ChartWindow = { start: number; end: number }

// Keep period identity separate from the display label. A local hour can
// occur twice, and MM-DD repeats when a report spans multiple years.
function chartTimeline(
  data: QuotaDataItem[],
  granularity: TimeGranularity,
  minimumPoints: number,
  window?: ChartWindow,
  seriesCount = 1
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

  const now = Date.now() / 1000
  const visibleEnd = window ? Math.min(window.end, now) : undefined
  const futureWeekEnds = new Map<number, number>()
  const rowStarts = data.map((row) => {
    const time = Number(row.created_at)
    const start = bucketStart(time)
    if (
      granularity === 'week' &&
      visibleEnd !== undefined &&
      time > visibleEnd
    ) {
      futureWeekEnds.set(
        start,
        Math.max(time, futureWeekEnds.get(start) ?? time)
      )
    }
    return start
  })
  const starts = new Set(rowStarts)
  let sparse = false
  if (window && visibleEnd !== undefined && window.start <= visibleEnd) {
    const start = dayjs.unix(bucketStart(window.start))
    const end = dayjs.unix(bucketStart(visibleEnd))
    const buckets = end.diff(start, granularity) + 1
    const maxFilledBuckets = Math.floor(
      CHART_POINT_BUDGET / Math.max(1, seriesCount)
    )
    if (buckets <= maxFilledBuckets) {
      for (
        let bucket = start;
        bucket.unix() <= end.unix();
        bucket = bucket.add(1, granularity)
      ) {
        starts.add(bucket.unix())
      }
    } else {
      sparse = true
      const observedStarts = [...starts].sort((a, b) => a - b)
      starts.add(start.unix())
      starts.add(end.unix())
      for (const observed of observedStarts) {
        if (starts.size >= maxFilledBuckets) break
        if (observed > end.unix()) break
        const bucket = dayjs.unix(observed)
        const before = bucket.subtract(1, granularity).unix()
        const after = bucket.add(1, granularity).unix()
        if (before >= start.unix()) starts.add(before)
        if (starts.size < maxFilledBuckets && after <= end.unix()) {
          starts.add(after)
        }
      }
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
    const date = dayjs.unix(start)
    const weekEnd = futureWeekEnds.get(start) ?? visibleEnd
    const label =
      granularity === 'week' &&
      weekEnd !== undefined &&
      date.add(6, 'day').unix() > weekEnd
        ? `${date.format('MM-DD')} - ${dayjs.unix(weekEnd).format('MM-DD')}`
        : formatChartTime(start, granularity)
    if (seen.has(label)) repeated.add(label)
    seen.add(label)
    labels.set(start, label)
  }
  let previous: number | undefined
  for (const [start, label] of labels) {
    if (!repeated.has(label) && !sparse) continue
    const date = dayjs.unix(start)
    const fullLabel =
      granularity === 'hour' && repeated.has(label)
        ? date.format('YYYY-MM-DD HH:mm Z')
        : `${date.format('YYYY')}-${label}`
    const afterGap =
      sparse &&
      previous !== undefined &&
      start > dayjs.unix(previous).add(1, granularity).unix()
    labels.set(start, afterGap ? `… ${fullLabel}` : fullLabel)
    previous = start
  }
  const currentBucket = bucketStart(now)
  return {
    times: [...labels.values()],
    rowLabels: rowStarts.map(
      (start) => labels.get(start) ?? formatChartTime(start, granularity)
    ),
    openPeriod:
      now >= currentBucket &&
      (!window ||
        (now >= window.start &&
          dayjs.unix(now).startOf('day').unix() <= window.end))
        ? labels.get(currentBucket)
        : undefined,
  }
}

/**
 * A tick can be finer than the smallest charge, e.g. $0.0000005 on
 * a scale ending at $0.000002. Extra digits apply only to the axis.
 */
export function moneyTickDecimals(maxUsd: number): number {
  if (!(maxUsd > 0)) return 2
  if (maxUsd >= 100) return 0
  return Math.min(12, Math.max(2, Math.ceil(-Math.log10(maxUsd)) + 1))
}

function periodAxis(periodCount: number, compact = false) {
  // With only two periods, sampling can discard the first date before
  // the chart checks whether the labels actually overlap.
  const pair = periodCount === 2
  return {
    orient: 'bottom',
    type: 'band',
    sampling: !pair,
    label: {
      lastVisible: true,
      flush: true,
      autoHide: true,
      autoHideMethod: 'greedy',
      autoHideSeparation: 8,
      ...((compact || pair) && { style: { fontSize: 11 } }),
    },
  }
}

/**
 * The axes of a spend chart over time, ticked in the display currency.
 * `quotaPerValue` turns an axis value into raw quota: the quota per unit
 * for a chart drawn in USD, 1 for one drawn in raw quota.
 */
export function moneyAxes(
  maxUsd: number,
  quotaPerValue: number,
  periodCount: number,
  locale?: Intl.LocalesArgument
) {
  const { meta } = getCurrencyDisplay()
  const decimals = moneyTickDecimals(
    maxUsd * (meta.kind === 'tokens' ? meta.quotaPerUnit : meta.exchangeRate)
  )
  const formatTick = chartQuotaFormatter(
    Math.min(6, decimals),
    locale,
    decimals
  )
  // Sub-micro ticks need room for the last distinguishing digit without
  // squeezing the two end dates together on a small phone.
  const compact = decimals > 6 && meta.kind !== 'tokens'
  return [
    periodAxis(periodCount, compact),
    {
      orient: 'left',
      type: 'linear',
      ...(compact && { maxWidth: '40%' }),
      label: {
        ...(compact && { style: { fontSize: 11 } }),
        formatMethod: (value: number) =>
          formatTick((Number(value) || 0) * quotaPerValue),
      },
    },
  ]
}

/**
 * The axes of a chart of request counts: whole-number ticks only, so a
 * small count never repeats a rounded label such as "1, 1, 1, 0".
 */
function countChartAxes(
  formatInt: (value: number) => string,
  periodCount: number
) {
  return [
    periodAxis(periodCount),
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
function chartQuotaFormatter(
  digits: number,
  locale?: Intl.LocalesArgument,
  maxDigits = digits
) {
  const { config, meta } = getCurrencyDisplay()
  if (meta.kind === 'tokens') {
    return (value: number) => formatNumber(value, locale)
  }
  const formatter = new Intl.NumberFormat(locale, {
    ...(meta.kind === 'currency' && {
      style: 'currency',
      currency: meta.currencyCode,
      currencyDisplay: 'narrowSymbol',
    }),
    minimumFractionDigits: digits,
    maximumFractionDigits: maxDigits,
  })
  const prefix = meta.kind === 'custom' ? `${meta.symbol} ` : ''
  const step = 10 ** -maxDigits
  return (rawQuota: number) => {
    const value = (rawQuota / config.quotaPerUnit) * meta.exchangeRate
    if (value > 0 && value < step / 2) {
      return `<${prefix}${formatter.format(step)}`
    }
    return `${prefix}${formatter.format(value)}`
  }
}

export function formatChartSpend(
  rawQuota: number,
  locale?: Intl.LocalesArgument
) {
  return chartQuotaFormatter(0, locale, 6)(rawQuota)
}

export function renderQuotaCompat(
  rawQuota: number,
  digits = 4,
  locale?: Intl.LocalesArgument
): string {
  return chartQuotaFormatter(digits, locale)(rawQuota)
}

export function formatModelShare(
  count: number,
  total: number,
  locale?: Intl.LocalesArgument
) {
  const percent = total > 0 ? (count / total) * 100 : 0
  if (percent > 0 && percent < 0.01) return `<${formatPercent(0.01, locale)}`
  if (percent >= 99.995 && count < total) {
    return `>${formatPercent(99.99, locale)}`
  }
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
  const look = dashboardChartLook(colors)

  const formatInt = (value: number) => formatNumber(value, locale)
  const formatQuotaValue = chartQuotaFormatter(4, locale, 6)

  const formatBreakdown = (items: TooltipLineItem[], active?: string) => {
    const total =
      items.length === 1
        ? Number(items[0].value)
        : Number(items[0]?.datum?.TimeSum) ||
          items.reduce((sum, item) => sum + Number(item.value), 0)
    const visible = items
      .filter((item) => !active || Number(item.value) !== 0)
      .sort((a, b) => {
        if (a.key === b.key) return 0
        if (a.key === active) return -1
        if (b.key === active) return 1
        return Number(b.value) - Number(a.value)
      })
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
        legends: { visible: false },
      },
      spec_area: {
        type: 'area',
        data: [{ id: 'areaData', values: [] }],
        xField: 'Time',
        yField: 'Usage',
        seriesField: 'Model',
        stack: true,
        legends: { visible: false },
      },
      spec_model_line: {
        type: 'area',
        data: [{ id: 'lineData', values: [] }],
        xField: 'Time',
        yField: 'Count',
        seriesField: 'Model',
        legends: { visible: false },
      },
      modelCalls: { total: 0, shares: [], ranking: [] },
      totalQuotaDisplay: formatChartSpend(0, locale),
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
  const unnamed = missingModelLabel(data, tt('Unknown model'))
  const {
    times: chartTimes,
    rowLabels,
    openPeriod,
  } = chartTimeline(
    data,
    timeGranularity,
    MAX_CHART_TREND_POINTS,
    window,
    window ? new Set(data.map((row) => row.model_name || unnamed)).size : 1
  )

  data.forEach((item, index) => {
    const timeKey = rowLabels[index]
    const model = item.model_name || unnamed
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

  const rankModels = (metric: 'quota' | 'count') => {
    const ranked = [...modelTotalsMap.entries()].sort(
      ([nameA, a], [nameB, b]) =>
        b[metric] - a[metric] || nameA.localeCompare(nameB)
    )
    const color = look.colorFor(ranked.map(([model]) => model))
    const first = ranked[0]
    const leader = first && first[1][metric] > 0 ? first[0] : undefined
    if (leader === undefined) color.range?.fill(colors.neutral)
    return { ranked, color, leader }
  }
  const { color: modelColor, leader: spendLeader } = rankModels('quota')
  const modelColorDomain = modelColor.domain
  const modelRank = new Map(modelColorDomain.map((model, i) => [model, i]))

  const isInProgress = (datum: Record<string, unknown>) =>
    openPeriod !== undefined && datum?.Time === openPeriod
  const periodTitle = chartPeriodTitle(openPeriod, tt)

  const totalTimes = [...modelTotalsMap.values()].reduce(
    (sum, x) => sum + (Number(x.count) || 0),
    0
  )
  const totalQuotaRaw = [...modelTotalsMap.values()].reduce(
    (sum, x) => sum + (Number(x.quota) || 0),
    0
  )

  const { ranked, color: callColor, leader: callLeader } = rankModels('count')
  const rankedCalls = ranked.map(([Model, stats], rank) => ({
    Model,
    Count: stats.count,
    color: callColor.range?.[rank],
  }))
  const calls = rankedCalls.filter((item) => item.Count > 0)

  const lineValues = chartTimes.flatMap((Time) => {
    const period = timeModelMap.get(Time)
    let TimeSum = 0
    if (period) {
      for (const stats of period.values()) TimeSum += stats.quota
    }
    return modelColorDomain.map((Model) => {
      const rawQuota = period?.get(Model)?.quota ?? 0
      return { Time, Model, rawQuota, Usage: rawQuota / quotaPerUnit, TimeSum }
    })
  })

  const modelLineValues = chartTimes.flatMap((Time) =>
    rankedCalls.map(({ Model }) => ({
      Time,
      Model,
      Count: timeModelMap.get(Time)?.get(Model)?.count ?? 0,
    }))
  )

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
    trigger: ['hover', 'click'],
    className: 'dashboard-model-tooltip',
    style: { keyLabel: { spacing: 12, multiLine: true } },
  }
  const segmentBreakdown = (items: TooltipLineItem[]) => {
    const datum = items[0]?.datum
    if (datum?.seriesOnly === true) {
      return formatBreakdown(items, String(datum.Model))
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
        model === datum?.focusModel
          ? colors.series[0]
          : (modelColor.range?.[modelRank.get(model) ?? 0] ?? colors.neutral),
    }))
    return formatBreakdown(
      datum?.excludedModel
        ? rows.filter((row) => row.key !== datum.excludedModel)
        : rows,
      String(datum?.Model)
    )
  }

  const maxOf = (values: number[]) => values.reduce((a, b) => Math.max(a, b), 0)
  const stackedAxes = moneyAxes(
    maxOf(lineValues.map((row) => row.TimeSum)) / quotaPerUnit,
    quotaPerUnit,
    chartTimes.length,
    locale
  )
  const countAxes = countChartAxes(formatInt, chartTimes.length)
  const spendBars = {
    type: 'bar',
    data: [{ id: 'barData', values: lineValues }],
    xField: 'Time',
    yField: 'Usage',
    seriesField: 'Model',
    stack: true,
    legends: { visible: false },
    color: modelColor,
    axes: stackedAxes,
    ...look.bandCrosshair,
    bar: {
      style: {
        // A 1px outline on both sides hides narrow hourly bars. Only
        // draw the boundary between neighbouring layers of a stack.
        ...(colors.surface && {
          stroke: [colors.surface, false, false, false],
          lineWidth: 1,
        }),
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
        updateContent: (items: TooltipLineItem[]) => formatBreakdown(items),
      },
    },
    background: { fill: 'transparent' },
    animation: true,
  }

  return {
    modelCalls: { total: totalTimes, shares: calls, ranking: rankedCalls },
    spec_pie: {
      type: 'pie',
      data: [{ id: 'id0', values: calls }],
      outerRadius: 0.9,
      innerRadius: 0.63,
      padAngle: calls.length > 1 ? Math.min(0.8, 24 / calls.length) : 0,
      valueField: 'Count',
      categoryField: 'Model',
      pie: {
        style: {
          cornerRadius: Math.min(
            chartCornerRadius ?? 0,
            4,
            36 / Math.max(calls.length, 1)
          ),
        },
        state: {
          hover: {
            ...look.focusStates('fill').selected,
            outerRadius: 0.94,
            stroke: colors.text,
            lineWidth: 1,
          },
          hover_reverse: look.focusStates('fill').selected_reverse,
          selected: { outerRadius: 0.94, stroke: colors.text, lineWidth: 1 },
        },
      },
      legends: { visible: false },
      label: { visible: false },
      color: callColor,
      tooltip: {
        ...modelTooltip,
        mark: {
          title: { visible: false },
          content: [
            {
              key: (datum: Record<string, unknown>) => datum?.Model,
              value: (datum: Record<string, unknown>) => {
                const count = Number(datum?.Count) || 0
                return `${formatNumber(count, locale)} · ${formatModelShare(count, totalTimes, locale)}`
              },
            },
          ],
        },
      },
      background: { fill: 'transparent' },
      animation: true,
    },
    spec_line: spendBars,
    spec_area:
      chartTimes.length === 1
        ? spendBars
        : {
            type: 'area',
            data: [{ id: 'areaData', values: lineValues }],
            xField: 'Time',
            yField: 'Usage',
            seriesField: 'Model',
            stack: true,
            point: { visible: false },
            area: {
              style: {
                curveType: 'linear',
                fillOpacity: (datum: Record<string, unknown>) =>
                  datum.seriesOnly ||
                  datum.Model === (datum.focusModel ?? spendLeader)
                    ? 0.55
                    : 0.85,
              },
              state: look.focusStates('fill'),
            },
            line: {
              style: {
                curveType: 'linear',
                lineWidth: (datum: Record<string, unknown>) => {
                  if (
                    datum.seriesOnly ||
                    datum.Model === modelColorDomain.at(-1)
                  ) {
                    return 1.5
                  }
                  return datum.Model === (datum.focusModel ?? spendLeader)
                    ? 1.25
                    : 0.45
                },
                stroke: (datum: Record<string, unknown>) => {
                  if (
                    datum.seriesOnly ||
                    datum.Model === (datum.focusModel ?? spendLeader)
                  ) {
                    return colors.series[0]
                  }
                  return datum.Model === modelColorDomain.at(-1)
                    ? colors.neutral
                    : colors.surface
                },
                lineDash: (datum: Record<string, unknown>) =>
                  isInProgress(datum) &&
                  (datum.seriesOnly || datum.Model === modelColorDomain.at(-1))
                    ? [4, 4]
                    : [0],
              },
              state: look.focusStates('stroke'),
            },
            legends: { visible: false },
            color: modelColor,
            axes: stackedAxes,
            ...look.lineCrosshair,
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
                updateContent: (items: TooltipLineItem[]) =>
                  formatBreakdown(items),
              },
            },
            background: { fill: 'transparent' },
            // Animated stack changes can retain the dashed outline from the
            // previous filter alongside the new band's points.
            animation: false,
          },
    spec_model_line: {
      type: 'common',
      data: [{ id: 'lineData', values: modelLineValues }],
      series: trendSeries(
        'Model',
        'Count',
        callLeader,
        openPeriod,
        look,
        chartTimes.length === 1
      ),
      legends: { visible: false },
      color: callColor,
      axes: countAxes,
      ...look.lineCrosshair,
      tooltip: {
        updateElement: periodTooltip(
          'Model',
          'Count',
          formatInt,
          tt('Remaining series'),
          6,
          (count) => `${tt('More on this line')} (${formatInt(count)})`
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
            array = [...array].sort((a, b) => Number(b.value) - Number(a.value))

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
    totalQuotaDisplay: formatChartSpend(totalQuotaRaw, locale),
  }
}

export function processUserChartData(
  data: QuotaDataItem[],
  timeGranularity: TimeGranularity = 'day',
  t?: TFunction,
  limit = 10,
  colors: DashboardChartColors = UNTHEMED_CHART_COLORS,
  window?: ChartWindow,
  locale?: Intl.LocalesArgument
): ProcessedUserChartData {
  const tt: TFunction = t ?? ((x) => x)
  const { config } = getCurrencyDisplay()
  const quotaPerUnit = config.quotaPerUnit
  const look = dashboardChartLook(colors)

  const formatVal = (amount: number) => formatChartSpend(amount, locale)

  const emptyResult: ProcessedUserChartData = {
    rankedUsers: [],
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
      legends: { visible: false },
      point: { visible: false },
      background: { fill: 'transparent' },
    },
    totalQuotaDisplay: formatVal(0),
  }

  if (!data || data.length === 0) return emptyResult

  const knownNames = new Set(data.map((row) => row.username))
  const namesById = new Map<number, string>()
  for (const row of data) {
    if (row.user_id && row.username) namesById.set(row.user_id, row.username)
  }
  const usernames = data.map((item) => {
    if (item.username) return item.username
    const id = item.user_id ?? 0
    const existing = namesById.get(id)
    if (existing) return existing
    const label = tt('Unknown user')
    const name = uniqueSeriesLabel(
      id > 0 ? `${label} #${id}` : label,
      knownNames
    )
    knownNames.add(name)
    namesById.set(id, name)
    return name
  })
  const userQuotaTotal = new Map<string, number>()
  data.forEach((item, index) => {
    const username = usernames[index]
    const prev = userQuotaTotal.get(username) || 0
    userQuotaTotal.set(username, prev + (Number(item.quota) || 0))
  })

  const sorted = [...userQuotaTotal.entries()].sort(
    ([a, x], [b, y]) => y - x || a.localeCompare(b)
  )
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
  if (totalQuota === 0) userColors.fill(colors.neutral)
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
  } = chartTimeline(data, timeGranularity, 0, window, topUsers.length)

  data.forEach((item, index) => {
    const timeKey = rowLabels[index]
    const user = usernames[index]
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
    rankedUsers: rankValues,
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
      series: trendSeries(
        'User',
        'rawQuota',
        totalQuota > 0 ? topUsers[0] : undefined,
        openPeriod,
        look,
        sortedTimePoints.length === 1
      ),
      legends: { visible: false },
      axes: moneyAxes(
        trendValues.reduce((max, row) => Math.max(max, row.rawQuota), 0) /
          quotaPerUnit,
        1,
        sortedTimePoints.length,
        locale
      ),
      ...look.lineCrosshair,
      tooltip: {
        className: 'dashboard-model-tooltip',
        updateElement: periodTooltip(
          'User',
          'rawQuota',
          formatVal,
          tt('Remaining series'),
          6,
          (count) =>
            `${tt('More on this line')} (${formatNumber(count, locale)})`
        ),
        // The breakdown of the period under the pointer, not one segment.
        mark: { visible: false },
        dimension: {
          title: chartPeriodTitle(openPeriod, tt),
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
