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
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import {
  loadMessages,
  saveMessages,
} from '@/features/playground/lib/storage/storage'
import type { Message } from '@/features/playground/types'
import { FormNavigationGuard } from '@/features/system-settings/components/form-navigation-guard'
import { api } from '@/lib/api'
import { useAuthStore, type AuthBundle } from '@/stores/auth-store'

import { SignOutDialog } from '../sign-out-dialog'

const bundle: AuthBundle = {
  access_token: 'access-token',
  token_type: 'Bearer',
  access_expires_at: Math.floor(Date.now() / 1000) + 600,
  user: { id: 7, username: 'shared-device-user', role: 1 },
  session: {
    sid: 'session-7',
    current: true,
    login_method: 'password',
    ip: '127.0.0.1',
    user_agent: 'test',
    created_at: 100,
    last_active_at: 100,
    expires_at: 1000,
  },
}

const privateChat: Message[] = [
  {
    key: 'private-chat',
    from: 'user',
    versions: [{ id: 'private-version', content: 'My private question' }],
  },
]

async function renderSignOutDialog() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const root = createRootRoute()
  const current = createRoute({
    getParentRoute: () => root,
    path: '/',
    component: () => (
      <>
        <FormNavigationGuard when />
        <SignOutDialog open onOpenChange={vi.fn()} />
      </>
    ),
  })
  const signedOut = createRoute({
    getParentRoute: () => root,
    path: '/sign-in',
    component: () => <h1>Sign in</h1>,
  })
  const router = createRouter({
    routeTree: root.addChildren([current, signedOut]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  await router.load()
  return router
}

function hasStoredChatFor(userId: number): boolean {
  useAuthStore.getState().auth.setUser({ id: userId, username: 'u', role: 1 })
  return loadMessages() !== null
}

beforeEach(() => {
  localStorage.clear()
  useAuthStore.getState().auth.setBundle(bundle)
  saveMessages(privateChat)
})

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
  useAuthStore.getState().auth.reset('idle')
})

test('signing out removes the signed-in user’s chat history from the device', async () => {
  vi.spyOn(api, 'post').mockResolvedValue({ data: { success: true } })
  const user = userEvent.setup()
  const router = await renderSignOutDialog()

  await user.click(screen.getByRole('button', { name: 'Sign out' }))

  await screen.findByRole('heading', { name: 'Sign in' })
  expect(router.history.length).toBe(1)
  expect(useAuthStore.getState().auth.user).toBeNull()
  expect(hasStoredChatFor(bundle.user.id)).toBe(false)
})

test.each([7, 8])(
  'a delayed sign-out does not clear a new session and its chat (user %i)',
  async (id) => {
    const next = {
      ...bundle,
      user: { ...bundle.user, id },
      session: { ...bundle.session, sid: 'new-session' },
    }
    const nextChat = [{ ...privateChat[0], key: 'current-chat' }]
    const request = vi.spyOn(api, 'post').mockImplementationOnce(async () => {
      useAuthStore.getState().auth.setBundle(next)
      saveMessages(nextChat)
      return { data: { success: true } }
    })
    const success = vi.spyOn(toast, 'success')
    const user = userEvent.setup()
    const router = await renderSignOutDialog()
    await user.click(screen.getByRole('button', { name: 'Sign out' }))

    expect(request).toHaveBeenCalledOnce()
    expect(useAuthStore.getState().auth.session).toEqual(next.session)
    expect(router.state.location.pathname).toBe('/')
    expect(loadMessages()).toEqual(nextChat)
    expect(success).not.toHaveBeenCalled()
    if (id !== bundle.user.id) {
      expect(hasStoredChatFor(bundle.user.id)).toBe(false)
    }
  }
)

test('a sign-out the server rejects keeps the chat history', async () => {
  vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: false, message: 'not signed out' },
  })
  const error = vi.spyOn(toast, 'error')
  const user = userEvent.setup()
  const router = await renderSignOutDialog()

  await user.click(screen.getByRole('button', { name: 'Sign out' }))

  await waitFor(() =>
    expect(error).toHaveBeenCalledWith('not signed out', expect.anything())
  )
  expect(router.state.location.pathname).toBe('/')
  expect(useAuthStore.getState().auth.user?.id).toBe(bundle.user.id)
  expect(loadMessages()).toEqual(privateChat)
})
