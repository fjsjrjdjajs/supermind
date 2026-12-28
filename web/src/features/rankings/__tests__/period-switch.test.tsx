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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { Rankings } from '../index'
import type { ModelRanking, RankingsSnapshot } from '../types'

vi.mock('@/lib/vchart', () => ({
  VChart: () => null,
  ThemeManager: { registerTheme: vi.fn(), setCurrentTheme: vi.fn() },
}))

const empty: RankingsSnapshot = {
  models: [],
  vendors: [],
  top_movers: [],
  top_droppers: [],
  models_history: { models: [], buckets: 0, points: [] },
  vendor_share_history: { vendors: [], buckets: 0, points: [] },
}
const leader: ModelRanking = {
  rank: 1,
  model_name: 'leader',
  previous_rank: 1,
  total_tokens: 100,
  share: 1,
  growth_pct: 100,
  vendor: 'Unknown',
  category: 'all',
}
const reply = (data: RankingsSnapshot) => ({ data: { success: true, data } })
let client: QueryClient

async function renderRankings(period: string) {
  const root = createRootRoute()
  const auth = createRoute({
    getParentRoute: () => root,
    id: '_authenticated',
  })
  const rankings = createRoute({
    getParentRoute: () => auth,
    path: 'rankings',
  })
  const index = createRoute({
    getParentRoute: () => rankings,
    path: '/',
    component: Rankings,
    validateSearch: (search) => ({ period: search.period }),
  })
  const router = createRouter({
    routeTree: root.addChildren([
      auth.addChildren([rankings.addChildren([index])]),
    ]),
    history: createMemoryHistory({
      initialEntries: [`/rankings?period=${period}`],
    }),
  })
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  await router.load()
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
}

afterEach(() => {
  cleanup()
  client?.clear()
  vi.useRealTimers()
})

it('shows rank changes in both directions and keeps weekly data labelled until monthly data arrives', async () => {
  let finishMonth!: (value: ReturnType<typeof reply>) => void
  const monthly = new Promise<ReturnType<typeof reply>>((resolve) => {
    finishMonth = resolve
  })
  const leaders = Array.from({ length: 20 }, (_, i) => ({
    ...leader,
    model_name: `leader-${i + 1}`,
    rank: i + 1,
    previous_rank: i + 1,
  }))
  const get = vi
    .spyOn(api, 'get')
    .mockResolvedValueOnce(
      reply({
        ...empty,
        models: leaders,
        top_movers: [
          {
            model_name: 'outside-top-20',
            vendor: 'Unknown',
            rank_delta: 4,
            current_rank: 21,
            growth_pct: -11,
          },
        ],
        top_droppers: [
          {
            model_name: 'dropped',
            vendor: 'Unknown',
            rank_delta: -4,
            current_rank: 25,
            growth_pct: 10,
          },
        ],
      })
    )
    .mockReturnValueOnce(monthly)
  await renderRankings('week')
  const up = await screen.findByText('outside-top-20')
  expect(up.closest('li')).toHaveTextContent('#25 → #21')
  expect(screen.getByText('dropped').closest('li')).toHaveTextContent(
    '#21 → #25'
  )
  fireEvent.click(screen.getByRole('button', { name: '30 days' }))
  expect(
    await screen.findByText(
      'Showing rankings for 7 days while the selected period loads.'
    )
  ).toBeVisible()
  expect(
    screen.getByText(/Daily token usage by model across the last 7 days/)
  ).toBeVisible()
  expect(
    screen.getByText(
      'Models are ranked by token usage in each period (7 days).',
      { exact: false }
    )
  ).toBeVisible()
  for (const name of ['leader-1', 'outside-top-20']) {
    expect(screen.getByRole('link', { name })).toHaveAttribute(
      'href',
      `/pricing/${name}?rankingPeriod=week`
    )
  }
  expect(get).toHaveBeenLastCalledWith('/api/rankings', {
    params: { period: 'month' },
  })
  finishMonth(
    reply({
      ...empty,
      models: leaders.map((row) => ({ ...row, previous_rank: undefined })),
    })
  )
  expect(
    await screen.findByText(
      'The models shown in the leaderboard had no rank in the previous period.'
    )
  ).toBeVisible()
  expect(
    screen.getByText(
      'Models are ranked by token usage in each period (30 days).',
      { exact: false }
    )
  ).toBeVisible()
  expect(screen.getByText('No models moved up')).toBeVisible()
  expect(screen.getByText('No models moved down')).toBeVisible()
  expect(screen.getByRole('link', { name: 'leader-1' })).toHaveAttribute(
    'href',
    '/pricing/leader-1?rankingPeriod=month'
  )
  expect(screen.queryByText('outside-top-20')).toBeNull()
  expect(screen.queryByText(/while the selected period loads/)).toBeNull()
})

it('explains a year with no token usage', async () => {
  vi.spyOn(api, 'get').mockResolvedValue(reply(empty))
  await renderRankings('year')
  expect(
    await screen.findByText('No token usage was recorded for this period.')
  ).toBeVisible()
  expect(
    screen.getByText(
      'Models are ranked by token usage in each period (1 year).',
      { exact: false }
    )
  ).toBeVisible()
})

it('refreshes an unchanged daily ranking after five minutes on the open page', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const get = vi
    .spyOn(api, 'get')
    .mockResolvedValueOnce(reply({ ...empty, models: [leader] }))
    .mockResolvedValueOnce(reply(empty))
  await renderRankings('today')
  expect(await screen.findByText('leader')).toBeVisible()
  expect(
    screen.getByText(
      'Models are ranked by token usage in each period (24 hours).',
      { exact: false }
    )
  ).toBeVisible()
  expect(screen.getByText('No models moved up')).toBeVisible()
  expect(screen.getByText('No models moved down')).toBeVisible()
  expect(screen.queryByText(/had no rank in the previous period/)).toBeNull()
  await act(() => vi.advanceTimersByTimeAsync(299999))
  expect(get).toHaveBeenCalledTimes(1)
  await act(() => vi.advanceTimersByTimeAsync(1))
  expect(get).toHaveBeenCalledTimes(2)
  expect(
    await screen.findByText('No token usage was recorded for this period.')
  ).toBeVisible()
})
