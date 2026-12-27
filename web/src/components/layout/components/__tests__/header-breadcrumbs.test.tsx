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
import { render, screen, within } from '@testing-library/react'
import i18n from 'i18next'
import { expect, test, vi } from 'vitest'

import { getModelsSectionNavItems } from '@/features/models/section-registry'

import type { NavGroup } from '../../types'
import { HeaderBreadcrumbs } from '../header-breadcrumbs'

const navGroups: NavGroup[] = [
  { id: 'chat', title: 'Chat', items: [{ title: 'Chat', url: '/chat' }] },
  {
    id: 'general',
    title: 'General',
    items: [
      { title: 'Overview', url: '/dashboard/overview' },
      { title: 'Usage Logs', url: '/usage-logs' },
    ],
  },
  {
    id: 'system-administration',
    title: 'System Administration',
    items: [
      {
        title: 'Billing & Payment',
        items: [
          {
            title: 'Model pricing',
            url: '/system-settings/billing/model-pricing',
          },
        ],
      },
    ],
  },
]

vi.mock('@/hooks/use-sidebar-view', () => ({
  useSidebarView: () => ({
    key: '__root',
    view: null,
    navGroups: [
      ...navGroups,
      {
        title: 'Admin',
        items: [
          {
            title: 'Model metadata',
            url: '/models/metadata',
            tabs: getModelsSectionNavItems(i18n.t.bind(i18n)),
          },
        ],
      },
    ],
  }),
}))

async function renderAt(path: string) {
  const router = createRouter({
    routeTree: createRootRoute({ component: () => <HeaderBreadcrumbs /> }),
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  await router.load()
  render(<RouterProvider router={router} />)
}

async function trailAt(path: string) {
  await renderAt(path)
  const breadcrumb = await screen.findByRole('navigation', {
    name: 'Breadcrumb',
  })
  return within(breadcrumb).getAllByRole('listitem')
}

test('names the group and then the page, marking the page as current', async () => {
  const items = await trailAt('/dashboard/overview')

  expect(items.map((item) => item.textContent)).toEqual([
    'General',
    '/Overview',
  ])
  expect(within(items[1]).getByText('Overview')).toHaveAttribute(
    'aria-current',
    'page'
  )
  expect(within(items[0]).getByText('General')).not.toHaveAttribute(
    'aria-current'
  )
})

test('writes a page once when its group carries the same name', async () => {
  const items = await trailAt('/chat')

  expect(items.map((item) => item.textContent)).toEqual(['Chat'])
})

test('walks a settings page through its group and section', async () => {
  const items = await trailAt('/system-settings/billing/model-pricing')

  expect(items.map((item) => item.textContent)).toEqual([
    'System Administration',
    '/Billing & Payment',
    '/Model pricing',
  ])
})

test('places a page below a navigation entry under that entry', async () => {
  const items = await trailAt('/usage-logs/42')

  expect(items.map((item) => item.textContent)).toEqual([
    'General',
    '/Usage Logs',
  ])
})

test('shows no path for a page outside the navigation', async () => {
  await renderAt('/somewhere-else')

  expect(
    screen.queryByRole('navigation', { name: 'Breadcrumb' })
  ).not.toBeInTheDocument()
})

test.each([
  ['/models/vendors#content', 'Vendors'],
  ['/models/metadata?filter=test#content', 'Models'],
])(
  'the active metadata tab retains its breadcrumb at %s',
  async (path, title) => {
    const items = await trailAt(path)
    expect(items.map((item) => item.textContent)).toEqual([
      'Admin',
      '/Model metadata',
      `/${title}`,
    ])
  }
)
