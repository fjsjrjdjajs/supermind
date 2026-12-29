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
import { expect, it } from 'vitest'

import { SignUpForm } from '../sign-up/components/sign-up-form'

function renderSignUp() {
  const client = new QueryClient()
  client.setQueryData(['status'], {})
  const router = createRouter({
    routeTree: createRootRoute({ component: SignUpForm }),
    history: createMemoryHistory(),
  })
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
}

it('shows and clears the username length error while typing before submitting', async () => {
  renderSignUp()
  const user = userEvent.setup()
  const field = await screen.findByRole('textbox', { name: 'Username' })
  await user.click(field)
  await user.paste('я'.repeat(20))
  expect(field).not.toBeInvalid()
  await user.keyboard('я')
  expect(field).toHaveAccessibleDescription(
    'Username must be 20 characters or fewer'
  )
  await user.keyboard('{Backspace}')
  expect(field).not.toBeInvalid()
})

it('only reveals the password field whose toggle was pressed', async () => {
  renderSignUp()
  const user = userEvent.setup()
  const [togglePassword, toggleConfirmation] = await screen.findAllByRole(
    'button',
    { name: 'Show password' }
  )
  const password = screen.getByLabelText('Password')
  const confirmation = screen.getByLabelText('Confirm password')
  await user.click(togglePassword)
  expect(password).toHaveAttribute('type', 'text')
  expect(confirmation).toHaveAttribute('type', 'password')
  await user.click(togglePassword)
  await user.click(toggleConfirmation)
  expect(password).toHaveAttribute('type', 'password')
  expect(confirmation).toHaveAttribute('type', 'text')
})
