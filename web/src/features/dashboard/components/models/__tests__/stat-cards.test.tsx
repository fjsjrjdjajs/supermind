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
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

import { PHONE_LAYOUT_QUERY } from '@/hooks/use-mobile'
import { api } from '@/lib/api'

import type { DashboardFilters } from '../../../types'
import { LogStatCards } from '../log-stat-cards'

afterEach(() => {
  vi.restoreAllMocks()
})

const ROW = {
  created_at: 1_765_000_000,
  model_name: 'gpt-a',
  quota: 500_000,
  count: 1234,
  token_used: 5678,
}

it('shows the same single quota unit as the spend chart', async () => {
  vi.spyOn(api, 'get').mockResolvedValueOnce({
    data: { success: true, data: [{ ...ROW, quota: 1 }] },
  })
  render(
    <LogStatCards
      filters={{ time_granularity: 'day' }}
      onDataUpdate={vi.fn()}
    />
  )
  expect(await screen.findByText('$0.000002')).toBeVisible()
})

it('rounds rates only for display and never reports a positive rate as zero', async () => {
  vi.spyOn(api, 'get').mockResolvedValueOnce({
    data: { success: true, data: [{ ...ROW, count: 1, token_used: 146 }] },
  })
  const start = new Date(2025, 5, 1)
  render(
    <LogStatCards
      filters={{
        start_timestamp: start,
        end_timestamp: new Date(start.getTime() + 10_000 * 60_000),
      }}
    />
  )
  expect(await screen.findByText('<0.01')).toBeVisible()
  expect(screen.getByText('0.01')).toBeVisible()
})

it('keeps the figures on screen while new filters load', async () => {
  vi.spyOn(api, 'get')
    .mockResolvedValueOnce({ data: { success: true, data: [ROW] } })
    .mockReturnValueOnce(new Promise(() => undefined))
  const onDataUpdate = vi.fn()
  const first: DashboardFilters = { time_granularity: 'day' }
  const view = render(
    <LogStatCards filters={first} onDataUpdate={onDataUpdate} />
  )
  expect(await screen.findByText('1,234')).toBeVisible()
  onDataUpdate.mockClear()

  view.rerender(
    <LogStatCards
      filters={{ time_granularity: 'hour' }}
      onDataUpdate={onDataUpdate}
    />
  )

  expect(api.get).toHaveBeenCalledTimes(2)
  expect(screen.getByText('1,234')).toBeVisible()
  expect(
    view.container.querySelector('[data-slot=skeleton]')
  ).not.toBeInTheDocument()
  expect(onDataUpdate).not.toHaveBeenCalled()
})

it('a phone leads with spend, requests and tokens and reveals the other four values together', async () => {
  const match = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...match(query),
    matches: query === PHONE_LAYOUT_QUERY,
  }))
  vi.spyOn(api, 'get').mockResolvedValueOnce({
    data: {
      success: true,
      data: [{ ...ROW, quota: 5000000006, cache_read_tokens: 102 }],
    },
  })
  const user = userEvent.setup()
  render(<LogStatCards filters={{ time_granularity: 'day' }} />)
  expect(await screen.findByText('$10,000.000012')).toBeVisible()
  expect(screen.getByText('1,234')).toBeVisible()
  expect(screen.getByText('5,678')).toBeVisible()
  const disclosure = screen.getByRole('button', {
    name: 'More metrics',
    expanded: false,
  })
  expect(screen.queryByText('Cache Read')).not.toBeInTheDocument()
  await user.click(disclosure)
  expect(screen.getByText('102')).toBeVisible()
  expect(screen.getByText('Requests per minute')).toBeVisible()
  expect(screen.getByText('Tokens per minute')).toBeVisible()
  await user.click(disclosure)
  expect(disclosure).toHaveAttribute('aria-expanded', 'false')
})
