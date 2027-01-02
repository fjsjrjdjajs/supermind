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
  createRouter,
  createRootRoute,
  createMemoryHistory,
  RouterContextProvider,
} from '@tanstack/react-router'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'

import { Search } from '@/components/search'
import { SidebarProvider, SidebarTrigger } from '@/components/ui/sidebar'
import { SearchProvider } from '@/context/search-provider'
import { PaymentResourceLinks } from '@/features/legal/payment-resource-links'
import { STATUS_QUERY_KEY } from '@/lib/status-query'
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

function renderSidebar(status = {}, showWalletLinks = false) {
  const client = new QueryClient()
  client.setQueryData(STATUS_QUERY_KEY, status)
  const router = createRouter({
    routeTree: createRootRoute(),
    history: createMemoryHistory(),
  })
  return render(
    <QueryClientProvider client={client}>
      <RouterContextProvider router={router}>
        <SearchProvider>
          <SidebarProvider>
            <Search />
            <SidebarTrigger />
            <AppSidebar />
            {showWalletLinks && <PaymentResourceLinks />}
          </SidebarProvider>
        </SearchProvider>
      </RouterContextProvider>
    </QueryClientProvider>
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
  expect(screen.queryByRole('button', { name: 'Terms and support' })).toBeNull()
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

test('keeps documentation and the resources menu reachable in the mobile drawer', async () => {
  window.innerWidth = 375
  useSystemConfigStore
    .getState()
    .setConfig({ docsLink: 'https://docs.example.com' })
  renderSidebar({ support_contact: '@support_agent' })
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
  await userEvent.click(
    screen.getByRole('button', { name: 'Terms and support' })
  )
  expect(
    await screen.findByRole('menuitem', {
      name: 'Support contact @support_agent',
    })
  ).toHaveAttribute('href', 'https://t.me/support_agent')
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

test('the resources menu opens from the icon rail and links to the configured documents and support account', async () => {
  renderSidebar({
    user_agreement_enabled: true,
    privacy_policy_enabled: true,
    support_contact: '@support_agent',
  })
  await userEvent.keyboard('{Control>}b{/Control}')
  const trigger = screen.getByRole('button', {
    name: 'Terms and support',
  })
  trigger.focus()
  await userEvent.keyboard('{Enter}')
  const menu = within(await screen.findByRole('menu'))
  for (const [name, href] of [
    ['Model prices', '/pricing'],
    ['Wallet and plans', '/wallet'],
    ['User Agreement', '/user-agreement'],
    ['Privacy Policy', '/privacy-policy'],
    ['Support contact @support_agent', 'https://t.me/support_agent'],
  ]) {
    expect(menu.getByRole('menuitem', { name })).toHaveAttribute('href', href)
  }
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(trigger).toHaveFocus())
})

test('the wallet shows configured resources, respects disabled pricing, and keeps payment details open', () => {
  useSystemConfigStore
    .getState()
    .setConfig({ docsLink: 'https://docs.example.com' })
  renderSidebar(
    {
      support_contact: 'billing+help@example.com',
      user_agreement_enabled: true,
      SidebarModulesAdmin: { console: { pricing: false } },
    },
    true
  )
  const panel = within(
    screen.getByRole('navigation', { name: 'Pricing, terms and support' })
  )
  expect(panel.getByRole('link', { name: 'User Agreement' })).toHaveAttribute(
    'target',
    '_blank'
  )
  expect(panel.getByRole('link', { name: 'Docs' })).toHaveAttribute(
    'href',
    'https://docs.example.com'
  )
  expect(
    panel.getByRole('link', {
      name: 'Support contact billing+help@example.com',
    })
  ).toHaveAttribute('href', 'mailto:billing%2Bhelp@example.com')
  expect(panel.queryByRole('link', { name: 'Privacy Policy' })).toBeNull()
  expect(panel.queryByRole('link', { name: 'Model prices' })).toBeNull()
  expect(panel.queryByRole('link', { name: 'Wallet and plans' })).toBeNull()
})
