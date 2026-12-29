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
  createRouter,
  RouterContextProvider,
} from '@tanstack/react-router'
import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'

import { RateLimitDialog } from '../rate-limit-dialog'
import { RateLimitSection } from '../rate-limit-section'

it('labels each model request limit field and uses columns only in a wide settings pane', () => {
  const router = createRouter({
    routeTree: createRootRoute(),
    history: createMemoryHistory(),
  })
  render(
    <RouterContextProvider router={router}>
      <QueryClientProvider client={new QueryClient()}>
        <RateLimitSection
          defaultValues={{
            ModelRequestRateLimitEnabled: false,
            ModelRequestRateLimitDurationMinutes: 1,
            ModelRequestRateLimitCount: 0,
            ModelRequestRateLimitSuccessCount: 1000,
            ModelRequestRateLimitGroup: '{}',
          }}
        />
      </QueryClientProvider>
    </RouterContextProvider>
  )

  const period = screen.getByRole('spinbutton', { name: 'Limit period' })
  expect(period).toHaveValue(1)
  expect(period.closest('[data-slot="form-item"]')?.parentElement).toHaveClass(
    '@min-[42rem]/settings:grid-cols-3'
  )
  expect(
    screen.getByRole('spinbutton', { name: 'Max requests per period' })
  ).toHaveValue(0)
  expect(
    screen.getByRole('spinbutton', { name: 'Max successful requests' })
  ).toHaveValue(1000)
})

it('labels the group rate limit dialog fields for screen readers', () => {
  render(
    <RateLimitDialog
      open
      onOpenChange={() => undefined}
      onSave={() => undefined}
      editData={{ groupName: 'basic', maxRequests: 0, maxSuccess: 1 }}
    />
  )

  expect(
    screen.getByRole('spinbutton', {
      name: 'Max Requests (including failures)',
    })
  ).toHaveValue(0)
  expect(
    screen.getByRole('spinbutton', { name: 'Max Successful Requests' })
  ).toHaveValue(1)
})
