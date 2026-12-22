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
import type { ITheme } from '@visactor/vchart'
import { useEffect, useState } from 'react'

import { useTheme } from '@/context/theme-provider'
import { resolveThemeColor } from '@/lib/theme-color'

/** Colours a chart draws with, resolved from the design tokens for canvas. */
export type ChartColors = {
  /** The eight series colours, in slot order (`--chart-1` … `--chart-8`). */
  series: string[]
  /** Neutral for an aggregated remainder such as "Other". */
  other: string
  /** Neutral the context series step down from (`accentSeriesColors`). */
  neutral: string
  text: string
  axis: string
  grid: string
  /** The panel a chart sits on; outlines points so they read on any series. */
  surface: string
  success: string
  warning: string
  danger: string
}

const SERIES_SLOTS = 8

const EMPTY_CHART_COLORS: ChartColors = {
  series: [],
  other: '',
  neutral: '',
  text: '',
  axis: '',
  grid: '',
  surface: '',
  success: '',
  warning: '',
  danger: '',
}

let themeManagerPromise: Promise<
  (typeof import('@/lib/vchart'))['ThemeManager']
> | null = null

/**
 * Colours for `count` series. The hues are used once at full strength and
 * once at half strength; a series past both tiers takes `rest`, the neutral
 * colour, so no two series ever share one.
 */
export function chartSeriesColors(
  series: readonly string[],
  count: number,
  rest: string
): string[] {
  if (series.length === 0) return []
  return Array.from({ length: count }, (_, index) => {
    const color = series[index % series.length]
    const tier = Math.floor(index / series.length)
    if (tier === 0) return color
    return tier === 1 ? withAlpha(color, 0.5) : rest
  })
}

/**
 * Strengths of the neutral for the context series, strongest first. Each
 * step stays apart from its neighbours on the card in both themes; past the
 * last step they repeat, and the chart's tooltip names every series.
 */
const NEUTRAL_STEPS = [0.62, 0.44, 0.3, 0.2]

/**
 * Colours for `count` series ranked by size in the accent scheme: the
 * leader takes `accent` and the rest step down through `neutral`, so one
 * series carries the story and the others read as context.
 */
export function accentSeriesColors(
  accent: string,
  neutral: string,
  count: number
): string[] {
  if (!accent) return []
  return Array.from({ length: count }, (_, index) =>
    index === 0
      ? accent
      : withAlpha(neutral, NEUTRAL_STEPS[(index - 1) % NEUTRAL_STEPS.length])
  )
}

export function withAlpha(color: string, alpha: number): string {
  const channels = color
    .match(/^rgba?\(([^)]+)\)$/)?.[1]
    .split(',')
    .slice(0, 3)
    .map((channel) => channel.trim())
  return channels?.length === 3
    ? `rgba(${channels.join(', ')}, ${alpha})`
    : color
}

/**
 * The index into `chartSeriesColors` for each name. A name's own text picks
 * its slot, so it keeps one colour whatever its rank; a name whose slot is
 * taken moves to the next free one, in the order given. Names past both
 * tiers share the first neutral index, `slots * 2`.
 */
export function entitySeriesSlots(
  names: readonly string[],
  slots: number
): number[] {
  const capacity = slots * 2
  const taken = new Set<number>()
  return names.map((name) => {
    if (taken.size >= capacity) return capacity
    let hash = 0
    for (const character of name) {
      hash = (hash * 31 + (character.codePointAt(0) ?? 0)) >>> 0
    }
    let slot = hash % slots
    while (taken.has(slot)) slot = (slot + 1) % capacity
    taken.add(slot)
    return slot
  })
}

function readChartColors(): ChartColors {
  const read = (variable: string) => resolveThemeColor(variable) ?? ''
  return {
    series: Array.from({ length: SERIES_SLOTS }, (_, index) =>
      read(`--chart-${index + 1}`)
    ),
    other: read('--subtle-foreground'),
    neutral: read('--muted-foreground'),
    text: read('--foreground'),
    axis: read('--chart-axis'),
    grid: read('--chart-grid'),
    surface: read('--card'),
    success: read('--success'),
    warning: read('--warning'),
    danger: read('--destructive'),
  }
}

function buildChartTheme(colors: ChartColors): Partial<ITheme> {
  const read = (variable: string) => resolveThemeColor(variable) ?? ''
  const muted = read('--muted-foreground')
  const border = read('--border-strong')
  const popover = read('--popover')
  return {
    background: 'transparent',
    fontFamily: getComputedStyle(document.body).fontFamily || undefined,
    colorScheme: {
      default: {
        dataScheme: [
          { maxDomainLength: SERIES_SLOTS, scheme: colors.series },
          {
            scheme: chartSeriesColors(
              colors.series,
              SERIES_SLOTS * 2,
              colors.other
            ),
          },
        ],
        palette: {
          bandColor: colors.series[0],
          backgroundColor: colors.surface,
          borderColor: border,
          shadowColor: 'rgba(0, 0, 0, 0)',
          hoverBackgroundColor: read('--accent'),
          sliderRailColor: colors.grid,
          sliderHandleColor: colors.surface,
          sliderTrackColor: colors.series[0],
          popupBackgroundColor: popover,
          primaryFontColor: colors.text,
          secondaryFontColor: muted,
          tertiaryFontColor: colors.axis,
          axisLabelFontColor: colors.axis,
          disableFontColor: colors.axis,
          axisMarkerFontColor: colors.surface,
          axisGridColor: colors.grid,
          axisDomainColor: border,
          dataZoomHandleStrokeColor: muted,
          dataZoomChartColor: colors.grid,
          playerControllerColor: colors.series[0],
          scrollBarSliderColor: border,
          axisMarkerBackgroundColor: colors.text,
          markLabelBackgroundColor: popover,
          markLineStrokeColor: muted,
          dangerColor: colors.danger,
          warningColor: colors.warning,
          successColor: colors.success,
          infoColor: read('--info'),
          discreteLegendPagerTextColor: muted,
          discreteLegendPagerHandlerColor: muted,
          discreteLegendPagerHandlerDisableColor: colors.axis,
          emptyCircleColor: colors.grid,
          linearProgressTrackColor: colors.grid,
        },
      },
    },
  }
}

/**
 * Lazy-load VChart's `ThemeManager`, register a theme built from the design
 * tokens of the resolved app theme and make it current. Returns the resolved
 * colours for specs that set a colour themselves, and a flag consumers use to
 * defer rendering until the theme is ready.
 */
export function useChartTheme() {
  const { resolvedTheme } = useTheme()
  const [ready, setReady] = useState<{
    theme: string
    colors: ChartColors
  } | null>(null)

  useEffect(() => {
    let cancelled = false
    const updateTheme = async () => {
      if (!themeManagerPromise) {
        themeManagerPromise = import('@/lib/vchart').then((m) => m.ThemeManager)
      }
      // The theme provider puts the light/dark class on <html> in an effect
      // that runs after this one; awaiting here reads the tokens after it.
      const ThemeManager = await themeManagerPromise
      if (cancelled) return
      const colors = readChartColors()
      const name = `supermind-${resolvedTheme}`
      ThemeManager.registerTheme(name, buildChartTheme(colors))
      ThemeManager.setCurrentTheme(name)
      setReady({ theme: resolvedTheme, colors })
    }
    updateTheme()
    return () => {
      cancelled = true
    }
  }, [resolvedTheme])

  const theme = ready?.theme ?? resolvedTheme
  return {
    resolvedTheme: theme,
    /** The registered VChart theme a spec names to draw with these colours. */
    themeName: `supermind-${theme}`,
    themeReady: ready !== null,
    colors: ready?.colors ?? EMPTY_CHART_COLORS,
  }
}
