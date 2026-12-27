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
import { ChartPieIcon } from '@phosphor-icons/react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { ChartViewport } from '@/features/dashboard/components/ui/chart-viewport'
import { formatModelShare } from '@/features/dashboard/lib/charts'
import { uniqueSeriesLabel } from '@/features/dashboard/lib/text'
import { toIntlLocale } from '@/i18n/languages'
import { formatPercent } from '@/lib/format'
import {
  chartSeriesColors,
  entitySeriesSlots,
  useChartTheme,
} from '@/lib/use-chart-theme'
import { VChart } from '@/lib/vchart'

import { rankingDateFormatter, formatTokens } from '../lib/format'
import { rankingPeriodChart } from '../lib/ranking-period-chart'
import type { RankingPeriod, VendorRanking, VendorShareSeries } from '../types'
import { UNKNOWN_VENDOR, VendorLink } from './entity-links'
import { RankingChartHeader, RankingHistory } from './ranking-chart-header'

const PERIOD_DESCRIPTIONS: Record<RankingPeriod, string> = {
  today: 'Token share by model author across the last 24 hours',
  week: 'Token share by model author across the last 7 days',
  month: 'Token share by model author across the last 30 days',
  year: 'Token share by model author across the past year',
}

// The backend's name for the aggregated remainder of small vendors.
const TOP_VENDORS = 5

const MAX_VENDORS_IN_LIST = 12

type MarketShareSectionProps = {
  history: VendorShareSeries
  rows: VendorRanking[]
  period: RankingPeriod
}

/**
 * Combined "Market Share" card: a 100%-stacked bar chart showing each
 * vendor's slice of total token volume, paired below with a two-column
 * vendor list.
 */
export function MarketShareSection(props: MarketShareSectionProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { resolvedTheme, themeName, themeReady, colors } = useChartTheme()

  const remainder =
    props.history.vendors.find((row) => row.remainder)?.name ??
    props.history.vendors[TOP_VENDORS]?.name
  // A vendor keeps one colour across periods and ranks, so the chart and the
  // list below share one key; the aggregated remainder stays neutral.
  const colourMap = useMemo(() => {
    const names = props.history.vendors
      .map((vendor) => vendor.name)
      .filter((name) => name !== remainder)
    const slots = entitySeriesSlots(names, colors.series.length)
    const palette = chartSeriesColors(
      colors.series,
      colors.series.length * 2 + 1,
      colors.other
    )
    return {
      ...Object.fromEntries(
        names.map((name, index) => [name, palette[slots[index]]])
      ),
      ...(remainder && { [remainder]: colors.other }),
    }
  }, [props.history, colors, remainder])

  const orderedPoints = useMemo(() => {
    const order = new Map(
      props.history.vendors.map((v, idx) => [v.name, idx] as const)
    )
    const dates = rankingDateFormatter(props.period, locale)
    return props.history.points
      .map((point) => ({ ...point, label: dates.format(new Date(point.ts)) }))
      .sort((a, b) => {
        const tsCmp = a.ts.localeCompare(b.ts)
        if (tsCmp !== 0) return tsCmp
        return (order.get(a.vendor) ?? 999) - (order.get(b.vendor) ?? 999)
      })
  }, [props.history, props.period, locale])

  const spec = useMemo(() => {
    if (orderedPoints.length === 0) return null
    // The server's placeholders, in the reader's words, as in the list.
    const dates = rankingDateFormatter(props.period, locale)
    const vendorNames = new Set(
      props.history.vendors.map((vendor) => vendor.name)
    )
    const otherLabel = uniqueSeriesLabel(t('Other'), vendorNames)
    const vendorName = (datum: Record<string, unknown>) => {
      const name = String(datum?.vendor ?? '')
      if (name === remainder) return otherLabel
      if (name === UNKNOWN_VENDOR) return t('Unknown')
      return name
    }
    return {
      type: 'bar' as const,
      data: [{ id: 'vendor-share', values: orderedPoints }],
      xField: 'ts',
      yField: 'share',
      seriesField: 'vendor',
      stack: true,
      paddingInner: 0.12,
      legends: { visible: false },
      color: { specified: colourMap },
      ...rankingPeriodChart({
        history: { points: orderedPoints },
        locale,
        period: props.period,
        now: Date.now(),
        colors,
        t,
        seriesName: vendorName,
        otherLabel,
        formatRow: (tokens, datum) =>
          `${formatModelShare(Number(datum?.share), 1, locale)} · ${formatTokens(tokens, locale)}`,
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
          min: 0,
          max: 1,
          label: {
            formatMethod: (val: number | string) =>
              formatPercent(Number(val) * 100, locale),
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
  }, [
    colourMap,
    orderedPoints,
    props.history,
    props.period,
    colors,
    t,
    locale,
    remainder,
  ])

  const visible = props.rows.slice(0, MAX_VENDORS_IN_LIST)

  const totalTokens = props.history.vendors.reduce(
    (sum, vendor) => sum + vendor.total,
    0
  )
  return (
    <section className='bg-card min-w-0 overflow-hidden rounded-lg border'>
      <RankingChartHeader
        icon={<ChartPieIcon />}
        title={t('Market Share')}
        description={t(PERIOD_DESCRIPTIONS[props.period])}
        totalTokens={totalTokens}
      />
      <div className='xl:grid xl:grid-cols-[minmax(0,1.5fr)_minmax(18rem,1fr)]'>
        <div className='min-w-0'>
          <RankingHistory label={t('Market share over time')}>
            <ChartViewport
              label={t('Market Share')}
              loading={!themeReady && Boolean(spec)}
              empty={!spec}
              emptyMessage={t('No history data available')}
              className='h-56 sm:h-72 xl:h-full'
            >
              {themeReady && spec && (
                <VChart
                  key={`vendor-share-${resolvedTheme}-${props.period}`}
                  spec={{
                    ...spec,
                    theme: themeName,
                    background: 'transparent',
                  }}
                />
              )}
            </ChartViewport>
          </RankingHistory>
        </div>

        {/* Vendor list block ----------------------------------------------- */}
        <div className='min-w-0 border-t xl:border-t-0 xl:border-l'>
          <header className='px-5 pt-4 pb-2'>
            <h3 className='text-foreground text-ui font-semibold'>
              {t('By model author')}
            </h3>
          </header>
          {visible.length === 0 ? (
            <div className='text-muted-foreground px-5 py-8 text-center text-sm'>
              {t('No vendor data available')}
            </div>
          ) : (
            <div className='px-5 pt-1 pb-4'>
              <VendorList
                rows={visible}
                colourMap={colourMap}
                otherColor={colors.other}
              />
            </div>
          )}
        </div>
      </div>
    </section>
  )
}

function VendorList(props: {
  rows: VendorRanking[]
  otherColor: string
  colourMap: Record<string, string>
}) {
  const { i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  return (
    <ul className='divide-border/70 divide-y'>
      {props.rows.map((vendor) => (
        <li key={vendor.vendor} className='flex items-center gap-2 py-2'>
          <span className='text-muted-foreground w-4 shrink-0 text-right font-mono text-xs tabular-nums'>
            {vendor.rank}.
          </span>
          <span
            aria-hidden
            className='bg-subtle-foreground size-2 shrink-0 rounded-full'
            style={{
              backgroundColor:
                props.colourMap[vendor.vendor] ?? props.otherColor,
            }}
          />
          <VendorLink
            vendor={vendor.vendor}
            className='text-foreground landscape-phone:whitespace-normal! min-w-0 flex-1 text-sm font-medium wrap-anywhere md:truncate'
          >
            {vendor.vendor}
          </VendorLink>
          <div className='shrink-0 text-right'>
            <div className='text-foreground font-mono text-sm font-semibold tabular-nums'>
              {formatModelShare(vendor.share, 1, locale)}
            </div>
            <div className='text-muted-foreground text-2xs font-mono tabular-nums'>
              {formatTokens(vendor.total_tokens, locale)}
            </div>
          </div>
        </li>
      ))}
    </ul>
  )
}
