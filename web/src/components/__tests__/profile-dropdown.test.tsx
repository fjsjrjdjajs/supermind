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
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'

import {
  Sidebar,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from '@/components/ui/sidebar'
import { ThemeProvider } from '@/context/theme-provider'
import { formatQuota } from '@/lib/format'
import { useAuthStore } from '@/stores/auth-store'

import { ProfileDropdown } from '../profile-dropdown'
import { ThemeSwitch } from '../theme-switch'

const { getSelf } = vi.hoisted(() => ({ getSelf: vi.fn() }))
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getSelf,
}))

vi.mock('@/hooks/use-sidebar-config', () => ({
  useSidebarModuleVisibility: () => () => true,
}))

const SNAPSHOT_QUOTA = 1_000_000
const SERVER_QUOTA = 2_500_000

beforeAll(() => {
  Object.defineProperty(Element.prototype, 'getAnimations', {
    configurable: true,
    value: () => [],
  })
})

beforeEach(() => {
  useAuthStore.getState().auth.setUser({
    id: 7,
    username: 'root',
    role: 100,
    quota: SNAPSHOT_QUOTA,
  })
  getSelf.mockResolvedValue({
    success: true,
    data: { id: 7, username: 'root', role: 100, quota: SERVER_QUOTA },
  })
})

afterEach(() => {
  window.innerWidth = 1024
  getSelf.mockReset()
  useAuthStore.getState().auth.setUser(null)
})

function MobileAccount() {
  const { setOpenMobile } = useSidebar()
  return (
    <>
      <SidebarTrigger />
      <Sidebar>
        <ProfileDropdown
          variant='sidebar'
          onNavigate={() => setOpenMobile(false)}
        />
      </Sidebar>
    </>
  )
}

async function renderAccount(variant?: 'avatar' | 'sidebar' | 'mobile') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <SidebarProvider>
          {variant === 'mobile' ? (
            <MobileAccount />
          ) : (
            <ProfileDropdown variant={variant} />
          )}
        </SidebarProvider>
      ),
    }),
    history: createMemoryHistory({ initialEntries: ['/dashboard/overview'] }),
  })
  await router.load()
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
}

test('the sidebar account shows the name and the balance the server has now', async () => {
  await renderAccount('sidebar')

  const account = await screen.findByRole('button', { name: /root/ })
  await waitFor(() => {
    expect(account).toHaveTextContent(formatQuota(SERVER_QUOTA))
  })
  expect(getSelf).toHaveBeenCalledTimes(1)
})

test('the sidebar and wallet agree on a single unit of credit', async () => {
  getSelf.mockResolvedValueOnce({
    success: true,
    data: { id: 7, username: 'root', role: 100, quota: 1 },
  })
  await renderAccount('sidebar')
  expect(await screen.findByText('$0.000002')).toBeVisible()
})

test('the sidebar account menu carries language and theme', async () => {
  await renderAccount('sidebar')

  await userEvent.click(await screen.findByRole('button', { name: /root/ }))

  expect(
    await screen.findByRole('menuitem', { name: 'Language' })
  ).toBeInTheDocument()
  expect(screen.getByRole('menuitem', { name: 'Theme' })).toBeInTheDocument()
  expect(screen.getByRole('menuitem', { name: 'Sign out' })).toBeInTheDocument()

  await userEvent.click(screen.getByRole('menuitem', { name: 'Language' }))

  expect(
    await screen.findByRole('menuitemradio', {
      name: /Русский/,
      checked: false,
    })
  ).toBeInTheDocument()
  expect(
    screen.getByRole('menuitemradio', { name: /English/, checked: true })
  ).toBeVisible()
})

test('the header avatar menu leaves language and theme to the header', async () => {
  await renderAccount()

  await userEvent.click(await screen.findByRole('button'))

  expect(
    await screen.findByRole('menuitem', { name: 'Sign out' })
  ).toBeInTheDocument()
  expect(screen.queryByRole('menuitem', { name: 'Language' })).toBeNull()
  expect(screen.queryByRole('menuitem', { name: 'Theme' })).toBeNull()
  expect(getSelf).not.toHaveBeenCalled()
})

test('the mobile account can open sign-out confirmation and then follow a profile link', async () => {
  window.innerWidth = 390
  await renderAccount('mobile')
  const user = userEvent.setup()
  await user.click(
    await screen.findByRole('button', { name: 'Toggle Sidebar' })
  )
  const account = await screen.findByRole('button', { name: /root/ })
  await user.click(account)
  await user.click(await screen.findByRole('menuitem', { name: 'Sign out' }))
  expect(
    await screen.findByRole('alertdialog', { name: 'Sign out' })
  ).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  await user.click(account)
  const link = await screen.findByRole('menuitem', { name: 'Profile' })
  expect(link).toHaveAttribute('href', '/profile')
  await user.click(link)
  await waitFor(() =>
    expect(screen.queryByRole('dialog', { name: 'Sidebar' })).toBeNull()
  )
})

test('the theme menu exposes exactly one checked option after changing theme', async () => {
  const user = userEvent.setup()
  render(
    <ThemeProvider storageKey='test-menu-theme' defaultTheme='light'>
      <ThemeSwitch />
    </ThemeProvider>
  )
  await user.click(screen.getByRole('button', { name: 'Toggle theme' }))
  expect(
    screen.getByRole('menuitemradio', { name: 'Light', checked: true })
  ).toBeVisible()
  await user.click(screen.getByRole('menuitemradio', { name: 'Dark' }))
  await user.click(screen.getByRole('button', { name: 'Toggle theme' }))
  expect(
    screen.getByRole('menuitemradio', { checked: true })
  ).toHaveTextContent('Dark')
  expect(screen.getAllByRole('menuitemradio', { checked: false })).toHaveLength(
    2
  )
})
