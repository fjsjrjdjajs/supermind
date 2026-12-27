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
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeAll, beforeEach, expect, test } from 'vitest'

import { SidebarProvider } from '@/components/ui/sidebar'
import { useSidebarGroupsStore } from '@/stores/sidebar-groups-store'

import type { NavGroup as NavGroupProps } from '../../types'
import { NavGroup } from '../nav-group'

const generalGroup: NavGroupProps = {
  id: 'general',
  title: 'General',
  items: [
    { title: 'Overview', url: '/dashboard/overview' },
    { title: 'Usage Logs', url: '/usage-logs' },
  ],
}

beforeAll(() => {
  Object.defineProperty(Element.prototype, 'getAnimations', {
    configurable: true,
    value: () => [],
  })
})

beforeEach(() => {
  localStorage.clear()
  useSidebarGroupsStore.setState({ collapsed: ['admin'] })
})

function indicators() {
  return document.querySelectorAll('[data-slot="nav-active-indicator"]')
}

function entryOf(name: string) {
  return screen.getByRole('link', { name }).closest('li') as HTMLElement
}

async function renderNavigationAt(
  path: string,
  group = generalGroup,
  options: { sidebarOpen?: boolean } = {}
) {
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <SidebarProvider defaultOpen={options.sidebarOpen ?? true}>
          <NavGroup {...group} />
        </SidebarProvider>
      ),
    }),
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  await router.load()
  render(<RouterProvider router={router} />)
  await screen.findByText(group.title)
  return router
}

function groupLabel(name = 'General') {
  return screen.getByRole('button', { name: new RegExp(`^${name}`) })
}

test('marks the current page with the single active indicator', async () => {
  await renderNavigationAt('/dashboard/overview')

  expect(screen.getByRole('link', { name: 'Overview' })).toHaveAttribute(
    'data-active'
  )
  expect(indicators()).toHaveLength(1)
  expect(entryOf('Overview')).toContainElement(indicators()[0] as HTMLElement)
})

test('marks a sidebar section as current when a child tab is open', async () => {
  await renderNavigationAt('/models/vendors#content', {
    ...generalGroup,
    items: [
      ...generalGroup.items,
      {
        title: 'Model metadata',
        url: '/models/metadata',
        tabs: [{ title: 'Vendors', url: '/models/vendors' }],
      },
    ],
  })

  expect(screen.getByRole('link', { name: 'Model metadata' })).toHaveAttribute(
    'aria-current',
    'location'
  )
  expect(screen.getByRole('link', { name: 'Overview' })).not.toHaveAttribute(
    'aria-current'
  )
  expect(indicators()).toHaveLength(1)
})

test('moves the active indicator to the page the user opens', async () => {
  await renderNavigationAt('/dashboard/overview')

  await userEvent.click(screen.getByRole('link', { name: 'Usage Logs' }))

  await waitFor(() => {
    expect(screen.getByRole('link', { name: 'Usage Logs' })).toHaveAttribute(
      'data-active'
    )
  })
  expect(indicators()).toHaveLength(1)
  expect(entryOf('Usage Logs')).toContainElement(indicators()[0] as HTMLElement)
  expect(screen.getByRole('link', { name: 'Overview' })).not.toHaveAttribute(
    'data-active'
  )
})

test('shows no indicator when the page is not in the group', async () => {
  await renderNavigationAt('/wallet')

  expect(indicators()).toHaveLength(0)
})

test('labels the group with its name alone', async () => {
  await renderNavigationAt('/dashboard/overview')

  expect(groupLabel()).toHaveTextContent(/^General$/)
})

test('folds a group from its label and remembers it', async () => {
  await renderNavigationAt('/wallet')

  expect(groupLabel()).toHaveAttribute('aria-expanded', 'true')
  await userEvent.click(groupLabel())

  expect(groupLabel()).toHaveAttribute('aria-expanded', 'false')
  await waitFor(() => {
    expect(screen.queryByRole('link', { name: 'Overview' })).toBeNull()
  })
  expect(useSidebarGroupsStore.getState().collapsed).toContain('general')
  expect(
    localStorage.getItem('supermind:sidebar:v1:collapsed-groups')
  ).toContain('general')

  await userEvent.click(groupLabel())

  expect(groupLabel()).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByRole('link', { name: 'Overview' })).toBeVisible()
  expect(useSidebarGroupsStore.getState().collapsed).not.toContain('general')
})

test('a folded group stays folded on pages outside it', async () => {
  useSidebarGroupsStore.setState({ collapsed: ['general'] })
  await renderNavigationAt('/wallet')

  expect(groupLabel()).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByRole('link', { name: 'Overview' })).toBeNull()
})

test('opens a folded group when the user reaches one of its pages', async () => {
  useSidebarGroupsStore.setState({ collapsed: ['general'] })
  const router = await renderNavigationAt('/wallet')

  await router.navigate({ to: '/usage-logs' })

  await waitFor(() => {
    expect(groupLabel()).toHaveAttribute('aria-expanded', 'true')
  })
  expect(screen.getByRole('link', { name: 'Usage Logs' })).toHaveAttribute(
    'data-active'
  )
  expect(useSidebarGroupsStore.getState().collapsed).not.toContain('general')
})

test('a group folded on its page stays folded until the user moves to another of its pages', async () => {
  const router = await renderNavigationAt('/dashboard/overview')

  await userEvent.click(groupLabel())
  router.history.push('/dashboard/overview?tab=x')
  await router.load()

  expect(groupLabel()).toHaveAttribute('aria-expanded', 'false')

  await router.navigate({ to: '/usage-logs' })

  await waitFor(() => {
    expect(groupLabel()).toHaveAttribute('aria-expanded', 'true')
  })
})

test('the icon-only sidebar shows every entry and takes the label out of the tab order', async () => {
  useSidebarGroupsStore.setState({ collapsed: ['general'] })
  await renderNavigationAt('/wallet', generalGroup, { sidebarOpen: false })

  expect(screen.getByRole('link', { name: 'Overview' })).toBeInTheDocument()
  expect(groupLabel()).toHaveAttribute('aria-disabled', 'true')
  expect(groupLabel()).toHaveAttribute('tabindex', '-1')
})

test('keeps the admin group folded until the user opens it', async () => {
  await renderNavigationAt('/wallet', {
    id: 'admin',
    title: 'Admin',
    items: [{ title: 'Channels', url: '/channels' }],
  })

  expect(groupLabel('Admin')).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByRole('link', { name: 'Channels' })).toBeNull()
})

test('shows a lone entry that repeats the group name without a label', async () => {
  await renderNavigationAt('/wallet', {
    id: 'chat',
    title: 'Chat',
    items: [{ title: 'Chat', url: '/chat' }],
  })

  expect(screen.queryByRole('button', { name: 'Chat' })).toBeNull()
  expect(screen.getByRole('link', { name: 'Chat' })).toBeVisible()
})
