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
import { fireEvent, render, screen } from '@testing-library/react'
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
  await user.click(screen.getByRole('button', { name: 'Apply' }))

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
  await user.click(screen.getByRole('button', { name: 'Apply' }))
  expect(apply).toHaveBeenCalledWith(
    expect.objectContaining({ username: 'test-user' })
  )
})

it('keeps a reversed range open until the user corrects it', async () => {
  const user = userEvent.setup()
  const apply = vi.fn()
  render(
    <ModelsFilter
      preferences={DEFAULT_DASHBOARD_CHART_PREFERENCES}
      currentFilters={{
        start_timestamp: new Date('2026-12-19T10:00:00'),
        end_timestamp: new Date('2026-12-19T12:00:00'),
      }}
      onFilterChange={apply}
      onReset={vi.fn()}
    />
  )
  await user.click(screen.getByRole('button', { name: 'Filter' }))
  const endTime = screen.getAllByLabelText('Time')[1]
  fireEvent.change(endTime, { target: { value: '09:00:00' } })
  const applyButton = screen.getByRole('button', { name: 'Apply' })
  expect(applyButton).toBeDisabled()
  await user.click(applyButton)
  await user.click(endTime)
  await user.keyboard('{Enter}')
  expect(apply).not.toHaveBeenCalled()
  const endField = screen.getByRole('group', { name: 'End Time' })
  expect(endField).toHaveAttribute('aria-invalid', 'true')
  expect(endField).toHaveAccessibleDescription(
    'End time cannot be earlier than start time'
  )
  expect(screen.getByRole('alert')).toHaveTextContent(
    'End time cannot be earlier than start time'
  )
  expect(endTime).toHaveValue('09:00:00')
  fireEvent.change(endTime, { target: { value: '10:00:00' } })
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect(endField).not.toHaveAttribute('aria-invalid', 'true')
  expect(endField).not.toHaveAccessibleDescription()
  await user.click(screen.getByRole('button', { name: 'Apply' }))
  expect(apply).toHaveBeenCalledExactlyOnceWith({
    start_timestamp: new Date('2026-12-19T10:00:00'),
    end_timestamp: new Date('2026-12-19T10:00:00'),
  })
})

it('blocks a future start beyond the implicit end after clearing the end date', async () => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  const user = userEvent.setup()
  const apply = vi.fn()
  render(
    <ModelsFilter
      preferences={DEFAULT_DASHBOARD_CHART_PREFERENCES}
      currentFilters={{
        start_timestamp: new Date('2026-12-09T10:00:00'),
        end_timestamp: new Date('2026-12-10T12:00:00'),
        time_granularity: 'week',
      }}
      onFilterChange={apply}
      onReset={vi.fn()}
    />
  )
  await user.click(screen.getByRole('button', { name: 'Filter' }))
  expect(
    screen.getByRole('combobox', { name: 'Time Granularity' })
  ).toBeVisible()
  await user.click(screen.getAllByRole('button', { name: 'Clear' })[1])
  const submit = screen.getByRole('button', { name: 'Apply' })
  expect(submit).toBeDisabled()
  await user.click(submit)
  expect(apply).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Clear' }))
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  await user.click(submit)
  expect(apply).toHaveBeenCalledExactlyOnceWith({ time_granularity: 'week' })
})
