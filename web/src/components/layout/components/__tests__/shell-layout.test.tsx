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
import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { useAuthStore, type AuthUser } from '@/stores/auth-store'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { AuthenticatedLayout } from '../authenticated-layout'

vi.mock('../app-header', () => ({
  AppHeader: () => <header />,
}))

vi.mock('../app-sidebar', () => ({
  AppSidebar: () => <nav aria-label='Sidebar' />,
}))

vi.mock('@/components/command-menu', () => ({
  CommandMenu: () => null,
}))

vi.mock('../status-bar', () => ({
  StatusBar: (props: { className?: string }) => (
    <footer aria-label='Status bar' className={props.className} />
  ),
}))

beforeEach(() => {
  useAuthStore.getState().auth.setUser({ id: 1 } as AuthUser)
})

afterEach(() => {
  useAuthStore.getState().auth.reset()
  useSystemConfigStore
    .getState()
    .setConfig({ footerHtml: undefined, docsLink: undefined })
})

function renderLayout() {
  return render(
    <AuthenticatedLayout>
      <p>Page</p>
    </AuthenticatedLayout>
  )
}

test('points the skip link at a main region that leaves the header out', () => {
  renderLayout()

  const main = screen.getByRole('main')
  expect(screen.getByRole('link', { name: 'Skip to Main' })).toHaveAttribute(
    'href',
    `#${main.id}`
  )
  expect(main).toHaveAttribute('tabindex', '-1')
  expect(main).toHaveTextContent('Page')
  expect(main).not.toContainElement(screen.getByRole('banner'))
})

test('stacks the header above the main region in a full-height column beside the sidebar', () => {
  renderLayout()

  const column = screen.getByRole('banner').parentElement as HTMLElement
  expect(column).toContainElement(screen.getByRole('main'))
  expect(column).not.toContainElement(
    screen.getByRole('navigation', { name: 'Sidebar' })
  )
  expect(column).toHaveClass('h-svh', 'min-w-0', 'flex-1', 'flex-col')
})

test('bounds the main region so each page scrolls inside it', () => {
  renderLayout()

  expect(screen.getByRole('main')).toHaveClass(
    'min-h-0',
    'flex-1',
    'overflow-hidden'
  )
})

test('ends the workspace column with the status bar, below the main region, on desktop only', () => {
  renderLayout()

  const statusBar = screen.getByRole('contentinfo', { name: 'Status bar' })
  const column = screen.getByRole('main').parentElement as HTMLElement
  expect(column.lastElementChild).toBe(statusBar)
  expect(screen.getByRole('main')).not.toContainElement(statusBar)
  expect(statusBar).toHaveClass('hidden', 'md:flex')
})

test('shows the admin footer as its own row only on a phone, where the status bar is hidden', () => {
  useSystemConfigStore.getState().setConfig({
    footerHtml: '© 2026 Acme',
    docsLink: 'https://docs.example.com',
  })
  renderLayout()

  const footer = screen
    .getByText('© 2026 Acme')
    .closest('footer') as HTMLElement
  expect(footer).not.toHaveAccessibleName('Status bar')
  expect(footer).toHaveClass('md:hidden')
  expect(footer.querySelector('a')).toBeNull()
})

test('a configured docs link alone leaves no empty phone footer in the workspace', () => {
  useSystemConfigStore
    .getState()
    .setConfig({ docsLink: 'https://docs.example.com' })
  renderLayout()
  expect(screen.getByRole('main').querySelector('footer')).toBeNull()
})
