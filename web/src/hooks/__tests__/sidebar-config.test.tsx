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
import {
  act,
  cleanup,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { getNavTrail } from '@/components/layout/lib/nav-trail'
import { checkIsActive } from '@/components/layout/lib/url-utils'
import { invalidateModelPricing } from '@/features/model-pricing/api'
import {
  MODEL_PRICING_ISSUES_QUERY_KEY,
  type ModelPricingIssue,
} from '@/features/system-settings/models/pricing-issues'
import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { parseSidebarModulesAdmin } from '@/lib/sidebar-modules'
import { useAuthStore } from '@/stores/auth-store'

import {
  useSidebarConfig,
  useSidebarModuleVisibility,
} from '../use-sidebar-config'
import { useSidebarData } from '../use-sidebar-data'
import { useSidebarView } from '../use-sidebar-view'

beforeEach(() => {
  vi.stubGlobal('localStorage', {
    getItem: () => null,
    setItem: () => undefined,
    removeItem: () => undefined,
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  useAuthStore.getState().auth.reset()
})

function sidebarFor(admin?: object) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  client.setQueryData(['status'], {
    SidebarModulesAdmin: admin ? JSON.stringify(admin) : '',
  })
  function Wrapper(props: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        {props.children}
      </QueryClientProvider>
    )
  }
  return renderHook(
    () => ({
      groups: useSidebarConfig(useSidebarData().navGroups),
      isVisible: useSidebarModuleVisibility(),
    }),
    { wrapper: Wrapper }
  )
}

describe('security sidebar visibility', () => {
  it('old configurations show Security immediately after Profile and keep API Keys', () => {
    const { result } = sidebarFor({
      personal: { enabled: true, personal: true, topup: true },
    })
    expect(
      result.current.groups
        .find((group) => group.id === 'personal')
        ?.items.map((item) => item.title)
    ).toEqual(['Wallet', 'Profile', 'Security'])
    expect(
      result.current.groups
        .flatMap((group) => group.items)
        .some((item) => item.title === 'API Keys')
    ).toBe(true)
  })
  it.each([
    { personal: { enabled: true, security: false } },
    { personal: { enabled: false } },
  ])(
    'disabling Security or its section hides it in sidebar and account navigation (%j)',
    (admin) => {
      const { result } = sidebarFor(admin)
      expect(
        result.current.groups
          .flatMap((group) => group.items)
          .some((item) => item.title === 'Security')
      ).toBe(false)
      expect(result.current.isVisible('/security')).toBe(false)
    }
  )
  it('ignores legacy personal settings in both sidebar and account navigation', () => {
    const legacyUser = {
      id: 1,
      username: 'alice',
      role: ROLE.USER,
      sidebar_modules: JSON.stringify({
        personal: { enabled: false, topup: true },
      }),
    }
    useAuthStore.getState().auth.setUser(legacyUser)
    const { result } = sidebarFor({ personal: { topup: false } })
    const items = result.current.groups.find(
      (group) => group.id === 'personal'
    )?.items
    expect(items?.map((item) => item.title)).toEqual(['Profile', 'Security'])
    expect(result.current.isVisible('/wallet')).toBe(false)
    expect(result.current.isVisible('/security')).toBe(true)
  })
})

it('disabling the Admin area hides its entire navigation group', () => {
  const { result } = sidebarFor({ admin: { enabled: false } })
  expect(result.current.groups.map((group) => group.id)).not.toContain('admin')
  expect(result.current.isVisible('/system-settings/site')).toBe(false)
})

describe('audit log sidebar entry', () => {
  it('admin settings default Audit Logs to visible and preserve its independent toggle when saved', () => {
    const config = parseSidebarModulesAdmin(
      '{"console":{"enabled":true,"log":true}}'
    )
    expect(config.console.audit).toBe(true)
    config.console.audit = false
    const { result } = sidebarFor(config)
    const titles = result.current.groups
      .flatMap((group) => group.items)
      .map((item) => item.title)
    expect(titles).not.toContain('Audit Logs')
    expect(titles).toContain('Usage Logs')
  })

  it('legacy configurations show a separate Audit Logs link immediately after Usage Logs', () => {
    const { result } = sidebarFor({ console: { enabled: true, log: true } })
    const items =
      result.current.groups.find((group) => group.id === 'activity')?.items ??
      []
    const usageIndex = items.findIndex((item) => item.title === 'Usage Logs')
    expect(items[usageIndex + 1]).toMatchObject({
      title: 'Audit Logs',
      url: '/usage-logs/audit',
    })
    const selected = items.filter((item) =>
      checkIsActive('/usage-logs/audit', item)
    )
    expect(selected.map((item) => item.title)).toEqual(['Audit Logs'])
  })

  it.each([
    { console: { enabled: true, audit: false } },
    { console: { enabled: false } },
  ])('admin settings hide Audit Logs (%j)', (admin) => {
    const { result } = sidebarFor(admin)
    expect(
      result.current.groups
        .flatMap((group) => group.items)
        .some((item) => item.title === 'Audit Logs')
    ).toBe(false)
  })

  it('hiding Usage Logs does not hide the independently configured Audit Logs entry', () => {
    const { result } = sidebarFor({ console: { enabled: true, log: false } })
    const titles = result.current.groups
      .flatMap((group) => group.items)
      .map((item) => item.title)
    expect(titles).not.toContain('Usage Logs')
    expect(titles).toContain('Audit Logs')
  })
})

it('keeps only Models highlighted on a catalog detail page', () => {
  const { result } = sidebarFor()
  const items = result.current.groups.flatMap((group) => group.items)
  expect(
    items
      .filter((item) =>
        checkIsActive('/pricing/gpt-4o-mini?view=prices#info', item)
      )
      .map((item) => item.title)
  ).toEqual(['Models'])
  expect(items.some((item) => checkIsActive('/pricing-settings', item))).toBe(
    false
  )
})

describe('analytics sidebar entry', () => {
  it('reaches the analytics from the Activity group and marks each of its tabs', () => {
    const { result } = sidebarFor()
    const activity = result.current.groups.find(
      (group) => group.id === 'activity'
    )
    expect(activity?.items.map((item) => item.title)).toEqual([
      'Usage Logs',
      'Audit Logs',
      'Task Logs',
      'Analytics',
    ])
    const items = result.current.groups.flatMap((group) => group.items)
    for (const page of [
      '/dashboard/models',
      '/dashboard/flow',
      '/dashboard/users',
    ]) {
      const selected = items.filter((item) => checkIsActive(page, item))
      expect(selected.map((item) => item.title)).toEqual(['Analytics'])
      expect(getNavTrail(result.current.groups, page)).toEqual([
        'Activity',
        'Analytics',
      ])
    }
    expect(
      items
        .filter((item) => checkIsActive('/dashboard/overview', item))
        .map((item) => item.title)
    ).toEqual(['Overview'])
  })

  it('hides with the overview when the admin switches off the dashboard', () => {
    const { result } = sidebarFor({ console: { enabled: true, detail: false } })
    const titles = result.current.groups
      .flatMap((group) => group.items)
      .map((item) => item.title)
    expect(titles).not.toContain('Analytics')
    expect(titles).not.toContain('Overview')
    expect(result.current.isVisible('/dashboard/flow')).toBe(false)
  })
})

describe('shared task log entry', () => {
  it.each([
    { task: true, midjourney: true, name: 'Task Logs', section: 'task' },
    { task: true, midjourney: false, name: 'Task Logs', section: 'task' },
    { task: false, midjourney: true, name: 'Drawing Logs', section: 'drawing' },
  ])(
    'links to $section and marks only enabled tabs (task=$task, drawing=$midjourney)',
    ({ task, midjourney, name, section }) => {
      const { result } = sidebarFor({ console: { task, midjourney } })
      const groups = result.current.groups
      const links = groups
        .flatMap((group) => group.items)
        .filter(
          (item) => item.title === 'Task Logs' || item.title === 'Drawing Logs'
        )
      expect(links).toHaveLength(1)
      expect(links[0]).toMatchObject({
        title: name,
        url: `/usage-logs/${section}`,
      })
      expect(getNavTrail(groups, `/usage-logs/${section}`)).toEqual([
        'Activity',
        name,
      ])
      expect(checkIsActive('/usage-logs/task', links[0])).toBe(task)
      expect(checkIsActive('/usage-logs/drawing?filter=42', links[0])).toBe(
        midjourney
      )
    }
  )

  it.each([{ task: false, midjourney: false }, { enabled: false }])(
    'omits the shared link if neither log is visible (%j)',
    (settings) => {
      const { result } = sidebarFor({ console: settings })
      const titles = result.current.groups.flatMap((group) =>
        group.items.map((item) => item.title)
      )
      expect(titles).not.toContain('Task Logs')
      expect(titles).not.toContain('Drawing Logs')
    }
  )
})

it('allows independent control of each root-only administration tool', () => {
  const { result } = sidebarFor({
    admin: {
      system_info: false,
      task_plugins: true,
      request_processing: false,
    },
  })
  expect(result.current.isVisible('/system-info')).toBe(false)
  expect(result.current.isVisible('/task-plugins')).toBe(true)
  expect(result.current.isVisible('/request-processing')).toBe(false)
  expect(result.current.isVisible('/system-settings/site')).toBe(true)
})

it('omits empty administration groups after filtering out root-only links', async () => {
  const client = new QueryClient()
  client.setQueryData(['status'], {
    SidebarModulesAdmin: {
      admin: {
        channel: false,
        models: false,
        redemption: false,
        user: false,
        subscription: false,
      },
    },
  })
  useAuthStore
    .getState()
    .auth.setUser({ id: 2, username: 'admin', role: ROLE.ADMIN })
  const router = createRouter({
    routeTree: createRootRoute({ component: SidebarGroups }),
    history: createMemoryHistory({ initialEntries: ['/dashboard/overview'] }),
  })
  await router.load()
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  expect(await screen.findByText('General')).toBeVisible()
  expect(screen.queryByText('Admin')).toBeNull()
})

function SidebarGroups() {
  const { navGroups } = useSidebarView()
  return (
    <ul>
      {navGroups.map((group) => (
        <li key={group.id}>{group.title}</li>
      ))}
    </ul>
  )
}

describe('model pricing badge', () => {
  function issue(modelName: string, pluginKey: string): ModelPricingIssue {
    return {
      model_name: modelName,
      plugin_key: pluginKey,
      plugin_name: pluginKey,
      reason: 'unconfigured',
    }
  }

  /** Lists the sidebar entries of the current view that carry a badge. */
  function BadgedEntries() {
    const { navGroups } = useSidebarView()
    const entries = navGroups
      .flatMap((group) => group.items)
      .flatMap((item) => [item, ...(item.items ?? [])])
      .filter((item) => item.badge)
    return (
      <ul aria-label='Badged entries'>
        {entries.map((item) => (
          <li key={item.title}>{`${item.title}: ${item.badge}`}</li>
        ))}
      </ul>
    )
  }

  async function renderSidebar(
    path: string,
    role: number,
    issues: () => ModelPricingIssue[]
  ) {
    const get = vi.spyOn(api, 'get').mockImplementation(async (url) => ({
      data: {
        success: true,
        data: url === '/api/option/model_pricing/issues' ? issues() : {},
      },
    }))
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    client.setQueryData(['status'], { SidebarModulesAdmin: '' })
    useAuthStore.getState().auth.setUser({ id: 1, username: 'root', role })
    const router = createRouter({
      routeTree: createRootRoute({ component: BadgedEntries }),
      history: createMemoryHistory({ initialEntries: [path] }),
    })
    await router.load()
    render(
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    )
    return { client, get }
  }

  function badgedEntries() {
    return screen
      .getByRole('list', { name: 'Badged entries' })
      .querySelectorAll('li')
  }

  it('counts each task model once on the System Settings entry of the main sidebar', async () => {
    await renderSidebar('/dashboard/overview', ROLE.SUPER_ADMIN, () => [
      issue('kling-v3', 'kling'),
      issue('shared-video', 'alpha'),
      issue('shared-video', 'beta'),
    ])

    expect(await screen.findByText('System Settings: 2')).toBeInTheDocument()
    expect(badgedEntries()).toHaveLength(1)
  })

  it('inside System Settings shows the count on Billing & Payment and Model Pricing', async () => {
    await renderSidebar('/system-settings/site', ROLE.SUPER_ADMIN, () => [
      issue('kling-v3', 'kling'),
    ])

    expect(await screen.findByText('Model Pricing: 1')).toBeInTheDocument()
    expect(screen.getByText('Billing & Payment: 1')).toBeInTheDocument()
    expect(badgedEntries()).toHaveLength(2)
  })

  it('follows plugin changes and saved prices without a page reload', async () => {
    let issues = [issue('kling-v3', 'kling')]
    const { client } = await renderSidebar(
      '/dashboard/overview',
      ROLE.SUPER_ADMIN,
      () => issues
    )
    await screen.findByText('System Settings: 1')

    // A plugin action refreshes the count it may have changed.
    issues = [issue('kling-v3', 'kling'), issue('vidu-q3', 'vidu')]
    await act(() =>
      client.invalidateQueries({ queryKey: MODEL_PRICING_ISSUES_QUERY_KEY })
    )
    expect(await screen.findByText('System Settings: 2')).toBeInTheDocument()

    // Every pricing save runs this invalidation.
    issues = []
    await act(() => invalidateModelPricing(client))
    await waitFor(() => expect(badgedEntries()).toHaveLength(0))
  })

  it('never asks for the count below the super administrator role', async () => {
    const { get } = await renderSidebar(
      '/dashboard/overview',
      ROLE.ADMIN,
      () => [issue('kling-v3', 'kling')]
    )

    expect(
      await screen.findByRole('list', { name: 'Badged entries' })
    ).toBeInTheDocument()
    expect(get).not.toHaveBeenCalledWith('/api/option/model_pricing/issues')
    expect(badgedEntries()).toHaveLength(0)
  })
})
