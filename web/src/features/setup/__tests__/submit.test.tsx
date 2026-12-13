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
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

import { ThemeProvider } from '@/context/theme-provider'
import { api } from '@/lib/api'

import { SetupWizard } from '../setup-wizard'

afterEach(() => {
  vi.restoreAllMocks()
})

function renderWizard({
  rootInit = false,
  setupToken,
}: { rootInit?: boolean; setupToken?: string } = {}) {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: {
      success: true,
      data: { status: false, root_init: rootInit, database_type: 'sqlite' },
    },
  })
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => <SetupWizard setupToken={setupToken} />,
    }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ThemeProvider>
        <RouterProvider router={router} />
      </ThemeProvider>
    </QueryClientProvider>
  )
}

it('sends one setup request when Initialize system is double-clicked', async () => {
  const post = vi
    .spyOn(api, 'post')
    .mockReturnValue(new Promise(() => undefined))
  renderWizard({ setupToken: 'printed-token' })
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: 'Next' }))
  await user.type(
    screen.getByRole('textbox', { name: 'Administrator username' }),
    'root'
  )
  await user.type(screen.getByLabelText('Password'), 'Forest7!Lake')
  await user.type(screen.getByLabelText('Confirm password'), 'Forest7!Lake')
  await user.click(screen.getByRole('button', { name: 'Next' }))

  const initialize = screen.getByRole('button', { name: 'Initialize system' })
  fireEvent.click(initialize)
  fireEvent.click(initialize)

  await waitFor(() => expect(post).toHaveBeenCalled())
  expect(post).toHaveBeenCalledTimes(1)
  expect(post).toHaveBeenCalledWith('/api/setup', {
    setup_token: 'printed-token',
    username: 'root',
    password: 'Forest7!Lake',
    confirmPassword: 'Forest7!Lake',
  })
})

it('the administrator step reports the username and the password together', async () => {
  renderWizard({ setupToken: 'printed-token' })
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: 'Next' }))
  await user.click(screen.getByRole('button', { name: 'Next' }))

  expect(
    screen.getByRole('textbox', { name: 'Administrator username' })
  ).toHaveAttribute('aria-invalid', 'true')
  expect(
    screen.getByText('Password must contain between 8 and 128 characters.')
  ).toBeVisible()
})

it('the administrator step requires the setup token', async () => {
  renderWizard()
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: 'Next' }))
  await user.type(
    screen.getByRole('textbox', { name: 'Administrator username' }),
    'root'
  )
  await user.type(screen.getByLabelText('Password'), 'Forest7!Lake')
  await user.type(screen.getByLabelText('Confirm password'), 'Forest7!Lake')
  await user.click(screen.getByRole('button', { name: 'Next' }))

  expect(screen.getByRole('textbox', { name: 'Setup token' })).toHaveAttribute(
    'aria-invalid',
    'true'
  )
  expect(screen.getByText('Enter the setup token.')).toBeVisible()
  expect(
    screen.queryByRole('button', { name: 'Initialize system' })
  ).not.toBeInTheDocument()
})

it('an initialized administrator sends only the setup token', async () => {
  const post = vi
    .spyOn(api, 'post')
    .mockReturnValue(new Promise(() => undefined))
  renderWizard({ rootInit: true })
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: 'Next' }))
  await user.type(
    screen.getByRole('textbox', { name: 'Setup token' }),
    '  typed-token  '
  )
  await user.click(screen.getByRole('button', { name: 'Next' }))
  await user.click(screen.getByRole('button', { name: 'Initialize system' }))

  await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
  expect(post).toHaveBeenCalledWith('/api/setup', {
    setup_token: 'typed-token',
  })
})
