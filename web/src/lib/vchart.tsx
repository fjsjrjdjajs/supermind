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
import { VChartSimple } from '@visactor/react-vchart'
import {
  VChart as VChartCore,
  type IVChart,
  registerAllMarks,
  registerAnimate,
  registerAreaChart,
  registerBarChart,
  registerCommonChart,
  registerCartesianBandAxis,
  registerCartesianCrossHair,
  registerCartesianLinearAxis,
  registerDiscreteLegend,
  registerDomTooltipHandler,
  registerLabel,
  registerLineChart,
  registerPieChart,
  registerPoptip,
  registerReactAttributePlugin,
  registerSankeyChart,
  registerTooltip,
} from '@visactor/vchart'
import { useEffect, useRef } from 'react'

// The one place that loads VChart. The package's default export and the
// `VChart` component of @visactor/react-vchart register every chart type the
// library has; this registers only what the console draws, so chart pages
// download a smaller chunk. Add a part here before a spec uses it: a chart
// type that is missing throws "init chart fail" when the chart mounts, and a
// missing axis, legend, label, interaction or plugin is left out without any
// error. Unit tests mock this module, so they cannot
// catch either case: open every chart page after changing this list.
for (const register of [
  registerBarChart,
  registerLineChart,
  registerAreaChart,
  registerPieChart,
  registerSankeyChart,
  registerCommonChart,
  registerCartesianBandAxis,
  registerCartesianLinearAxis,
  registerCartesianCrossHair,
  registerDiscreteLegend,
  registerTooltip,
  registerDomTooltipHandler,
  registerLabel,
  // Shows the full text of an axis label cut short by its width.
  registerPoptip,
  registerAllMarks,
  registerAnimate,
  registerReactAttributePlugin,
]) {
  register()
}

export { ThemeManager } from '@visactor/vchart'

/** A VChart chart; takes the props of the react-vchart `VChart` component. */
export function VChart(props: Record<string, unknown>) {
  const chart = useRef<IVChart | null>(null)
  useEffect(() => {
    // The tooltip is attached to the document, and the canvas need not have focus.
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === 'Escape') chart.current?.hideTooltip()
    }
    window.addEventListener('keydown', dismiss)
    return () => window.removeEventListener('keydown', dismiss)
  }, [])
  return <VChartSimple ref={chart} {...props} vchartConstructor={VChartCore} />
}
