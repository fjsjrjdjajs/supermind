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
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'

import { Search } from '@/components/search'
import { SidebarProvider, SidebarTrigger } from '@/components/ui/sidebar'
import { SearchProvider } from '@/context/search-provider'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { AppSidebar } from '../app-sidebar'

vi.mock('@/hooks/use-sidebar-view', () => ({
  useSidebarView: () => ({ key: '__root', view: null, navGroups: [] }),
}))

vi.mock('../system-brand', () => ({
  SystemBrand: () => <div />,
}))

vi.mock('@/components/profile-dropdown', () => ({
  ProfileDropdown: (props: { variant?: string }) => (
    <div data-testid={`profile-dropdown-${props.variant}`} />
  ),
}))

beforeAll(() => {
  Object.defineProperty(Element.prototype, 'getAnimations', {
    configurable: true,
    value: () => [],
  })
})

function renderSidebar() {
  return render(
    <SearchProvider>
      <SidebarProvider>
        <Search />
        <SidebarTrigger />
        <AppSidebar />
      </SidebarProvider>
    </SearchProvider>
  )
}

afterEach(() => {
  window.innerWidth = 1024
  useSystemConfigStore.getState().setConfig({ docsLink: undefined })
})

test('keeps the configured documentation above the account, even in the icon rail', async () => {
  useSystemConfigStore
    .getState()
    .setConfig({ docsLink: ' https://docs.example.com ' })
  renderSidebar()
  const docs = await screen.findByRole('link', { name: 'Docs' })
  const profile = screen.getByTestId('profile-dropdown-sidebar')
  expect(profile.closest('[data-slot=sidebar-footer]')).toContainElement(docs)
  expect(
    docs.compareDocumentPosition(profile) & Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy()
  expect(docs).toHaveAttribute('href', 'https://docs.example.com')
  expect(docs).toHaveAttribute('target', '_blank')
  expect(docs).toHaveAttribute('rel', 'noopener noreferrer')
  const toggle = screen.getByRole('button', {
    name: 'Toggle Sidebar',
    expanded: true,
  })
  docs.focus()
  await userEvent.keyboard('{Control>}b{/Control}')
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(screen.getByRole('link', { name: 'Docs' })).toHaveFocus()
  expect(screen.getByRole('link', { name: 'Docs' })).toHaveClass('focus-ring')
})

test('omits documentation when the setting is blank', () => {
  useSystemConfigStore.getState().setConfig({ docsLink: '  ' })
  renderSidebar()
  expect(screen.queryByRole('link', { name: 'Docs' })).toBeNull()
})

test('does not render the sidebar search trigger in the mobile drawer', async () => {
  window.innerWidth = 375
  useSystemConfigStore
    .getState()
    .setConfig({ docsLink: 'https://docs.example.com' })
  renderSidebar()
  await userEvent.click(screen.getByRole('button', { name: 'Toggle Sidebar' }))

  await waitFor(() => {
    const sidebar = document.querySelector('[data-slot="sidebar"]')
    expect(sidebar).toBeTruthy()
    expect(
      within(sidebar as HTMLElement).getByRole('link', { name: 'Docs' })
    ).toHaveAttribute('href', 'https://docs.example.com')
    expect(
      within(sidebar as HTMLElement).getByRole('button', {
        name: 'Search or command',
      })
    ).toHaveClass('hidden', 'md:flex')
  })
})

test('keeps the sidebar search trigger on desktop', async () => {
  renderSidebar()

  await waitFor(() => {
    expect(
      screen.getAllByRole('button', { name: 'Search or command' })
    ).toHaveLength(2)
  })
})

test('places the sidebar content in a named navigation landmark', async () => {
  renderSidebar()

  const navigation = await screen.findByRole('navigation', { name: 'Sidebar' })
  const sidebar = document.querySelector('[data-slot="sidebar"]')
  expect(sidebar).toContainElement(navigation)
  expect(
    within(navigation).getByRole('button', { name: 'Search or command' })
  ).toBeInTheDocument()
})

test('puts the account at the foot of the sidebar', async () => {
  renderSidebar()

  const footer = await waitFor(() => {
    const element = document.querySelector('[data-slot="sidebar-footer"]')
    expect(element).toBeTruthy()
    return element as HTMLElement
  })
  expect(
    within(footer).getByTestId('profile-dropdown-sidebar')
  ).toBeInTheDocument()
})

test('sizes navigation to the space between search and account and keeps short rails reachable', () => {
  renderSidebar()
  const menu = document.querySelector('[data-slot=sidebar-content]')
  expect(menu).toHaveClass('[container-type:size]', 'overflow-auto')
  expect(menu).not.toHaveClass('group-data-[collapsible=icon]:overflow-hidden')
})

test('a short landscape phone keeps navigation in a drawer instead of taking up a third of the width', async () => {
  window.innerWidth = 844
  const original = window.matchMedia
  const media = vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...original(query),
    matches:
      query.includes('pointer: coarse') && query.includes('max-height: 480px'),
  }))
  try {
    renderSidebar()
    const toggle = screen.getByRole('button', { name: 'Toggle Sidebar' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(toggle)
    const drawer = await screen.findByRole('dialog', { name: 'Sidebar' })
    expect(
      within(drawer).getByRole('navigation', { name: 'Sidebar' })
    ).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(toggle).toHaveFocus())
  } finally {
    media.mockRestore()
  }
})
