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
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, assert, beforeEach, expect, test, vi } from 'vitest'

import {
  loadMessages,
  saveMessages,
} from '@/features/playground/lib/storage/storage'
import { api } from '@/lib/api'
import { useAuthStore, type LoginSession } from '@/stores/auth-store'

import { LoginSessionsCard } from '../login-sessions-card'

const { navigate } = vi.hoisted(() => ({ navigate: vi.fn() }))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useNavigate: () => navigate,
}))

const currentSession: LoginSession = {
  sid: 'session-7',
  current: true,
  login_method: 'password',
  ip: '127.0.0.1',
  user_agent: 'test',
  created_at: 100,
  last_active_at: 100,
  expires_at: 1000,
}

const bundle = {
  access_token: 'access-token',
  token_type: 'Bearer',
  access_expires_at: Math.floor(Date.now() / 1000) + 600,
  user: { id: 7, username: 'shared-device-user', role: 1 },
  session: currentSession,
}

beforeEach(() => {
  localStorage.clear()
  useAuthStore.getState().auth.setBundle(bundle)
  saveMessages([
    {
      key: 'private-chat',
      from: 'user',
      versions: [{ id: 'private-version', content: 'My private question' }],
    },
  ])
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: [currentSession] },
  })
  vi.spyOn(api, 'delete').mockResolvedValue({ data: { success: true } })
})

afterEach(() => {
  navigate.mockReset()
  vi.restoreAllMocks()
  localStorage.clear()
  useAuthStore.getState().auth.reset('idle')
})

test('signing out this device removes the user’s chat history from it', async () => {
  const user = userEvent.setup()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LoginSessionsCard />
    </QueryClientProvider>
  )

  await user.click(await screen.findByRole('button', { name: 'Sign out' }))
  const dialog = await screen.findByRole('alertdialog')
  await user.click(within(dialog).getByRole('button', { name: 'Sign out' }))

  await waitFor(() =>
    expect(navigate).toHaveBeenCalledWith({ to: '/sign-in', replace: true })
  )
  useAuthStore.getState().auth.setUser({ id: 7, username: 'u', role: 1 })
  expect(loadMessages()).toBeNull()
})

test('revoking a different session keeps the active login and its chat', async () => {
  const other = { ...currentSession, sid: 'other', current: false }
  vi.spyOn(api, 'get').mockResolvedValueOnce({
    data: { success: true, data: [other, currentSession] },
  })
  const client = new QueryClient()
  const user = userEvent.setup()
  render(
    <QueryClientProvider client={client}>
      <LoginSessionsCard />
    </QueryClientProvider>
  )
  await user.click(await screen.findByRole('button', { name: 'Revoke' }))
  const dialog = await screen.findByRole('alertdialog')
  await user.click(within(dialog).getByRole('button', { name: 'Revoke' }))
  await waitFor(() => expect(client.isMutating()).toBe(0))

  expect(vi.mocked(api.delete).mock.calls.map(([url]) => url)).toEqual([
    '/api/user/sessions/other',
  ])
  expect(navigate).not.toHaveBeenCalled()
  expect(useAuthStore.getState().auth.session).toEqual(currentSession)
  expect(loadMessages()?.[0]?.key).toBe('private-chat')
})

test('a late device revocation cannot clear another account or its messages', async () => {
  const client = new QueryClient()
  const next = {
    ...bundle,
    user: { ...bundle.user, id: 8 },
    session: { ...currentSession, sid: 'next-session' },
  }
  const nextChat = [
    {
      key: 'new-chat',
      from: 'user' as const,
      versions: [{ id: 'new-version', content: 'New local draft' }],
    },
  ]
  const remove = vi.spyOn(api, 'delete').mockImplementationOnce(async () => {
    useAuthStore.getState().auth.setBundle(next)
    saveMessages(nextChat)
    return { data: { success: true } }
  })
  const user = userEvent.setup()
  render(
    <QueryClientProvider client={client}>
      <LoginSessionsCard />
    </QueryClientProvider>
  )
  await user.click(await screen.findByRole('button', { name: 'Sign out' }))
  const dialog = await screen.findByRole('alertdialog')
  await user.click(within(dialog).getByRole('button', { name: 'Sign out' }))
  await waitFor(() => expect(client.isMutating()).toBe(0))

  expect(remove).toHaveBeenCalledOnce()
  expect(useAuthStore.getState().auth.session).toEqual(next.session)
  expect(navigate).not.toHaveBeenCalled()
  expect(loadMessages()).toEqual(nextChat)
  useAuthStore.getState().auth.setUser(bundle.user)
  expect(loadMessages()).toBeNull()
})

test('similar browser sessions expand individually and only the selected sign-in is revoked', async () => {
  const user = userEvent.setup()
  const chrome = 'Mozilla/5.0 (X11; Linux x86_64) Chrome/133.0'
  const first = {
    ...currentSession,
    user_agent: chrome,
    current: false,
    ip: '192.0.2.1',
    sid: 'first',
  }
  const second = {
    ...first,
    ip: '192.0.2.2',
    sid: 'second',
    login_method: 'passkey',
  }
  const current = { ...currentSession, user_agent: chrome }
  const firefox = {
    ...first,
    user_agent: 'Mozilla/5.0 (X11; Linux x86_64) Firefox/130.0',
    sid: 'firefox',
    ip: '192.0.2.3',
  }
  vi.mocked(api.get)
    .mockResolvedValueOnce({
      data: { success: true, data: [current, first, firefox, second] },
    })
    .mockResolvedValue({
      data: { success: true, data: [current, first, firefox] },
    })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LoginSessionsCard />
    </QueryClientProvider>
  )

  const group = await screen.findByRole('button', {
    name: /Chrome · Linux.*Sessions: 2/,
  })
  expect(group).toHaveAttribute('aria-expanded', 'false')
  expect(screen.getByText('Current')).toBeVisible()
  expect(screen.getByText(/127\.0\.0\.1/)).toBeVisible()
  expect(screen.getByText('Firefox · Linux')).toBeVisible()
  expect(screen.queryByText(/192\.0\.2\.2/)).toBeNull()

  group.focus()
  await user.keyboard('{Enter}')
  expect(group).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByText('192.0.2.1').closest('li')).toHaveTextContent(
    'Password'
  )
  const row = screen.getByText('192.0.2.2').closest('li')
  assert.isNotNull(row)
  expect(within(row).getByText('Passkey')).toBeVisible()
  expect(within(row).getByText('Last active')).toBeVisible()
  expect(within(row).getByText('Expires')).toBeVisible()
  const revoke = within(row).getByRole('button', { name: 'Revoke' })
  await user.click(revoke)
  let dialog = await screen.findByRole('alertdialog')
  expect(within(dialog).getByText('192.0.2.2')).toBeVisible()
  expect(within(dialog).getByText('Passkey')).toBeVisible()
  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  await waitFor(() => expect(revoke).toHaveFocus())
  expect(api.delete).not.toHaveBeenCalled()

  await user.keyboard('{Enter}')
  dialog = await screen.findByRole('alertdialog')
  await user.click(within(dialog).getByRole('button', { name: 'Revoke' }))
  await waitFor(() => expect(screen.queryByText(/192\.0\.2\.2/)).toBeNull())
  expect(vi.mocked(api.delete).mock.calls.map(([url]) => url)).toEqual([
    '/api/user/sessions/second',
  ])
  expect(screen.getByText('192.0.2.1').closest('li')).toHaveTextContent(
    'Password'
  )
  await waitFor(() =>
    expect(
      screen.getByRole('heading', { name: 'Login sessions' })
    ).toHaveFocus()
  )
})

test('the revoke confirmation identifies same-network sign-ins created seconds apart', async () => {
  const ip = '2001:db8:1111:2222:3333:4444:5555:6666'
  const first = {
    ...currentSession,
    current: false,
    sid: 'private-first-session',
    user_agent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/133.0',
    ip,
    created_at: new Date(2026, 11, 15, 12, 30, 1).getTime() / 1000,
    last_active_at: new Date(2026, 11, 15, 14).getTime() / 1000,
    expires_at: new Date(2027, 0, 15, 14).getTime() / 1000,
  }
  const second = {
    ...first,
    sid: 'private-second-session',
    created_at: first.created_at + 1,
  }
  vi.mocked(api.get).mockResolvedValue({
    data: { success: true, data: [first, second] },
  })
  const user = userEvent.setup()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LoginSessionsCard />
    </QueryClientProvider>
  )
  await user.click(await screen.findByRole('button', { name: /Sessions: 2/ }))
  const row = screen.getByText(/2026-12-15 12:30:02/).closest('li')
  assert.isNotNull(row)
  const expiry = within(row).getByText('Expires').nextElementSibling
  assert.isNotNull(expiry)
  await user.click(within(row).getByRole('button', { name: 'Revoke' }))
  const dialog = await screen.findByRole('alertdialog')
  expect(dialog).toHaveTextContent(ip)
  expect(dialog).toHaveTextContent('2026-12-15 12:30:02')
  expect(dialog).not.toHaveTextContent('2026-12-15 12:30:01')
  expect(dialog).not.toHaveTextContent('private-second-session')
  expect(within(dialog).getByText(expiry.textContent)).toBeVisible()
  await user.click(within(dialog).getByRole('button', { name: 'Revoke' }))
  expect(vi.mocked(api.delete).mock.calls.map(([url]) => url)).toEqual([
    '/api/user/sessions/private-second-session',
  ])
})
