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
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query'
import { act, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

import { PHONE_LAYOUT_QUERY } from '@/hooks/use-mobile'
import { api } from '@/lib/api'
import { ThemeManager } from '@/lib/vchart'

import { UserCharts } from '../user-charts'

vi.mock('@/lib/vchart', () => ({
  VChart: ({ style }: { style?: React.CSSProperties }) => (
    <canvas style={style} />
  ),
  ThemeManager: { registerTheme: vi.fn(), setCurrentTheme: vi.fn() },
}))

it('scrolls a dense ranking inside its panel without stretching the trend', async () => {
  const rows = Array.from({ length: 50 }, (_, index) => ({
    username: `user-${index}`,
    quota: 1000,
    created_at: 1700000000,
    count: 1,
  }))
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: rows },
  })
  const client = new QueryClient()
  try {
    render(
      <QueryClientProvider client={client}>
        <UserCharts
          filters={{
            selectedRange: 7,
            topUserLimit: 50,
            timeGranularity: 'day',
          }}
          onFiltersChange={vi.fn()}
        />
      </QueryClientProvider>
    )
    const rank = screen.getByRole('group', { name: 'User Consumption Ranking' })
    const trend = screen.getByRole('group', { name: 'User Consumption Trend' })
    await waitFor(() =>
      expect(rank.querySelector('canvas')).toBeInTheDocument()
    )
    expect(rank).toHaveClass('overflow-y-auto')
    expect(
      Number.parseFloat(rank.querySelector('canvas')?.style.minHeight ?? '')
    ).toBeGreaterThanOrEqual(50 * 20)
    expect(trend.querySelector('canvas')?.style.minHeight).toBe('')
  } finally {
    client.clear()
  }
})

it('keeps both charts loading while the first request is paused and shows empty results after reconnect', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true, data: [] } })
  const client = new QueryClient()
  onlineManager.setOnline(false)
  try {
    render(
      <QueryClientProvider client={client}>
        <UserCharts
          filters={{
            selectedRange: 7,
            topUserLimit: 5,
            timeGranularity: 'day',
          }}
          onFiltersChange={vi.fn()}
        />
      </QueryClientProvider>
    )
    await waitFor(() => expect(ThemeManager.setCurrentTheme).toHaveBeenCalled())
    expect(screen.getAllByText('Loading...')).toHaveLength(2)
    act(() => onlineManager.setOnline(true))
    expect(await screen.findAllByText('No data available')).toHaveLength(2)
  } finally {
    client.clear()
    onlineManager.setOnline(true)
  }
})

it('a phone ranks users in readable rows with their exact totals and keeps the trend', async () => {
  const match = window.matchMedia
  const media = vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...match(query),
    matches: query === PHONE_LAYOUT_QUERY,
  }))
  const rows = [
    {
      username: 'platform_operations',
      quota: 250000,
      created_at: 1700000000,
      count: 1,
    },
    { username: 'northwind', quota: 1, created_at: 1700000000, count: 1 },
    {
      username: 'platform_operations',
      quota: 250001,
      created_at: 1700003600,
      count: 1,
    },
  ]
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: rows },
  })
  const client = new QueryClient()
  try {
    render(
      <QueryClientProvider client={client}>
        <UserCharts
          filters={{
            selectedRange: 7,
            topUserLimit: 5,
            timeGranularity: 'day',
          }}
          onFiltersChange={vi.fn()}
        />
      </QueryClientProvider>
    )
    const rank = screen.getByRole('group', { name: 'User Consumption Ranking' })
    await waitFor(() => expect(rank.querySelectorAll('li')).toHaveLength(2))
    expect(rank.querySelector('canvas')).not.toBeInTheDocument()
    expect(rank.querySelector('li')).toHaveTextContent('platform_operations')
    expect(rank.querySelector('li')).toHaveTextContent('$1.000002')
    expect(rank.querySelectorAll('li')[1]).toHaveTextContent('$0.000002')
    expect(
      screen
        .getByRole('group', { name: 'User Consumption Trend' })
        .querySelector('canvas')
    ).toBeInTheDocument()
  } finally {
    client.clear()
    media.mockRestore()
  }
})
