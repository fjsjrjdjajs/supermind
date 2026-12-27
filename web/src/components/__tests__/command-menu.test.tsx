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
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest'

import {
  Drawer,
  DrawerContent,
  DrawerTitle,
  DrawerDescription,
} from '@/components/ui/drawer'
import { SearchProvider } from '@/context/search-provider'
import { ROLE } from '@/lib/roles'
import { STATUS_QUERY_KEY } from '@/lib/status-query'
import { useAuthStore } from '@/stores/auth-store'

import { CommandMenu } from '../command-menu'
import { Search } from '../search'

const adminEntries = ['Channels', 'Model metadata', 'Users', 'Redemption Codes']
const superAdminEntries = [
  'System Info',
  'Plugins',
  'Request processing',
  'System Settings',
]

// jsdom lacks the Web Animations API the menu's scroll area waits on.
const getAnimationsDescriptor = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  'getAnimations'
)

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'getAnimations', {
    configurable: true,
    value: () => [],
  })
})

afterAll(() => {
  if (getAnimationsDescriptor) {
    Object.defineProperty(
      HTMLElement.prototype,
      'getAnimations',
      getAnimationsDescriptor
    )
  } else {
    Reflect.deleteProperty(HTMLElement.prototype, 'getAnimations')
  }
})

afterEach(() => {
  vi.restoreAllMocks()
  useAuthStore.setState(useAuthStore.getInitialState(), true)
  window.localStorage.clear()
})

async function renderCommandMenu(
  role: number,
  sidebarModulesAdmin = '',
  path = '/dashboard/overview',
  children?: React.ReactNode
) {
  useAuthStore.getState().auth.setUser({ id: 1, username: 'alice', role })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  client.setQueryData(STATUS_QUERY_KEY, {
    SidebarModulesAdmin: sidebarModulesAdmin,
  })
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <SearchProvider>
          <Search />
          <CommandMenu />
          {children}
        </SearchProvider>
      ),
    }),
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  await router.load()
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
}

async function searchEntriesFor(role: number, sidebarModulesAdmin = '') {
  await renderCommandMenu(role, sidebarModulesAdmin)
  await userEvent.click(
    await screen.findByRole('button', { name: 'Search or command' })
  )
  const options = await screen.findAllByRole('option')
  return options.map((option) => option.textContent)
}

test('the search trigger announces the shortcut that opens the menu', () => {
  render(
    <SearchProvider>
      <Search />
    </SearchProvider>
  )

  const trigger = screen.getByRole('button', { name: 'Search or command' })
  expect(trigger).toHaveAttribute('aria-keyshortcuts', 'Control+K')
  expect(trigger).toHaveTextContent('Search or commandCtrl K')
})

test('Ctrl+K opens the command menu outside Apple devices', async () => {
  await renderCommandMenu(ROLE.USER)
  await screen.findByRole('button', { name: 'Search or command' })

  await userEvent.keyboard('{Control>}k{/Control}')

  expect(
    await screen.findByRole('dialog', { name: 'Command' })
  ).toBeInTheDocument()
})

test('on Apple devices ⌘K opens the command menu and closes it again', async () => {
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel')
  await renderCommandMenu(ROLE.USER)
  await screen.findByRole('button', { name: 'Search or command' })

  await userEvent.keyboard('{Meta>}k{/Meta}')
  expect(
    await screen.findByRole('dialog', { name: 'Command' })
  ).toBeInTheDocument()

  await userEvent.keyboard('{Meta>}k{/Meta}')
  await waitFor(() => {
    expect(screen.queryByRole('dialog', { name: 'Command' })).toBeNull()
  })
})

test('a Cyrillic keyboard layout opens the command menu with the K key', async () => {
  await renderCommandMenu(ROLE.USER)
  await screen.findByRole('button', { name: 'Search or command' })

  const event = new KeyboardEvent('keydown', {
    key: 'л',
    code: 'KeyK',
    ctrlKey: true,
    cancelable: true,
  })
  act(() => {
    window.dispatchEvent(event)
  })

  expect(event.defaultPrevented).toBe(true)
  expect(
    await screen.findByRole('dialog', { name: 'Command' })
  ).toBeInTheDocument()
})

test('the menu title names the open dialog and is not on the page while closed', async () => {
  await renderCommandMenu(ROLE.USER)
  const search = await screen.findByRole('button', {
    name: 'Search or command',
  })
  expect(screen.queryByText('Type a command or search')).not.toBeInTheDocument()

  await userEvent.click(search)

  const dialog = await screen.findByRole('dialog', { name: 'Command' })
  expect(dialog).toHaveAccessibleDescription('Type a command or search')
})

test('regular users only find their own console pages in search', async () => {
  const entries = await searchEntriesFor(ROLE.USER)

  expect(entries).toEqual(
    expect.arrayContaining([
      'API Keys',
      'Models',
      'Usage Logs',
      'Wallet',
      'Profile',
    ])
  )
  for (const entry of [...adminEntries, ...superAdminEntries]) {
    expect(entries).not.toContain(entry)
  }
})

test('admins find admin pages in search but not super admin pages', async () => {
  const entries = await searchEntriesFor(ROLE.ADMIN)

  expect(entries).toEqual(expect.arrayContaining(adminEntries))
  for (const entry of superAdminEntries) {
    expect(entries).not.toContain(entry)
  }
})

test('super admins find Request processing right after Plugins', async () => {
  const entries = await searchEntriesFor(ROLE.SUPER_ADMIN)

  expect(entries).toEqual(expect.arrayContaining(superAdminEntries))
  expect(entries.indexOf('Request processing')).toBe(
    entries.indexOf('Plugins') + 1
  )
})

test('pages hidden in the sidebar settings stay out of search', async () => {
  const entries = await searchEntriesFor(
    ROLE.USER,
    JSON.stringify({ personal: { enabled: true, topup: false } })
  )

  expect(entries).not.toContain('Wallet')
  expect(entries).toContain('Profile')
})

test('the only available drawing log is searchable under its own name', async () => {
  const entries = await searchEntriesFor(
    ROLE.USER,
    JSON.stringify({ console: { task: false, midjourney: true } })
  )
  expect(entries).not.toContain('Task Logs')
  expect(entries).toContain('Drawing Logs')
})

test('a settings page is found by its own name and reads "Section › Page"', async () => {
  await renderCommandMenu(
    ROLE.SUPER_ADMIN,
    '',
    '/system-settings/billing/currency'
  )
  await userEvent.click(
    await screen.findByRole('button', { name: 'Search or command' })
  )

  await userEvent.type(
    screen.getByPlaceholderText('Search system settings or choose a theme'),
    'Currency'
  )

  const options = await screen.findAllByRole('option')
  expect(options.map((option) => option.textContent)).toEqual([
    'Billing & PaymentCurrency & Display',
  ])
})

test('Ctrl+K leaves an open modal form and its draft in place', async () => {
  await renderCommandMenu(
    ROLE.ADMIN,
    '',
    '/models/vendors',
    <Drawer defaultOpen>
      <DrawerContent>
        <DrawerTitle>New vendor</DrawerTitle>
        <DrawerDescription>Vendor details</DrawerDescription>
        <input aria-label='Vendor name' />
      </DrawerContent>
    </Drawer>
  )
  const input = await screen.findByRole('textbox', { name: 'Vendor name' })
  input.focus()
  await userEvent.keyboard('Acme')
  await userEvent.keyboard('{Control>}k{/Control}')
  expect(
    screen.queryByRole('dialog', { name: 'Command' })
  ).not.toBeInTheDocument()
  expect(input).toHaveValue('Acme')
  expect(input).toHaveFocus()
})
