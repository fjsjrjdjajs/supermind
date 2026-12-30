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
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'

import { ThemeProvider, useTheme } from '@/context/theme-provider'

import { ChartHelp } from '../../ui/chart-help'
import { ConsumptionDistributionChart } from '../consumption-distribution-chart'
import { ModelCharts } from '../model-charts'

vi.mock('@/lib/vchart', () => ({
  VChart: ({
    spec,
    onPointerOver,
    onPointerOut,
  }: {
    onPointerOver?: (event: { datum: { Model: string } | undefined }) => void
    onPointerOut?: () => void
    spec: {
      data: Array<{
        values: Array<{ Model: string; Time?: string; rawQuota?: number }>
      }>
      axes?: Array<{ label?: { formatMethod?: (value: number) => string } }>
    }
  }) => (
    <canvas
      onPointerOver={() =>
        onPointerOver?.({ datum: spec.data[0].values.at(-1) })
      }
      onPointerOut={() => onPointerOut?.()}
      data-periods={new Set(spec.data[0].values.map((p) => p.Time)).size}
      data-spend={spec.data[0].values.reduce(
        (sum, p) => sum + (p.rawQuota ?? 0),
        0
      )}
      data-ticks={[0, 0.0005, 0.001, 0.0015, 0.002]
        .map((value) => spec.axes?.[1].label?.formatMethod?.(value))
        .join('|')}
      aria-label={[...new Set(spec.data[0].values.map((p) => p.Model))].join(
        ', '
      )}
    />
  ),
  ThemeManager: { registerTheme: vi.fn(), setCurrentTheme: vi.fn() },
}))

it('makes the full share list searchable by keyboard and keeps the total in view', async () => {
  const user = userEvent.setup()
  const data = Array.from({ length: 45 }, (_, i) => ({
    created_at: 1700000000,
    model_name: `model-${i + 1}-with-a-long-name`,
    count: 45 - i,
    quota: 1,
  }))
  render(<ModelCharts data={data} defaultChartTab='proportion' />)
  const trigger = await screen.findByRole('button', { name: /Show all models/ })
  expect(screen.getByText('model-1-with-a-long-name')).toBeVisible()
  expect(screen.getByText('model-45-with-a-long-name')).toBeInTheDocument()
  expect(screen.getByRole('list', { name: 'Share' }).children).toHaveLength(45)
  expect(screen.queryByText('Other')).toBeNull()
  const sector = screen.getByLabelText(/model-1-with-a-long-name, model-2/, {
    selector: 'canvas',
  })
  await user.hover(sector)
  const last = screen.getByText('model-45-with-a-long-name').closest('li')
  expect(last).toHaveAttribute('aria-current', 'true')
  await user.unhover(sector)
  expect(last).not.toHaveAttribute('aria-current')
  trigger.focus()
  await user.keyboard('{Enter}')
  const dialog = within(await screen.findByRole('dialog'))
  const search = dialog.getByRole('searchbox', { name: 'Search models' })
  expect(dialog.getByText('model-45-with-a-long-name')).toBeInTheDocument()
  await user.type(search, 'MODEL-45')
  expect(dialog.queryByText('model-1-with-a-long-name')).toBeNull()
  expect(dialog.getByText('model-45-with-a-long-name')).toBeVisible()
  expect(dialog.getByText('0.1%')).toBeVisible()
  await user.keyboard('{Escape}')
  expect(trigger).toHaveFocus()
})

it.each([ModelCharts, ConsumptionDistributionChart])(
  'lets a reader isolate a series, choose a different one and restore all with a click or keyboard',
  async (Chart) => {
    const u = userEvent.setup()
    const data = ['first', 'second', 'third'].map((model_name, i) => ({
      model_name,
      created_at: 1700000000,
      count: 3 - i,
      quota: 3000 - i * 500,
    }))
    const view = render(<Chart data={data} />)
    const all = await screen.findByRole('button', { name: 'All models' })
    const second = screen.getByRole('button', { name: 'second' })
    expect(all).toHaveAttribute('aria-pressed', 'true')
    await u.click(second)
    expect(second).toHaveAttribute('aria-pressed', 'true')
    expect(
      screen.getByLabelText('second', { selector: 'canvas' })
    ).toBeInTheDocument()
    await u.click(second)
    expect(all).toHaveAttribute('aria-pressed', 'true')
    expect(
      screen.getByLabelText('first, second, third', { selector: 'canvas' })
    ).toBeInTheDocument()
    await u.click(second)
    const third = screen.getByRole('button', { name: 'third' })
    await u.click(third)
    expect(second).toHaveAttribute('aria-pressed', 'false')
    expect(third).toHaveAttribute('aria-pressed', 'true')
    all.focus()
    await u.keyboard('{Enter}')
    expect(all).toHaveFocus()
    expect(all).toHaveAttribute('aria-pressed', 'true')
    await u.click(third)
    view.rerender(<Chart data={data.slice(0, 2)} />)
    expect(screen.getByRole('button', { name: 'All models' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    expect(
      screen.getByLabelText('first, second', { selector: 'canvas' })
    ).toBeInTheDocument()
  }
)

it('orders the complete ranking by calls and exposes the count of the last model without a tall canvas', async () => {
  const data = Array.from({ length: 42 }, (_, i) => ({
    created_at: 1700000000,
    model_name: `model-${i}`,
    count: i + 1,
    quota: 42 - i,
  }))
  render(<ModelCharts data={data} defaultChartTab='top' />)
  const list = await screen.findByRole('list', { name: 'Ranking' })
  const rows = within(list).getAllByRole('listitem')
  expect(rows).toHaveLength(42)
  expect(rows[0]).toHaveTextContent('model-41')
  expect(within(rows[0]).getByText('42')).toBeInTheDocument()
  expect(rows[41]).toHaveTextContent('model-0')
  expect(within(rows[41]).getByText('1')).toBeInTheDocument()
  expect(list.closest('[role=group]')?.querySelector('canvas')).toBeNull()
})

it('keeps models with zero calls in the ranking without giving them a pie sector', async () => {
  const user = userEvent.setup()
  render(
    <ModelCharts
      data={[
        { created_at: 1700000000, model_name: 'active', count: 1, quota: 1000 },
        { created_at: 1700000000, model_name: 'idle', count: 0, quota: 1800 },
      ]}
      defaultChartTab='top'
    />
  )
  const list = await screen.findByRole('list', { name: 'Ranking' })
  const rows = within(list).getAllByRole('listitem')
  expect(rows).toHaveLength(2)
  expect(rows[1]).toHaveTextContent('idle')
  expect(within(rows[1]).getByText('0')).toBeVisible()
  await user.click(screen.getByRole('tab', { name: 'Share' }))
  const share = within(screen.getByRole('list', { name: 'Share' }))
  expect(share.queryByText('idle')).toBeNull()
  expect(share.getByText('100%')).toBeVisible()
  expect(screen.queryByRole('button', { name: /Show all models/ })).toBeNull()
})

it('only offers the full share list when at least two models have calls', async () => {
  const user = userEvent.setup()
  const data = ['first', 'second'].map((model_name) => ({
    created_at: 1700000000,
    model_name,
    count: 3,
    quota: 1000,
  }))
  const single = (
    <ModelCharts data={data.slice(0, 1)} defaultChartTab='proportion' />
  )
  const multiple = <ModelCharts data={data} defaultChartTab='proportion' />
  const { rerender } = render(single)
  expect(await screen.findByText('100%')).toBeVisible()
  expect(screen.getByText('Model')).toBeVisible()
  expect(screen.queryByRole('button', { name: /Show all models/ })).toBeNull()
  rerender(multiple)
  await user.click(screen.getByRole('button', { name: 'Show all models (2)' }))
  await user.type(await screen.findByRole('searchbox'), 'second')
  rerender(single)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.queryByRole('button', { name: /Show all models/ })).toBeNull()
  expect(screen.getByText('100%')).toBeVisible()
  rerender(multiple)
  await user.click(screen.getByRole('button', { name: 'Show all models (2)' }))
  expect(await screen.findByRole('searchbox')).toHaveValue('')
  expect(within(screen.getByRole('dialog')).getByText('first')).toBeVisible()
})

it.each(['bar', 'area'] as const)(
  'keeps adjacent money ticks distinct when isolating a small model on %s',
  async (type) => {
    const user = userEvent.setup()
    render(
      <ConsumptionDistributionChart
        defaultChartType={type}
        data={[
          {
            created_at: 1700000000,
            model_name: 'large',
            count: 10,
            quota: 20000,
          },
          { created_at: 1700000000, model_name: 'small', count: 1, quota: 838 },
        ]}
      />
    )
    await user.click(await screen.findByRole('button', { name: 'small' }))
    const chart = screen.getByLabelText('small', { selector: 'canvas' })
    expect(chart).toHaveAttribute(
      'data-ticks',
      '$0.0000|$0.0005|$0.0010|$0.0015|$0.0020'
    )
  }
)

it('shows a metric-specific leader and the amount for a selected model', async () => {
  const user = userEvent.setup()
  const data = [
    { created_at: 1700000000, model_name: 'frequent', count: 10, quota: 1650 },
    { created_at: 1700000000, model_name: 'costly', count: 7, quota: 10500 },
  ]
  const { unmount } = render(<ConsumptionDistributionChart data={data} />)
  const spend = (await screen.findByText('Highest spend')).parentElement
  expect(spend).toHaveTextContent('costly')
  expect(spend).toHaveTextContent('$0.021')
  await user.click(screen.getByRole('button', { name: 'frequent' }))
  expect(screen.getByRole('status')).toHaveTextContent('frequent')
  expect(screen.getByRole('status')).toHaveTextContent('$0.0033')
  for (const name of ['Area Chart', 'Bar Chart']) {
    await user.click(screen.getByRole('tab', { name }))
    expect(screen.getByRole('status')).toHaveTextContent('frequent')
    expect(
      screen.getByLabelText('frequent', { selector: 'canvas' })
    ).toBeInTheDocument()
  }
  await user.click(screen.getByRole('button', { name: 'All models' }))
  expect(screen.getByText('Highest spend').parentElement).toHaveTextContent(
    'costly'
  )
  unmount()

  render(<ModelCharts data={data} />)
  const calls = (await screen.findByText('Most calls')).parentElement
  expect(calls).toHaveTextContent('frequent')
  expect(calls).toHaveTextContent('10')
  await user.click(screen.getByRole('button', { name: 'costly' }))
  expect(screen.getByRole('status')).toHaveTextContent('costly')
  expect(screen.getByRole('status')).toHaveTextContent('7')
})

const sparseWeek = [
  { created_at: 1700000000, model_name: 'leader', quota: 158840, count: 17 },
  { created_at: 1700000000, model_name: 'second', quota: 1677, count: 3 },
  { created_at: 1700000000, model_name: 'tiny', quota: 1, count: 3 },
  { created_at: 1700000000, model_name: 'free', quota: 0, count: 1 },
]

it.each(['bar', 'area'] as const)(
  'compares small amounts and restores the leader on %s',
  async (type) => {
    const user = userEvent.setup()
    render(
      <ConsumptionDistributionChart
        data={sparseWeek}
        timeGranularity='week'
        defaultChartType={type}
      />
    )
    const tiny = await screen.findByRole('button', { name: 'tiny' })
    expect(tiny).toHaveTextContent('$0.000002')
    expect(screen.getByRole('button', { name: 'free' })).toHaveTextContent('$0')
    const without = screen.getByRole('button', { name: 'Without leader' })
    expect(without).toHaveClass('border-border-strong')
    await user.click(without)
    expect(without).toHaveAttribute('aria-pressed', 'true')
    expect(
      screen.getByLabelText('second, tiny, free', { selector: 'canvas' })
    ).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('$0.003356')
    expect(screen.getByRole('status')).toHaveTextContent('1.05%')
    expect(screen.getByRole('button', { name: 'All models' })).toHaveAttribute(
      'aria-pressed',
      'false'
    )
    await user.click(screen.getByRole('button', { name: 'tiny' }))
    expect(
      screen.getByLabelText('tiny', { selector: 'canvas' })
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'All models' }))
    expect(without).toHaveAttribute('aria-pressed', 'false')
    expect(
      screen.getByLabelText('leader, second, tiny, free', {
        selector: 'canvas',
      })
    ).toBeInTheDocument()
  }
)

it('distinguishes overlapping call counts and keeps the selected name when a period changes', async () => {
  const user = userEvent.setup()
  const { rerender } = render(
    <ModelCharts data={sparseWeek} timeGranularity='week' />
  )
  const tiny = await screen.findByRole('button', { name: 'tiny' })
  expect(tiny).toHaveTextContent('3')
  expect(screen.getByText('Most calls').parentElement).toHaveTextContent(
    '70.83%'
  )
  expect(screen.getByRole('button', { name: 'second' })).toHaveTextContent('3')
  await user.click(tiny)
  expect(
    screen.getByLabelText('tiny', { selector: 'canvas' })
  ).toBeInTheDocument()
  rerender(<ModelCharts data={sparseWeek.slice(1)} timeGranularity='day' />)
  const selected = screen.getByRole('button', { name: 'tiny' })
  expect(selected).toHaveAttribute('aria-pressed', 'true')
  await user.click(selected)
  expect(
    screen.getByLabelText('second, tiny, free', { selector: 'canvas' })
  ).toBeInTheDocument()
  expect(screen.getByText('Tied for first')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Without leader' })).toBeNull()
})

it.each(['spend', 'calls'])(
  'scrolls only the %s legend to the search result and resets after including the leader again',
  async (metric) => {
    const user = userEvent.setup()
    const model = 'provider/assistant-with-a-long-prefix-series-23'
    const data = Array.from({ length: 42 }, (_, i) => ({
      created_at: 1700000000,
      model_name: i === 23 ? model : `series-${i}`,
      count: 100 - i,
      quota: 1000 - i,
    }))
    const Chart =
      metric === 'spend' ? ConsumptionDistributionChart : ModelCharts
    const { rerender } = render(<Chart data={data} />)
    const target = await screen.findByRole('button', { name: model })
    expect(target).toHaveTextContent(model)
    const list = target.closest<HTMLElement>('[data-slot=toggle-group]')
    if (!list) throw new Error('Missing model list')
    vi.spyOn(list, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 100, 440, 200)
    )
    vi.spyOn(target, 'getBoundingClientRect').mockImplementation(() => {
      const index = [...list.querySelectorAll<HTMLElement>('button')].indexOf(
        target
      )
      return new DOMRect(0, 100 + index * 40 - list.scrollTop, 440, 40)
    })
    list.scrollTop = 80
    await user.click(screen.getByRole('button', { name: 'Search models' }))
    await user.type(await screen.findByRole('combobox'), 'series-23')
    await user.keyboard('{Enter}')
    expect(target).toHaveAttribute('aria-pressed', 'true')
    expect(list.scrollTop).toBe(21 * 40)
    expect(screen.getByRole('status')).toHaveTextContent(model)

    const reordered = data.map((item, index) => {
      if (index === 23) return { ...item, count: 97, quota: 997 }
      if (index === 3) return { ...item, count: 77, quota: 977 }
      return item
    })
    rerender(<Chart data={reordered} />)
    expect(target).toHaveAttribute('aria-pressed', 'true')
    expect(list.scrollTop).toBe(40)
    await user.click(screen.getByRole('button', { name: 'Without leader' }))
    const remaining = screen.getByRole('group', { name: 'Models' })
    expect(remaining.scrollTop).toBe(0)
    expect(screen.queryByRole('button', { name: 'series-0' })).toBeNull()
    remaining.scrollTop = 280
    await user.click(screen.getByRole('button', { name: 'All models' }))
    const all = screen.getByRole('group', { name: 'Models' })
    expect(all.scrollTop).toBe(0)
    expect(all.querySelector('button')).toHaveAccessibleName('series-0')
    all.scrollTop = 400
    await user.click(screen.getByRole('button', { name: 'All models' }))
    expect(all.scrollTop).toBe(0)
  }
)

it('retains the timeline and exact spend across a dense bar chart, exclusion and drill-down', async () => {
  const user = userEvent.setup()
  const data = Array.from({ length: 101 }, (_, index) => ({
    created_at: 1700000000 + 3600 * index,
    model_name: `series-${index % 100}`,
    count: 1,
    quota: index,
  }))
  const { container } = render(
    <ConsumptionDistributionChart data={data} timeGranularity='hour' />
  )
  const without = await screen.findByRole('button', { name: 'Without leader' })
  const checkPlot = (quota: number) => {
    const plot = container.querySelector('canvas')
    expect(plot).toHaveAttribute('data-periods', '101')
    expect(plot).toHaveAttribute('data-spend', String(quota))
  }
  checkPlot(5050)
  await user.click(without)
  checkPlot(4950)
  await user.click(screen.getByRole('button', { name: 'series-1' }))
  checkPlot(1)
  await user.click(screen.getByRole('button', { name: 'All models' }))
  checkPlot(5050)
})

it('keeps the legend reachable by Tab when a smaller report removes its last focused row', async () => {
  const user = userEvent.setup()
  const data = Array.from({ length: 42 }, (_, i) => ({
    created_at: 1700000000,
    model_name: `series-${i}`,
    count: 100 - i,
  }))
  const { rerender } = render(<ModelCharts data={data} />)
  const first = await screen.findByRole('button', { name: 'series-0' })
  first.focus()
  await user.keyboard('{End}')
  expect(screen.getByRole('button', { name: 'series-41' })).toHaveFocus()
  const without = screen.getByRole('button', { name: 'Without leader' })
  without.focus()
  rerender(<ModelCharts data={data.slice(0, 6)} />)
  await user.tab()
  expect(screen.getByRole('button', { name: 'series-0' })).toHaveFocus()
})

it('pins chart help on the first click even after a long hover', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    render(<ChartHelp>Read the chart</ChartHelp>)
    const trigger = screen.getByRole('button', {
      name: 'How to read this chart',
    })
    fireEvent.pointerOver(trigger, { pointerType: 'mouse' })
    fireEvent.mouseEnter(trigger)
    fireEvent.mouseMove(trigger)
    act(() => {
      vi.advanceTimersByTime(1500)
    })
    expect(trigger).toHaveAttribute('aria-expanded', 'true')

    fireEvent.click(trigger, { detail: 1 })
    fireEvent.mouseLeave(trigger)
    act(() => {
      vi.advanceTimersByTime(500)
    })
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(trigger, { detail: 1 })
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
  } finally {
    vi.useRealTimers()
  }
})

it('opens help for each model chart with a click or keyboard and dismisses it with Escape', async () => {
  const user = userEvent.setup()
  render(
    <>
      <ConsumptionDistributionChart data={sparseWeek} />
      <ModelCharts data={sparseWeek} />
    </>
  )
  const [spend, calls] = await screen.findAllByRole('button', {
    name: 'How to read this chart',
  })
  for (const [tab, trigger, description] of [
    ['Bar Chart', spend, /Each column shows/],
    ['Area Chart', spend, /thickness of each band/i],
    ['Trend', calls, /Each line shows/],
    ['Share', calls, /Each slice shows/],
    ['Ranking', calls, /Models are ranked/],
  ] as const) {
    await user.click(screen.getByRole('tab', { name: tab }))
    if (trigger === spend) {
      await user.click(trigger)
    } else {
      trigger.focus()
      await user.keyboard('{Enter}')
    }
    const dialog = await screen.findByRole('dialog', {
      name: 'How to read this chart',
    })
    expect(dialog).toHaveAccessibleDescription(description)
    await user.keyboard('{Escape}')
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    await waitFor(() => expect(trigger).toHaveFocus())
  }
})

it('keeps shares relative to all calls when filtering a large trend and selecting a model', async () => {
  const user = userEvent.setup()
  const day = new Date(2025, 11, 9).getTime() / 1000
  const report = { start: day, end: day + 13 * 86400 }
  const data = [955, 20, 10, 7, 5, 2, 1].map((count, i) => ({
    created_at: day + 10 * 86400,
    model_name: `series-${i}`,
    count,
    quota: count,
  }))
  render(<ModelCharts data={data} window={report} timeGranularity='week' />)
  const list = await screen.findByRole('group', { name: 'Models' })
  expect(within(list).getAllByRole('button')).toHaveLength(7)
  expect(
    screen.getByRole('tab', { name: 'Trend', selected: true })
  ).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Without leader' }))
  const second = screen.getByRole('button', { name: 'series-1' })
  expect(screen.getByRole('status')).toHaveTextContent(/45\s*· 4\.5%$/)
  expect(screen.queryByRole('button', { name: 'series-0' })).toBeNull()
  second.focus()
  await user.keyboard('{ArrowDown}')
  expect(screen.getByRole('button', { name: 'series-2' })).toHaveFocus()
  await user.click(second)
  expect(
    screen.getByLabelText('series-1', { selector: 'canvas' })
  ).toBeVisible()
  expect(screen.getByRole('status')).toHaveTextContent(/20\s*· 2%$/)
  await user.click(second)
  expect(second).toHaveFocus()
  expect(
    screen.getByRole('button', { name: 'Without leader' })
  ).toHaveAttribute('aria-pressed', 'true')
  expect(screen.queryByRole('button', { name: 'series-0' })).toBeNull()
  await user.click(screen.getByRole('button', { name: 'All models' }))
  expect(
    screen.getByLabelText(/series-0, series-1, series-2/, {
      selector: 'canvas',
    })
  ).toBeVisible()
})

it('opens the chosen charts directly and keeps the same tabs as the number of models grows', async () => {
  const data = Array.from({ length: 42 }, (_, i) => ({
    created_at: 1700000000,
    model_name: `series-${i}`,
    count: 100 - i,
    quota: 1000 - i,
  }))
  const charts = (rows: typeof data) => (
    <>
      <ConsumptionDistributionChart data={rows} defaultChartType='area' />
      <ModelCharts data={rows} defaultChartTab='trend' />
    </>
  )
  const { rerender } = render(charts(data.slice(0, 6)))
  await screen.findAllByRole('button', { name: 'series-0' })
  rerender(charts(data))
  expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
    'Bar Chart',
    'Area Chart',
    'Trend',
    'Share',
    'Ranking',
  ])
  expect(
    screen.getAllByRole('tab', { selected: true }).map((tab) => tab.textContent)
  ).toEqual(['Area Chart', 'Trend'])
  expect(
    screen.getAllByLabelText(/series-41/, { selector: 'canvas' })
  ).toHaveLength(2)
})

it('finds a thin band by name and clears a keyboard selection', async () => {
  const user = userEvent.setup()
  const data = Array.from({ length: 42 }, (_, i) => ({
    created_at: 1700000000,
    model_name: `model-${i}`,
    count: 2,
    quota: 1000 - i,
  }))
  render(<ConsumptionDistributionChart defaultChartType='area' data={data} />)
  const trigger = await screen.findByRole('button', { name: 'Search models' })
  await user.click(trigger)
  const input = await screen.findByRole('combobox')
  await user.type(input, 'model-41')
  await user.keyboard('{Enter}')
  expect(screen.getByRole('status')).toHaveTextContent('model-41')
  expect(
    screen.getByLabelText('model-41', { selector: 'canvas' })
  ).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'All models' }))
  expect(screen.getByRole('button', { name: 'All models' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await user.click(trigger)
  expect(await screen.findByRole('combobox')).toHaveValue('')
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('status')).toBeNull()
})

it('keeps the active series visible outside the scrolling legend and preserves it when new data arrives', async () => {
  const data = ['alpha', 'beta'].map((model_name) => ({
    created_at: 1700000000,
    model_name,
    count: 2,
    quota: 100,
  }))
  const user = userEvent.setup()
  const view = render(<ModelCharts data={data} />)
  const chosen = await screen.findByRole('button', { name: 'beta' })
  await user.click(chosen)
  const caption = screen.getByRole('status')
  expect(caption).toHaveTextContent('beta')
  expect(chosen.closest('[data-slot=toggle-group]')).not.toContainElement(
    caption
  )
  view.rerender(
    <ModelCharts data={[...data, { ...data[0], model_name: 'gamma' }]} />
  )
  expect(screen.getByRole('button', { name: 'beta' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await user.click(screen.getByRole('button', { name: 'All models' }))
  expect(screen.queryByRole('status')).toBeNull()
})

function ChartThemeSwitch() {
  const { setTheme } = useTheme()
  return (
    <button type='button' onClick={() => setTheme('dark')}>
      Dark
    </button>
  )
}

it('preserves an open share search when the chart palette changes', async () => {
  const user = userEvent.setup()
  render(
    <ThemeProvider defaultTheme='light' storageKey='test-share-theme'>
      <ChartThemeSwitch />
      <ModelCharts
        defaultChartTab='proportion'
        data={[
          {
            created_at: 1700000000,
            model_name: 'first',
            count: 3,
            quota: 1000,
          },
          {
            created_at: 1700000000,
            model_name: 'second',
            count: 1,
            quota: 400,
          },
        ]}
      />
    </ThemeProvider>
  )
  const switchTheme = screen.getByRole('button', { name: 'Dark' })
  await user.click(
    await screen.findByRole('button', { name: /Show all models/ })
  )
  const input = await screen.findByRole('searchbox', { name: 'Search models' })
  await user.type(input, 'second')
  fireEvent.click(switchTheme)
  expect(document.documentElement).toHaveClass('dark')
  expect(
    await screen.findByRole('searchbox', { name: 'Search models' })
  ).toHaveValue('second')
  expect(within(screen.getByRole('dialog')).queryByText('first')).toBeNull()
})

it('preserves the selected model while the new chart theme loads', async () => {
  const user = userEvent.setup()
  const data = ['first', 'second'].map((model_name) => ({
    model_name,
    created_at: 1700000000,
    count: 1,
    quota: 500,
  }))
  render(
    <ThemeProvider defaultTheme='light'>
      <ChartThemeSwitch />
      <ModelCharts data={data} />
    </ThemeProvider>
  )
  await user.click(await screen.findByRole('button', { name: 'second' }))
  await user.click(screen.getByRole('button', { name: 'Dark' }))
  expect(document.documentElement).toHaveClass('dark')
  expect(await screen.findByRole('button', { name: 'second' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  expect(
    screen.getByLabelText('second', { selector: 'canvas' })
  ).toBeInTheDocument()
})

it('does not draw an empty share ring for rows with no calls', async () => {
  render(
    <ModelCharts
      data={[
        { created_at: 1700000000, model_name: 'idle', count: 0, quota: 0 },
      ]}
      defaultChartTab='proportion'
    />
  )
  expect(await screen.findByText('No data available')).toBeVisible()
})

it.each([ModelCharts, ConsumptionDistributionChart])(
  'distinguishes a pending request from an empty series and hides pending totals',
  async (Chart) => {
    const view = render(<Chart data={[]} loading />)
    expect(screen.getByRole('status')).toHaveTextContent('Loading...')
    expect(screen.queryByText(/Total:/)).not.toBeInTheDocument()
    view.rerender(<Chart data={[]} loading={false} />)
    expect(await screen.findByText('No data available')).toBeVisible()
    expect(screen.queryByText('Loading...')).not.toBeInTheDocument()
  }
)

it.each([
  { Chart: ConsumptionDistributionChart, panel: 'Spend by model' },
  { Chart: ModelCharts, panel: 'Model Call Analytics' },
])(
  'lets the $panel chart types wrap instead of overflowing a narrow panel',
  ({ Chart, panel }) => {
    render(<Chart data={[]} loading={false} />)
    const tabs = screen.getByRole('tablist', { name: panel })

    expect(tabs).toHaveClass('max-w-full', 'flex-wrap')
    expect(tabs.closest('[data-slot="tabs"]')).toHaveClass('max-w-full')
  }
)

it('names the model call charts by their type with an icon, as the spend panel beside it does', () => {
  render(<ModelCharts data={[]} loading={false} />)
  const tabs = screen.getAllByRole('tab')

  // The panel title already says "model calls"; a tab that repeats it does
  // not fit beside the title in a half-width panel and drops under it.
  expect(tabs.map((tab) => tab.textContent)).toEqual([
    'Trend',
    'Share',
    'Ranking',
  ])
  for (const tab of tabs) {
    expect(tab.querySelector('svg[aria-hidden="true"]')).not.toBeNull()
  }
})
