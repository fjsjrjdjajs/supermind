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
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'

import { ConsumptionDistributionChart } from '../consumption-distribution-chart'
import { ModelCharts } from '../model-charts'

vi.mock('@/lib/vchart', () => ({
  VChart: () => <canvas />,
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
  expect(screen.queryByText('model-45-with-a-long-name')).toBeNull()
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
