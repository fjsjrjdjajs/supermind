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
import type { TFunction } from 'i18next'

import {
  dashboardChartLook,
  type DashboardChartColors,
} from '@/features/dashboard/lib/charts'
import { uniqueSeriesLabel } from '@/features/dashboard/lib/text'
import { withAlpha } from '@/lib/use-chart-theme'

import type { ModelHistorySeries, RankingPeriod } from '../types'
import { formatTokens, rankingDateFormatter } from './format'
import { rankingPeriodChart } from './ranking-period-chart'

/** The server's name for the models past the top ten, added together. */
const TOP_MODELS = 10

type ChartPoint = {
  ts: string
  label: string
  model: string
  tokens: number
}

/**
 * The VChart spec of the "Top Models" chart: tokens by model over the
 * period, stacked with the largest model at the bottom. It ranks models, so
 * it follows the dashboard's accent scheme (web/AGENTS.md §3.10): the
 * leader takes the accent, the rest step down through the neutral, the
 * remainder past the top ten is the faintest.
 */
export function buildModelHistorySpec(options: {
  history: ModelHistorySeries
  period: RankingPeriod
  colors: DashboardChartColors
  t: TFunction
  locale?: string
  now: number
}) {
  const { history, colors, t } = options
  if (history.points.length === 0) return null

  const remainder =
    history.models.find((row) => row.remainder)?.name ??
    history.models[TOP_MODELS]?.name
  const dates = rankingDateFormatter(options.period, options.locale)
  const otherLabel = uniqueSeriesLabel(
    t('Other'),
    new Set(history.models.map((model) => model.name))
  )
  const displayName = (model: string) =>
    model === remainder ? otherLabel : model
  const look = dashboardChartLook(colors)

  // The server lists the top models by total, largest first, then the
  // remainder; the stacks keep that order from the bottom up.
  const ranked = history.models
    .filter((model) => model.name !== remainder)
    .map((model) => model.name)
  const order = new Map(
    history.models.map((model, index) => [displayName(model.name), index])
  )
  const values: ChartPoint[] = history.points
    .map((point) => ({
      ts: point.ts,
      label: dates.format(new Date(point.ts)),
      model: displayName(point.model),
      tokens: point.tokens,
    }))
    .sort(
      (a, b) =>
        a.ts.localeCompare(b.ts) ||
        (order.get(a.model) ?? Number.MAX_SAFE_INTEGER) -
          (order.get(b.model) ?? Number.MAX_SAFE_INTEGER)
    )

  const color = look.colorFor(ranked, remainder ? otherLabel : undefined)
  if (color.range && ranked.length > 5) {
    // The full top ten needs more than the four standard context shades.
    color.range = ranked.map((_, index) => {
      if (index === 0) return colors.series[0]
      const tier = Math.floor((index - 1) / 3)
      const shade = (index - 1) % 3
      return withAlpha(colors.neutral, 0.84 - shade * 0.23 - tier * 0.025)
    })
  }
  return {
    type: 'bar' as const,
    data: [{ id: 'models-history', values }],
    xField: 'ts',
    yField: 'tokens',
    seriesField: 'model',
    stack: true,
    color,
    legends: { visible: false },
    ...rankingPeriodChart({
      ...options,
      history: { points: values },
      seriesName: (datum) => String(datum?.model ?? ''),
      otherLabel,
      seriesTexture: (datum) => {
        const name = String(datum?.model ?? '')
        const rank = order.get(name) ?? 0
        if (ranked.length <= 5 || name === otherLabel || rank < 4) {
          return undefined
        }
        return rank < 7 ? 'circle' : 'vertical-line'
      },
    }),
    axes: [
      {
        orient: 'bottom',
        label: {
          formatMethod: (ts: string) => dates.format(new Date(ts)),
          style: { fontSize: 10 },
          autoHide: true,
          autoLimit: true,
        },
        tick: { visible: false },
      },
      {
        orient: 'left',
        label: {
          formatMethod: (val: number | string) =>
            formatTokens(Number(val), options.locale),
          style: { fontSize: 10 },
        },
        grid: {
          visible: true,
          style: { lineDash: [3, 3] },
        },
      },
    ],
    animationAppear: { duration: 500 },
  }
}
