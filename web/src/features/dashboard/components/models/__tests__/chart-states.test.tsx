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
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'

import { ThemeProvider, useTheme } from '@/context/theme-provider'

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
      data: Array<{ values: Array<{ Model: string }> }>
      axes?: Array<{ label?: { formatMethod?: (value: number) => string } }>
    }
  }) => (
    <canvas
      onPointerOver={() =>
        onPointerOver?.({ datum: spec.data[0].values.at(-1) })
      }
      onPointerOut={() => onPointerOut?.()}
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
    await user.click(tiny)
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
  expect(tiny).toHaveAttribute('aria-pressed', 'true')
  await user.click(tiny)
  expect(
    screen.getByLabelText('second, tiny, free', { selector: 'canvas' })
  ).toBeInTheDocument()
  expect(screen.getByText('Tied for first')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Without leader' })).toBeNull()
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
