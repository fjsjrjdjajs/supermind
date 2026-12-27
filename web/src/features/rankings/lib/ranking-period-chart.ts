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
  periodTooltip,
  type DashboardChartColors,
} from '@/features/dashboard/lib/charts'

import type { RankingPeriod } from '../types'
import { formatTokens } from './format'

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

/** Length of one bar of each period (`rankingPeriodConfig` in `service/rankings.go`). */
const BUCKET_MS: Record<RankingPeriod, number> = {
  today: HOUR_MS,
  week: DAY_MS,
  month: DAY_MS,
  year: 7 * DAY_MS,
}

/**
 * The timestamp of the period that holds `now`, if the data reaches it:
 * that bar is still filling up, so it is drawn hatched and named so.
 */
export function openBucketTimestamp(
  history: { points: Array<{ ts: string; label: string }> },
  period: RankingPeriod,
  now: number
): string | undefined {
  const last = history.points.reduce<(typeof history.points)[number] | null>(
    (latest, point) => (!latest || point.ts > latest.ts ? point : latest),
    null
  )
  if (!last) return undefined
  const start = Date.parse(last.ts)
  if (!Number.isFinite(start)) return undefined
  return start <= now && now < start + BUCKET_MS[period] ? last.ts : undefined
}

type Datum = Record<string, unknown>
type Row = { key: string; value: string | number; datum?: Datum }

export function rankingPeriodChart(options: {
  history: { points: Array<{ ts: string; label: string }> }
  period: RankingPeriod
  now: number
  colors: DashboardChartColors
  t: TFunction
  locale?: string
  seriesName: (datum: Datum) => string
  otherLabel?: string
  seriesTexture?: (datum: Datum) => 'circle' | 'vertical-line' | undefined
  formatRow?: (tokens: number, datum?: Datum) => string
}) {
  const { colors, t, seriesName } = options
  const tokensText = (value: number) => formatTokens(value, options.locale)
  const look = dashboardChartLook(colors)
  const openTs = openBucketTimestamp(
    options.history,
    options.period,
    options.now
  )
  const isOpen = (datum: Datum) => openTs !== undefined && datum?.ts === openTs
  const otherLabel = options.otherLabel ?? t('Other')
  return {
    ...look.bandCrosshair,
    barMaxWidth: 96,
    bar: {
      style: {
        ...look.separator,
        texture: (datum: Datum) =>
          isOpen(datum) ? 'bias-rl' : options.seriesTexture?.(datum),
        textureColor: colors.surface || undefined,
        textureSize: 6,
        texturePadding: (datum: Datum) =>
          isOpen(datum) || !options.seriesTexture?.(datum) ? 0 : 2,
      },
      state: {
        hover: { stroke: colors.text, lineWidth: 1 },
        ...look.focusStates('fill'),
      },
    },
    tooltip: {
      className: 'dashboard-model-tooltip',
      style: { keyLabel: { spacing: 12, multiLine: true } },
      mark: { visible: false },
      updateElement: periodTooltip(
        (params) => {
          if (params.mark?.name !== 'bar' || !params.datum) return
          return seriesName(params.datum)
        },
        'tokens',
        tokensText,
        t('Remaining series'),
        Infinity
      ),
      dimension: {
        title: {
          value: (datum: Datum) =>
            isOpen(datum)
              ? `${String(datum.label)} · ${t('still counting')}`
              : String(datum?.label ?? ''),
        },
        content: [
          {
            key: seriesName,
            value: (datum: Datum) => Number(datum?.tokens) || 0,
          },
        ],
        updateContent: (rows: Row[]) => {
          const total = rows.reduce((sum, row) => sum + Number(row.value), 0)
          const sorted = [...rows].sort(
            (a, b) =>
              Number(a.key === otherLabel) - Number(b.key === otherLabel) ||
              Number(b.value) - Number(a.value)
          )
          return [
            { key: t('Total:'), value: tokensText(total) },
            ...sorted.map((row) => ({
              ...row,
              value: (options.formatRow ?? tokensText)(
                Number(row.value),
                row.datum
              ),
            })),
          ]
        },
      },
    },
  }
}
