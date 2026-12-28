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
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { render, screen } from '@testing-library/react'
import i18next from 'i18next'
import { afterEach, expect, test } from 'vitest'

import { ModelLeaderboard } from '../components/model-leaderboard'
import type { ModelRanking } from '../types'

const row = (rank: number, model: string, vendor: string): ModelRanking => ({
  rank,
  previous_rank: rank,
  model_name: model,
  vendor,
  category: 'all',
  total_tokens: 1000,
  share: 0.5,
  growth_pct: 0,
})

async function renderLeaderboard(rows: ModelRanking[]) {
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => <ModelLeaderboard period='week' rows={rows} />,
    }),
    history: createMemoryHistory({ initialEntries: ['/rankings'] }),
  })
  render(<RouterProvider router={router} />)
  await screen.findByText('gpt-x')
}

afterEach(async () => {
  i18next.removeResourceBundle('ru', 'translation')
  await i18next.changeLanguage('en')
})

test('names a vendor as the catalog does and links to its models', async () => {
  await renderLeaderboard([row(1, 'gpt-x', 'OpenAI')])

  const link = screen.getByRole('link', { name: 'OpenAI' })
  expect(link).toHaveAttribute('href', '/pricing?vendor=OpenAI')
  expect(screen.queryByText('openai')).not.toBeInTheDocument()
})

test('names a model the server cannot place in the reader’s language, without a link to an empty catalog', async () => {
  i18next.addResourceBundle('ru', 'translation', { Unknown: 'Неизвестно' })
  await i18next.changeLanguage('ru')
  await renderLeaderboard([row(1, 'gpt-x', 'Unknown')])

  expect(screen.getByText('Неизвестно')).toBeVisible()
  // The model name stays the only link of the row.
  expect(screen.getAllByRole('link').map((link) => link.textContent)).toEqual([
    'gpt-x',
  ])
})

test('marks a model with no usage in the previous period as new instead of +100%', async () => {
  await renderLeaderboard([
    { ...row(1, 'gpt-x', 'OpenAI'), previous_rank: undefined, growth_pct: 100 },
    { ...row(2, 'gpt-y', 'OpenAI'), previous_rank: 2, growth_pct: 100 },
  ])

  expect(screen.getByText('New')).toBeVisible()
  expect(screen.getAllByText('↑100%')).toHaveLength(1)
})
