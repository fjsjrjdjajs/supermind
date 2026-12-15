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
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { useChartTheme } from '@/lib/use-chart-theme'
import { VChart } from '@/lib/vchart'

export type RatePoint = { date: string; rate: string }

export default function PlategaRateChart({ points }: { points: RatePoint[] }) {
  const { i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { themeReady, themeName, colors } = useChartTheme()
  const spec = useMemo(() => {
    const day = new Intl.DateTimeFormat(locale, {
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    })
    const price = new Intl.NumberFormat(locale, {
      minimumFractionDigits: 4,
      maximumFractionDigits: 6,
    })
    const values = points.map((p) => ({
      day: day.format(new Date(p.date)),
      price: Number(p.rate),
    }))
    const prices = values.map((v) => v.price)
    const min = Math.min(...prices)
    const max = Math.max(...prices)
    const pad = Math.max((max - min) * 0.15, 0.02)
    const color = colors.series[0]
    return {
      theme: themeName,
      type: 'area',
      animation: false,
      background: 'transparent',
      data: [{ id: 'usd-rub', values }],
      xField: 'day',
      yField: 'price',
      stack: false,
      padding: { left: 2, top: 4, right: 4, bottom: 0 },
      color: [color],
      area: { style: { fillOpacity: 0.11, curveType: 'monotone' } },
      line: { style: { stroke: color, lineWidth: 2.4, curveType: 'monotone' } },
      point: {
        visible: true,
        style: {
          size: (p: { day: string }) => (p.day === values.at(-1)?.day ? 8 : 4),
          stroke: colors.surface,
          lineWidth: 1,
          fill: color,
        },
      },
      axes: [
        {
          orient: 'bottom',
          tick: { visible: false },
          domainLine: { visible: false },
          label: {
            space: 7,
            style: { fontSize: 11 },
            autoRotate: false,
            autoHide: true,
            autoHideSeparation: 15,
          },
        },
        {
          orient: 'left',
          zero: false,
          min: min - pad,
          max: max + pad,
          nice: false,
          tick: { visible: false, tickCount: 4 },
          grid: { visible: true, style: { lineDash: [3, 4] } },
          domainLine: { visible: false },
          label: {
            style: { fontSize: 11 },
            formatMethod: (v: number) => formatNumber(Number(v), locale),
          },
        },
      ],
      crosshair: {
        xField: {
          visible: true,
          line: {
            type: 'line',
            style: { stroke: colors.axis, lineDash: [4, 3] },
          },
        },
      },
      tooltip: {
        mark: { visible: false },
        dimension: {
          title: { value: (d: { day: string }) => d.day },
          content: [
            {
              key: 'USD / RUB',
              value: (d: { price: number }) => `${price.format(d.price)} ₽`,
            },
          ],
        },
      },
    }
  }, [points, colors, themeName, locale])
  return themeReady ? <VChart key={themeName} spec={spec} /> : null
}
