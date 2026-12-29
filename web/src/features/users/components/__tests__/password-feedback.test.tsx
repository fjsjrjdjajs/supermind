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
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'

import type { User } from '../../types'
import { UsersMutateDrawer } from '../users-mutate-drawer'
import { UsersProvider } from '../users-provider'

const target: User = {
  id: 2,
  username: 'managed-user',
  display_name: 'Managed user',
  role: 1,
  status: 1,
  quota: 0,
  used_quota: 0,
  request_count: 0,
  group: 'default',
}

function renderDrawer(currentRow?: User) {
  useAuthStore.getState().auth.setUser({ id: 1, username: 'root', role: 100 })
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/authz/catalog') {
      return { data: { success: true, data: { resources: [], roles: [] } } }
    }
    if (url === '/api/group/') {
      return { data: { success: true, data: ['default'] } }
    }
    return { data: { success: true, data: target } }
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <UsersProvider>
        <UsersMutateDrawer
          open
          onOpenChange={() => undefined}
          currentRow={currentRow}
        />
      </UsersProvider>
    </QueryClientProvider>
  )
}

afterEach(() => {
  vi.restoreAllMocks()
  useAuthStore.getState().auth.reset()
})

it('protects edited user details on Escape even without a password change', async () => {
  const user = userEvent.setup()
  renderDrawer(target)
  const name = await screen.findByDisplayValue('Managed user')
  await user.type(name, ' draft{Escape}')
  await user.click(await screen.findByRole('button', { name: 'Stay' }))
  expect(name).toHaveValue('Managed user draft')
  expect(screen.getByLabelText('Password')).toHaveValue('')
})

it('editing a user shows password strength only after a new password is typed', async () => {
  const user = userEvent.setup()
  renderDrawer(target)
  const password = await screen.findByLabelText('Password')
  expect(
    screen.queryByRole('meter', { name: 'Password strength' })
  ).not.toBeInTheDocument()
  expect(password.getAttribute('aria-describedby')).not.toContain(
    'user-password-strength'
  )

  await user.type(password, 'new password')

  expect(
    screen.getByRole('meter', { name: 'Password strength' })
  ).toBeInTheDocument()
  expect(password.getAttribute('aria-describedby')).toContain(
    'user-password-strength'
  )
})

it('creating a user shows the password requirement before anything is typed', async () => {
  renderDrawer()
  const password = await screen.findByLabelText('Password')

  expect(password).toHaveAccessibleDescription(
    expect.stringContaining('8–128 characters')
  )
})

it('creating a user reports the missing name and password on the first submit', async () => {
  const post = vi.spyOn(api, 'post')
  const user = userEvent.setup()
  renderDrawer()
  await user.click(screen.getByRole('button', { name: 'Create' }))

  expect(
    await screen.findByText(
      'Password must contain between 8 and 128 characters.'
    )
  ).toBeVisible()
  expect(screen.getByLabelText('Username')).toHaveAttribute(
    'aria-invalid',
    'true'
  )
  expect(post).not.toHaveBeenCalled()
})

it('editing a user without a new password keeps the current one', async () => {
  const put = vi.spyOn(api, 'put').mockResolvedValue({
    data: { success: true, data: target },
  })
  const user = userEvent.setup()
  renderDrawer(target)
  await screen.findByDisplayValue('managed-user')
  await user.click(screen.getByRole('button', { name: 'Save' }))

  await vi.waitFor(() => expect(put).toHaveBeenCalled())
  expect(
    screen.queryByText('Password must contain between 8 and 128 characters.')
  ).not.toBeInTheDocument()
})
