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
  RouterProvider,
} from '@tanstack/react-router'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

import { ThemeProvider } from '@/context/theme-provider'
import { api } from '@/lib/api'

import { SetupWizard } from '../setup-wizard'

afterEach(() => {
  localStorage.clear()
  document.documentElement.classList.remove('dark', 'light')
})

it('moves the current-step announcement to the administrator step after Next', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: { status: false, root_init: false, database_type: 'sqlite' },
    },
  })
  const client = new QueryClient()
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => <SetupWizard setupToken='printed-token' />,
    }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  const user = userEvent.setup()
  render(
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <RouterProvider router={router} />
      </ThemeProvider>
    </QueryClientProvider>
  )
  const next = await screen.findByRole('button', { name: 'Next' })
  expect(screen.getByRole('listitem', { current: 'step' })).toHaveTextContent(
    'Database check'
  )
  await user.click(next)
  expect(screen.getByRole('listitem', { current: 'step' })).toHaveTextContent(
    'Administrator account'
  )
  const username = screen.getByRole('textbox', {
    name: 'Administrator username',
  })
  await user.type(username, 'я'.repeat(12))
  expect(username).not.toBeInvalid()
  await user.keyboard('я')
  expect(username).toHaveAccessibleDescription(
    'Username must be 12 characters or fewer'
  )
  await user.type(screen.getByLabelText('Password'), 'Forest7!Lake')
  await user.type(screen.getByLabelText('Confirm password'), 'Forest7!Lake')
  await user.click(next)
  expect(username).toBeInvalid()
  await user.click(username)
  await user.keyboard('{End}{Backspace}')
  expect(username).not.toBeInvalid()
  await user.click(next)
  expect(screen.getByRole('listitem', { current: 'step' })).toHaveTextContent(
    'Review & initialize'
  )
  const submit = screen.getByRole('button', { name: 'Initialize system' })
  const actions = submit.closest('[role="group"]')
  expect(actions).toHaveClass('flex-wrap')
  expect(actions).toContainElement(screen.getByRole('button', { name: 'Back' }))
})

it('rules the steps off with a hairline and marks only the current one with the brand rule', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: { status: false, root_init: false, database_type: 'sqlite' },
    },
  })
  const router = createRouter({
    routeTree: createRootRoute({ component: SetupWizard }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ThemeProvider>
        <RouterProvider router={router} />
      </ThemeProvider>
    </QueryClientProvider>
  )
  await screen.findByRole('button', { name: 'Next' })
  const steps = screen.getAllByRole('listitem')
  expect(steps).toHaveLength(3)
  expect(steps[0]).toHaveAttribute('aria-current', 'step')
  expect(steps[0]).toHaveClass('border-t-2', 'border-brand')
  for (const step of steps.slice(1)) {
    expect(step).toHaveClass('border-t-2')
    expect(step).not.toHaveClass('border-brand')
  }
})

it('lets the administrator pick the theme before the first login, beside the language', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: { status: false, root_init: false, database_type: 'sqlite' },
    },
  })
  const router = createRouter({
    routeTree: createRootRoute({ component: SetupWizard }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  const user = userEvent.setup()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ThemeProvider>
        <RouterProvider router={router} />
      </ThemeProvider>
    </QueryClientProvider>
  )
  await screen.findByRole('button', { name: 'Next' })
  const language = screen.getByRole('button', { name: 'Change language' })
  const theme = screen.getByRole('button', { name: 'Toggle theme' })
  expect(theme.parentElement).toBe(language.parentElement)

  await user.click(theme)
  await user.click(await screen.findByRole('menuitemradio', { name: 'Dark' }))
  expect(document.documentElement).toHaveClass('dark')

  await user.click(theme)
  await user.click(await screen.findByRole('menuitemradio', { name: 'Light' }))
  expect(document.documentElement).not.toHaveClass('dark')
})
