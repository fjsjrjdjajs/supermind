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
import { useState } from 'react'
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'

import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import {
  DEFAULT_DASHBOARD_CHART_PREFERENCES,
  EMPTY_DASHBOARD_FILTERS,
} from '../../../constants'
import type { DashboardFilters } from '../../../types'
import { ModelsFilter } from '../models-filter-dialog'

// A morning: the 30 days start at local midnight 29 days before today, so
// the range is 29 days and 9 hours long, not 30 whole days.
const NOW = new Date('2026-12-08T09:00:00')

// jsdom has no Web Animations API; the dialog's scroll area asks for it.
const originalGetAnimations = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  'getAnimations'
)

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'getAnimations', {
    configurable: true,
    value: () => [],
  })
})

afterEach(() => {
  vi.useRealTimers()
  useAuthStore.getState().auth.setUser(null)
})

afterAll(() => {
  if (originalGetAnimations) {
    Object.defineProperty(
      HTMLElement.prototype,
      'getAnimations',
      originalGetAnimations
    )
  } else {
    Reflect.deleteProperty(HTMLElement.prototype, 'getAnimations')
  }
})

function FilterHarness(props: {
  onFilterChange: (filters: DashboardFilters) => void
}) {
  const [filters, setFilters] = useState<DashboardFilters>(
    EMPTY_DASHBOARD_FILTERS
  )
  return (
    <ModelsFilter
      preferences={DEFAULT_DASHBOARD_CHART_PREFERENCES}
      currentFilters={filters}
      onFilterChange={(next) => {
        setFilters(next)
        props.onFilterChange(next)
      }}
      onReset={vi.fn()}
    />
  )
}

it('counts the 30-day quick range by week and keeps it selected on reopen', async () => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  const user = userEvent.setup()
  const onFilterChange = vi.fn()
  render(<FilterHarness onFilterChange={onFilterChange} />)

  await user.click(screen.getByRole('button', { name: 'Filter' }))
  await user.click(screen.getByRole('button', { name: '30 days' }))
  await user.click(screen.getByRole('button', { name: 'Apply Filters' }))

  const applied = onFilterChange.mock.lastCall?.[0] as DashboardFilters
  expect(applied.time_granularity).toBe('week')
  expect(applied.start_timestamp).toEqual(new Date('2026-11-09T00:00:00'))
  expect(applied.end_timestamp).toEqual(NOW)

  await user.click(screen.getByRole('button', { name: 'Filter' }))
  expect(
    screen.getByRole('button', { name: '30 days', pressed: true })
  ).toBeVisible()
})

it('keeps the active username private while applying a new time range', async () => {
  useAuthStore
    .getState()
    .auth.setUser({ id: 1, username: 'admin', role: ROLE.ADMIN })
  const user = userEvent.setup()
  const apply = vi.fn()
  render(
    <ModelsFilter
      maskUsername
      preferences={DEFAULT_DASHBOARD_CHART_PREFERENCES}
      currentFilters={{ ...EMPTY_DASHBOARD_FILTERS, username: 'test-user' }}
      onFilterChange={apply}
      onReset={vi.fn()}
    />
  )
  await user.click(screen.getByRole('button', { name: 'Filter' }))
  expect(screen.queryByDisplayValue('test-user')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: '30 days' }))
  await user.click(screen.getByRole('button', { name: 'Apply Filters' }))
  expect(apply).toHaveBeenCalledWith(
    expect.objectContaining({ username: 'test-user' })
  )
})
