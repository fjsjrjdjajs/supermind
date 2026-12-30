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
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'

import type { User } from '../../types'
import { UsersMutateDrawer } from '../users-mutate-drawer'
import { UsersProvider } from '../users-provider'

const target: User = {
  id: 2,
  username: 'managed-admin',
  display_name: 'Managed admin',
  role: 10,
  status: 1,
  quota: 0,
  used_quota: 0,
  request_count: 0,
  group: 'default',
}
const label = "View other accounts' audit logs"
const description =
  'View audit records from user and admin roles. Root records are always excluded.'

function renderPermissions(viewerRole: number, allowed?: boolean) {
  useAuthStore
    .getState()
    .auth.setUser({ id: 1, username: 'operator', role: viewerRole })
  const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/authz/catalog') {
      return {
        data: {
          success: true,
          data: {
            resources: [
              {
                resource: 'audit',
                label_key: 'Audit Logs',
                actions: [
                  {
                    action: 'read',
                    label_key: label,
                    description_key: description,
                  },
                ],
              },
            ],
            roles: [{ key: 'admin', grants: { audit: { read: false } } }],
          },
        },
      }
    }
    if (url === '/api/group/') {
      return { data: { success: true, data: ['default'] } }
    }
    if (url === '/api/verify/methods') {
      return {
        data: {
          success: true,
          data: {
            scope: 'admin.user.update',
            methods: [{ method: '2fa', available: true }],
            oauth_providers: [],
            password_encryption_enabled: false,
          },
        },
      }
    }
    return {
      data: {
        success: true,
        data: {
          ...target,
          admin_permissions:
            allowed === undefined ? {} : { audit: { read: allowed } },
        },
      },
    }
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
          currentRow={target}
        />
      </UsersProvider>
    </QueryClientProvider>
  )
  return get
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  useAuthStore.getState().auth.reset()
})

it.each([undefined, true])(
  'root can save an audit grant or revocation after step-up verification (previous=%s)',
  async (allowed) => {
    const put = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true } })
    vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        success: true,
        data: {
          proof_token: 'update-proof',
          method: '2fa',
          scope: 'admin.user.update',
          expires_at: Math.floor(Date.now() / 1000) + 60,
        },
      },
    })
    renderPermissions(100, allowed)
    await screen.findByDisplayValue('Managed admin')
    const toggle = await screen.findByRole('button', { name: label })
    await waitFor(() =>
      expect(toggle).toHaveAttribute('aria-pressed', String(!!allowed))
    )
    expect(toggle).toHaveAccessibleDescription(description)
    await userEvent.click(toggle)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    // The permission matrix changed, so the save waits for verification.
    expect(put).not.toHaveBeenCalled()
    await userEvent.type(
      await screen.findByLabelText('Authenticator code or backup code'),
      '123456'
    )
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }))
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith(
        '/api/user/',
        expect.objectContaining({
          id: 2,
          admin_permissions: { audit: { read: !allowed } },
        }),
        expect.objectContaining({
          headers: { 'X-Security-Proof': 'update-proof' },
          singleUseAuthorization: true,
        })
      )
    )
  }
)

it('root saving an administrator without changing permissions or password does not verify', async () => {
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const get = renderPermissions(100, true)
  const displayName = await screen.findByDisplayValue('Managed admin')
  await userEvent.clear(displayName)
  await userEvent.type(displayName, 'Renamed admin')
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith(
      '/api/user/',
      expect.objectContaining({ id: 2, display_name: 'Renamed admin' }),
      {}
    )
  )
  expect(put.mock.calls[0][1]).not.toHaveProperty('admin_permissions')
  expect(get).not.toHaveBeenCalledWith('/api/verify/methods', expect.anything())
})

it('admin cannot edit the audit permission even when the catalog is available', async () => {
  renderPermissions(10)
  await screen.findByDisplayValue('Managed admin')
  expect(screen.queryByRole('button', { name: label })).not.toBeInTheDocument()
})

it.each(['edit', 'create', 'failed load'])(
  'ignores a late response from a previous user during %s',
  async (mode) => {
    useAuthStore
      .getState()
      .auth.setUser({ id: 1, username: 'operator', role: 100 })
    const next = {
      ...target,
      id: 3,
      role: 1,
      username: 'second',
      display_name: 'Second user',
    }
    let release!: () => void
    const pending = new Promise<void>((resolve) => {
      release = resolve
    })
    const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/user/2') {
        await pending
        return { data: { success: true, data: target } }
      }
      if (url === '/api/user/3') {
        return mode === 'failed load'
          ? { data: { success: false, message: 'Load failed' } }
          : { data: { success: true, data: next } }
      }
      if (url === '/api/group/') {
        return { data: { success: true, data: ['default'] } }
      }
      return { data: { success: true, data: { resources: [], roles: [] } } }
    })
    const put = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true } })
    const client = new QueryClient()
    const view = (row?: User) => (
      <QueryClientProvider client={client}>
        <UsersProvider>
          <UsersMutateDrawer open currentRow={row} onOpenChange={vi.fn()} />
        </UsersProvider>
      </QueryClientProvider>
    )
    const { rerender } = render(view(target))
    await waitFor(() => expect(get).toHaveBeenCalledWith('/api/user/2'))
    rerender(view(mode === 'create' ? undefined : next))
    if (mode === 'edit') await screen.findByDisplayValue('Second user')
    if (mode === 'failed load') {
      await waitFor(() => expect(get).toHaveBeenCalledWith('/api/user/3'))
    }
    await act(async () => {
      release()
      await pending
    })
    expect(screen.queryByDisplayValue('Managed admin')).not.toBeInTheDocument()
    if (mode === 'create') {
      expect(screen.getByRole('button', { name: 'Create' })).toBeEnabled()
      return
    }
    const save = screen.getByRole('button', { name: 'Save' })
    if (mode === 'failed load') {
      expect(save).toBeDisabled()
      expect(put).not.toHaveBeenCalled()
      return
    }
    expect(screen.getByDisplayValue('Second user')).toBeVisible()
    await userEvent.click(save)
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith(
        '/api/user/',
        expect.objectContaining({ id: 3, display_name: 'Second user' }),
        {}
      )
    )
  }
)

it('refreshes only the balance while the administrator edits a profile', async () => {
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  vi.spyOn(api, 'post').mockResolvedValue({ data: { success: true } })
  const get = renderPermissions(100, false)
  const name = await screen.findByDisplayValue('Managed admin')
  const note = screen.getByPlaceholderText(
    'Admin notes (only visible to admins)'
  )
  await userEvent.clear(name)
  await userEvent.type(name, 'Draft name')
  await userEvent.type(note, 'Unsubmitted')
  await userEvent.click(screen.getByRole('button', { name: 'Adjust Balance' }))
  await userEvent.type(screen.getByRole('spinbutton'), '2')
  get.mockResolvedValueOnce({
    data: {
      success: true,
      data: {
        ...target,
        quota: 1000000,
        admin_permissions: { audit: { read: true } },
      },
    },
  })
  await userEvent.click(screen.getByRole('button', { name: 'Confirm' }))
  await waitFor(() =>
    expect(screen.getByRole('textbox', { name: 'Balance (USD)' })).toHaveValue(
      '2'
    )
  )
  expect(name).toHaveValue('Draft name')
  expect(note).toHaveValue('Unsubmitted')
  expect(screen.getByRole('button', { name: label })).toHaveAttribute(
    'aria-pressed',
    'false'
  )
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(put).toHaveBeenCalledOnce())
  const payload = put.mock.calls[0][1]
  expect(payload).toMatchObject({
    display_name: 'Draft name',
    remark: 'Unsubmitted',
    original_profile: {
      username: target.username,
      display_name: target.display_name,
      remark: '',
      group: 'default',
    },
  })
  expect(payload).not.toHaveProperty('admin_permissions')
  expect(payload).not.toHaveProperty('quota')
})

it('rechecks a balance changed in another session without resubmitting or losing drafts', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: false,
      message_key:
        'The balance has changed. Check the new balance and confirm again.',
    },
  })
  const get = renderPermissions(100, false)
  const name = await screen.findByDisplayValue('Managed admin')
  await userEvent.type(name, ' draft')
  await userEvent.click(screen.getByRole('button', { name: 'Adjust Balance' }))
  await userEvent.click(screen.getByRole('button', { name: 'Override' }))
  const amount = screen.getByRole('spinbutton')
  await userEvent.type(amount, '10000')
  get.mockResolvedValueOnce({ data: { success: false } })
  await userEvent.click(screen.getByRole('button', { name: 'Confirm' }))
  const retry = await screen.findByRole('button', { name: 'Retry' })
  expect(amount).toBeDisabled()
  get.mockResolvedValueOnce({
    data: { success: true, data: { ...target, quota: -500_000 } },
  })
  await userEvent.click(retry)
  await waitFor(() => expect(amount).toBeEnabled())
  expect(amount).toHaveValue(10000)
  expect(screen.getByText(/Current Balance/)).toHaveTextContent(
    /-\$1\s*→\s*\$10,000/
  )
  expect(screen.getByRole('button', { name: 'Confirm' })).toBeEnabled()
  expect(post).toHaveBeenCalledOnce()
  expect(post).toHaveBeenCalledWith(
    '/api/user/manage',
    expect.objectContaining({
      original_quota: 0,
      mode: 'override',
      value: 5_000_000_000,
    })
  )
  await userEvent.keyboard('{Escape}')
  expect(name).toHaveValue('Managed admin draft')
})

it('retries only the balance read if the adjustment succeeded but its refresh failed', async () => {
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true } })
  const get = renderPermissions(100, false)
  await screen.findByDisplayValue('Managed admin')
  const note = screen.getByPlaceholderText(
    'Admin notes (only visible to admins)'
  )
  await userEvent.type(note, 'Unsubmitted')
  await userEvent.click(screen.getByRole('button', { name: 'Adjust Balance' }))
  await userEvent.type(screen.getByRole('spinbutton'), '2')
  get.mockResolvedValueOnce({ data: { success: false } })
  await userEvent.click(screen.getByRole('button', { name: 'Confirm' }))
  const retry = await screen.findByRole('button', { name: 'Retry' })
  expect(screen.getByRole('textbox', { name: 'Balance (USD)' })).toHaveValue(
    '—'
  )
  expect(
    screen.queryByRole('button', { name: 'Adjust Balance' })
  ).not.toBeInTheDocument()
  get.mockResolvedValueOnce({
    data: { success: true, data: { ...target, quota: 1000000 } },
  })
  await userEvent.click(retry)
  await waitFor(() =>
    expect(screen.getByRole('textbox', { name: 'Balance (USD)' })).toHaveValue(
      '2'
    )
  )
  expect(screen.getByRole('button', { name: 'Adjust Balance' })).toBeEnabled()
  expect(post).toHaveBeenCalledOnce()
  expect(note).toHaveValue('Unsubmitted')
})
