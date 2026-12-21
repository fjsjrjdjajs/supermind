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
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from '@tanstack/react-query'
import { act, render, renderHook, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { useSidebar } from '@/components/ui/sidebar'
import { useUpdateOption } from '@/features/system-settings/hooks/use-update-option'
import { api } from '@/lib/api'
import { mapStatusDataToConfig, statusQueryOptions } from '@/lib/status-query'
import { useAuthStore, type AuthUser } from '@/stores/auth-store'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { AuthenticatedLayout } from '../authenticated-layout'

vi.mock('../app-header', () => ({
  AppHeader: () => <header />,
}))

vi.mock('../app-sidebar', () => ({
  AppSidebar: () => {
    const { state, toggleSidebar, openMobile } = useSidebar()
    return (
      <nav aria-label='Sidebar' data-state={state}>
        <button
          type='button'
          aria-expanded={openMobile}
          onClick={toggleSidebar}
        >
          Toggle
        </button>
      </nav>
    )
  },
}))

vi.mock('@/components/command-menu', () => ({
  CommandMenu: () => null,
}))

vi.mock('../status-bar', () => ({
  StatusBar: () => null,
}))

const WIDE_QUERY = '(min-width: 1280px)'
const originalMatchMedia = window.matchMedia
const originalConfig = useSystemConfigStore.getState().config
let screenWidth = 1024
type ChangeListener = (event: MediaQueryListEvent) => void
const listeners = new Set<ChangeListener>()

function setMatchMedia(matchMedia: typeof window.matchMedia) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: matchMedia,
  })
}

function resizeTo(width: number) {
  act(() => {
    screenWidth = width
    window.innerWidth = width
    const event = { matches: width >= 1280 } as MediaQueryListEvent
    for (const listener of listeners) listener(event)
  })
}

beforeEach(() => {
  useAuthStore.getState().auth.setUser({ id: 1 } as AuthUser)
  // Only the wide-screen query follows the simulated width; every other
  // query keeps the shared test setup's answer.
  setMatchMedia((query: string) => {
    if (query !== WIDE_QUERY) return originalMatchMedia(query)
    return {
      ...originalMatchMedia(query),
      matches: screenWidth >= 1280,
      addEventListener: (_: string, listener: ChangeListener) => {
        listeners.add(listener)
      },
      removeEventListener: (_: string, listener: ChangeListener) => {
        listeners.delete(listener)
      },
    } as MediaQueryList
  })
})

afterEach(() => {
  useAuthStore.getState().auth.reset()
  useSystemConfigStore.setState({ config: originalConfig })
  setMatchMedia(originalMatchMedia)
  listeners.clear()
  document.cookie = 'sidebar_state=; path=/; max-age=0'
  document.cookie = 'sidebar_state_1=; path=/; max-age=0'
  document.cookie = 'sidebar_state_2=; path=/; max-age=0'
  screenWidth = 1024
  window.innerWidth = 1024
})

function renderLayoutAt(width: number) {
  screenWidth = width
  window.innerWidth = width
  return render(
    <AuthenticatedLayout>
      <p>Page</p>
    </AuthenticatedLayout>
  )
}

function sidebarState() {
  return screen
    .getByRole('navigation', { name: 'Sidebar' })
    .getAttribute('data-state')
}

test('starts as the icon rail from 768 to 1279 px', () => {
  renderLayoutAt(1024)
  expect(sidebarState()).toBe('collapsed')
})

test('starts expanded from 1280 px', () => {
  renderLayoutAt(1280)
  expect(sidebarState()).toBe('expanded')
})

test('follows the screen width until the user chooses', () => {
  renderLayoutAt(1440)
  resizeTo(1180)
  expect(sidebarState()).toBe('collapsed')
  resizeTo(1366)
  expect(sidebarState()).toBe('expanded')
})

test('keeps the state the user chose at every width', async () => {
  renderLayoutAt(1024)
  await userEvent.click(screen.getByRole('button', { name: 'Toggle' }))
  expect(sidebarState()).toBe('expanded')
  expect(document.cookie).toContain('sidebar_state_1=true')

  resizeTo(900)
  expect(sidebarState()).toBe('expanded')
})

test('opens collapsed on a wide screen when the user collapsed it before', () => {
  document.cookie = 'sidebar_state_1=false; path=/'
  renderLayoutAt(1920)
  expect(sidebarState()).toBe('collapsed')
})

test('a wide sidebar follows the site default until the user chooses', async () => {
  const { setConfig } = useSystemConfigStore.getState()
  setConfig(mapStatusDataToConfig({ default_collapse_sidebar: true }))
  const view = renderLayoutAt(1440)
  const page = screen.getByText('Page')
  expect(sidebarState()).toBe('collapsed')
  expect(document.cookie).not.toContain('sidebar_state_1=')

  act(() =>
    setConfig(mapStatusDataToConfig({ default_collapse_sidebar: false }))
  )
  expect(sidebarState()).toBe('expanded')
  expect(screen.getByText('Page')).toBe(page)
  act(() =>
    setConfig(mapStatusDataToConfig({ default_collapse_sidebar: true }))
  )
  expect(sidebarState()).toBe('collapsed')

  await userEvent.click(screen.getByRole('button', { name: 'Toggle' }))
  expect(sidebarState()).toBe('expanded')
  view.unmount()
  renderLayoutAt(1440)
  expect(sidebarState()).toBe('expanded')
})

test('keeps choices separate when accounts share a browser', async () => {
  document.cookie = 'sidebar_state=true; path=/'
  const client = new QueryClient()
  client.setQueryData(statusQueryOptions.queryKey, () => ({
    default_collapse_sidebar: false,
  }))
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const get = vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: { default_collapse_sidebar: true } },
  })
  const observer = renderHook(
    () => {
      useQuery(statusQueryOptions)
      return useUpdateOption()
    },
    {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    }
  )
  const update = { key: 'DefaultCollapseSidebar', value: true }
  await act(() => observer.result.current.saveOptions([update]))
  expect(put).toHaveBeenCalledWith('/api/option/', update)
  expect(get.mock.calls.map(([url]) => url)).toEqual(['/api/status'])
  observer.unmount()
  client.clear()

  renderLayoutAt(1440)
  expect(sidebarState()).toBe('collapsed')
  await userEvent.click(screen.getByRole('button', { name: 'Toggle' }))
  expect(sidebarState()).toBe('expanded')

  act(() => useAuthStore.getState().auth.setUser({ id: 2 } as AuthUser))
  expect(sidebarState()).toBe('collapsed')
  await userEvent.click(screen.getByRole('button', { name: 'Toggle' }))
  await userEvent.click(screen.getByRole('button', { name: 'Toggle' }))
  expect(document.cookie).toContain('sidebar_state_2=false')
  act(() => useAuthStore.getState().auth.setUser({ id: 1 } as AuthUser))
  expect(sidebarState()).toBe('expanded')
})

test('opening the mobile drawer keeps the desktop preference intact', async () => {
  document.cookie = 'sidebar_state_1=false; path=/'
  renderLayoutAt(390)
  const trigger = screen.getByRole('button', { name: 'Toggle' })
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
  await userEvent.click(trigger)
  expect(trigger.getAttribute('aria-expanded')).toBe('true')
  expect(sidebarState()).toBe('collapsed')
  expect(document.cookie).toContain('sidebar_state_1=false')
})
