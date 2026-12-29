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
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, assert, beforeAll, expect, test, vi } from 'vitest'

import { PHONE_LAYOUT_QUERY } from '@/hooks/use-mobile'
import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { getPeriodRange } from '@/lib/time'
import { Route as DashboardRoute } from '@/routes/_authenticated/dashboard/$section'
import { useAuthStore } from '@/stores/auth-store'

import { Dashboard } from '../index'
import { getSavedChartPreferences } from '../lib'
import type { FlowQuotaDataItem } from '../types'

vi.mock('@/lib/vchart', () => ({
  VChart: ({
    spec,
    onPointerTap,
  }: {
    spec: { data?: { values?: { Time?: string }[] }[] }
    onPointerTap?: (event: { datum: { key: string; kind: string } }) => void
  }) => (
    <canvas
      onPointerUp={() =>
        onPointerTap?.({ datum: { key: 'model-0', kind: 'model' } })
      }
      data-periods={spec.data?.[0]?.values?.map((row) => row.Time).join('|')}
    />
  ),
  ThemeManager: { registerTheme: vi.fn(), setCurrentTheme: vi.fn() },
}))

let queryClient: QueryClient | undefined

beforeAll(() => {
  if ('getAnimations' in HTMLElement.prototype) return
  Object.defineProperty(HTMLElement.prototype, 'getAnimations', {
    configurable: true,
    value: () => [],
  })
  return () => {
    Reflect.deleteProperty(HTMLElement.prototype, 'getAnimations')
  }
})

async function renderAnalytics(
  path: string,
  role: number,
  rows: FlowQuotaDataItem[] = []
) {
  useAuthStore.getState().auth.setUser({ id: 1, username: 'alice', role })
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: rows },
  })
  const root = createRootRoute()
  const auth = createRoute({ getParentRoute: () => root, id: '_authenticated' })
  const dashboard = createRoute({
    getParentRoute: () => auth,
    path: '/dashboard/$section',
    component: Dashboard,
    beforeLoad: DashboardRoute.options.beforeLoad as (input: {
      params: { section: string }
    }) => void,
  })
  const router = createRouter({
    routeTree: root.addChildren([auth.addChildren([dashboard])]),
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  await router.load()
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  return router
}

afterEach(async () => {
  cleanup()
  await queryClient?.cancelQueries()
  queryClient?.clear()
  vi.restoreAllMocks()
  useAuthStore.getState().auth.setUser(null)
})

test('the analytics page is named like its sidebar entry and tabs its views', async () => {
  await renderAnalytics('/dashboard/flow', ROLE.USER)

  expect(
    await screen.findByRole('heading', { name: 'Analytics', level: 1 })
  ).toBeVisible()
  const tabs = screen.getByRole('tablist', { name: 'Analytics' })
  expect(
    within(tabs)
      .getAllByRole('tab')
      .map((tab) => tab.textContent)
  ).toEqual(['Models', 'Flow'])
  expect(within(tabs).getByRole('tab', { name: 'Flow' })).toHaveAttribute(
    'aria-selected',
    'true'
  )
})

test('a saved user analytics URL opens Models for non-admins without requesting admin data', async () => {
  const router = await renderAnalytics('/dashboard/users', ROLE.USER)
  expect(
    await screen.findByRole('tab', { name: 'Models', selected: true })
  ).toBeVisible()
  expect(router.state.location.pathname).toBe('/dashboard/models')
  expect(
    vi
      .mocked(api.get)
      .mock.calls.some(([url]) => url.startsWith('/api/data/users'))
  ).toBe(false)
})

test('the models drill-down requests the overview week on first load', async () => {
  await renderAnalytics('/dashboard/models?period=7d', ROLE.USER)
  await waitFor(() =>
    expect(
      vi
        .mocked(api.get)
        .mock.calls.filter(([url]) => url === '/api/data/self')
        .map(([, config]) => config?.params)
    ).toContainEqual(
      expect.objectContaining({
        start_timestamp: getPeriodRange(7).start.getTime() / 1000,
        default_time: 'day',
      })
    )
  )
})

test('an administrator also gets the users view', async () => {
  await renderAnalytics('/dashboard/models', ROLE.ADMIN)

  const tabs = await screen.findByRole('tablist', { name: 'Analytics' })
  expect(
    within(tabs)
      .getAllByRole('tab')
      .map((tab) => tab.textContent)
  ).toEqual(['Models', 'Flow', 'Users'])
})

test.for(['models', 'users'])(
  '%s keeps the previous calendar until the weekly query returns',
  async (section, ctx) => {
    vi.useFakeTimers({ now: new Date(2026, 0, 10, 23, 30), toFake: ['Date'] })
    ctx.onTestFinished(() => {
      localStorage.clear()
      vi.useRealTimers()
    })
    const user = userEvent.setup()
    const rows = [
      {
        username: 'alice',
        model_name: 'demo',
        quota: 100,
        count: 1,
        created_at: new Date(2026, 0, 10, 16).getTime() / 1000,
      },
    ]
    await renderAnalytics(
      `/dashboard/${section}`,
      section === 'models' ? ROLE.USER : ROLE.ADMIN,
      rows
    )
    const names =
      section === 'models'
        ? ['Spend by model', 'Model Call Analytics']
        : ['User Consumption Trend']
    const periods = () =>
      names.map(
        (name) =>
          screen
            .getByRole('group', { name })
            .querySelector('canvas')
            ?.dataset.periods?.split('|') ?? []
      )
    await waitFor(() =>
      expect(periods().map((p) => p.length)).toEqual(names.map(() => 24))
    )
    const before = periods()
    let finishRequest!: () => void
    vi.mocked(api.get).mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        finishRequest = resolve
      })
      return { data: { success: true, data: rows } }
    })
    if (section === 'models') {
      await user.click(screen.getByRole('button', { name: 'Filter' }))
      await user.click(screen.getByRole('button', { name: '30 days' }))
      await user.click(screen.getAllByRole('button', { name: 'Clear' })[1])
      await user.click(screen.getByRole('button', { name: 'Apply' }))
      expect(vi.mocked(api.get).mock.lastCall?.[1]?.params).toMatchObject({
        end_timestamp: Date.now() / 1000 + 3600,
      })
    } else {
      await user.click(screen.getByRole('tab', { name: 'Week' }))
    }
    expect(periods()).toEqual(before)
    finishRequest()
    const weeks = [
      '12-12 - 12-18',
      '12-19 - 12-25',
      '12-26 - 01-01',
      '01-02 - 01-08',
      '01-09 - 01-10',
    ]
    await waitFor(() => expect(periods()).toEqual(names.map(() => weeks)))
  }
)

test('losing the admin role while viewing user analytics returns to the visible Models tab', async () => {
  const router = await renderAnalytics('/dashboard/users', ROLE.ADMIN)
  expect(
    await screen.findByRole('tab', { name: 'Users', selected: true })
  ).toBeVisible()
  act(() => {
    useAuthStore
      .getState()
      .auth.setUser({ id: 1, username: 'alice', role: ROLE.USER })
  })
  expect(
    await screen.findByRole('tab', { name: 'Models', selected: true })
  ).toBeVisible()
  expect(router.state.location.pathname).toBe('/dashboard/models')
  expect(screen.queryByRole('tab', { name: 'Users' })).toBeNull()
})

test('resizing analytics keeps the open filter and its pending changes', async () => {
  const media = window.matchMedia
  const changes = new EventTarget()
  let mobile = true
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => {
    if (query !== PHONE_LAYOUT_QUERY) return media(query)
    return {
      ...media(query),
      matches: mobile,
      addEventListener: changes.addEventListener.bind(changes),
      removeEventListener: changes.removeEventListener.bind(changes),
    }
  })
  const user = userEvent.setup()
  await renderAnalytics('/dashboard/models', ROLE.USER)
  await user.click(await screen.findByRole('button', { name: /^Filter/ }))
  const preset = screen.getByRole('button', { name: '7 days' })
  await user.click(preset)
  for (const next of [false, true]) {
    act(() => {
      mobile = next
      changes.dispatchEvent(new Event('change'))
    })
    expect(screen.getByRole('dialog')).toBeVisible()
    expect(preset).toHaveAttribute('aria-pressed', 'true')
    expect(preset).toHaveFocus()
  }
})

test('saving chart preferences changes only explicitly selected analytics filters', async (ctx) => {
  const now = new Date(2026, 11, 8, 12, 30)
  vi.useFakeTimers({ now, toFake: ['Date'] })
  ctx.onTestFinished(() => {
    vi.useRealTimers()
    localStorage.clear()
  })
  const user = userEvent.setup()
  await renderAnalytics('/dashboard/models', ROLE.ADMIN)
  await user.click(await screen.findByRole('button', { name: 'Filter' }))
  await user.click(screen.getByRole('button', { name: '7 days' }))
  fireEvent.change(screen.getAllByLabelText('Time')[0], {
    target: { value: '01:12:34' },
  })
  await user.type(screen.getByLabelText('Username'), 'operator')
  await user.click(screen.getByRole('button', { name: 'Apply' }))
  const reads = () =>
    vi.mocked(api.get).mock.calls.filter(([url]) => url === '/api/data')
  await waitFor(() =>
    expect(reads().at(-1)?.[1]?.params).toMatchObject({
      default_time: 'day',
      username: 'operator',
    })
  )
  const filteredReads = reads().length

  await user.click(screen.getByRole('button', { name: 'Preferences' }))
  await user.click(screen.getByLabelText('Default spend chart'))
  await user.click(screen.getByRole('option', { name: 'Area Chart' }))
  await user.click(screen.getByRole('button', { name: 'Save' }))
  expect(getSavedChartPreferences().consumptionDistributionChart).toBe('area')
  expect(reads()).toHaveLength(filteredReads)
  await user.click(screen.getByRole('button', { name: 'Filter' }))
  expect(screen.getAllByLabelText('Time')[0]).toHaveValue('01:12:34')
  expect(screen.getByLabelText('Username')).toHaveValue('operator')
  await user.keyboard('{Escape}')

  await user.click(screen.getByRole('button', { name: 'Preferences' }))
  await user.click(screen.getByLabelText('Default range'))
  await user.click(screen.getByRole('option', { name: '14 days' }))
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(reads().at(-1)?.[1]?.params).toMatchObject({
      default_time: 'day',
      username: 'operator',
      start_timestamp: getPeriodRange(14).start.getTime() / 1000,
    })
  )
  await user.click(screen.getByRole('button', { name: 'Filter' }))
  await user.click(screen.getByRole('button', { name: 'Reset' }))
  await waitFor(() =>
    expect(reads().at(-1)?.[1]?.params).toEqual({
      default_time: 'hour',
      start_timestamp: getPeriodRange(14).start.getTime() / 1000,
      end_timestamp: expect.any(Number),
    })
  )
  await user.click(screen.getByRole('button', { name: 'Filter' }))
  await user.click(screen.getByRole('button', { name: '30 days' }))
  await user.click(screen.getAllByRole('button', { name: 'Clear' })[0])
  await user.click(screen.getByRole('button', { name: 'Apply' }))
  await waitFor(() => {
    const end = now.getTime() / 1000
    expect(reads().at(-1)?.[1]?.params).toMatchObject({
      default_time: 'week',
      end_timestamp: end,
      start_timestamp: end - 30 * 86400,
    })
  })
})

test('an all-free flow explains how to view recorded requests instead of drawing a blank chart', async () => {
  const user = userEvent.setup()
  await renderAnalytics('/dashboard/flow', ROLE.USER, [
    {
      model_name: 'demo-free',
      use_group: 'default',
      username: 'alice',
      token_id: 1,
      count: 9,
      quota: 0,
      token_used: 200,
    },
  ])
  expect(await screen.findByText('No flow data available')).toBeVisible()
  expect(
    screen.getByText(
      'This metric is zero for the current selection. Choose another metric to see the flow.'
    )
  ).toBeVisible()
  await user.click(screen.getByRole('tab', { name: 'By requests' }))
  const chart = screen.getByRole('group', { name: 'Flow' })
  expect(chart.querySelector('canvas')).toBeInTheDocument()
  expect(screen.queryByText('No flow data available')).toBeNull()
})

test('a selected flow point stays visible when all columns fit after rotation', async (ctx) => {
  const resize = new Map<Element, (width: number) => void>()
  vi.stubGlobal(
    'ResizeObserver',
    class extends ResizeObserver {
      constructor(private readonly callback: ResizeObserverCallback) {
        super(callback)
      }

      override observe(target: Element) {
        resize.set(target, (width) => {
          const contentRect = new DOMRect(0, 0, width, 1200)
          this.callback([{ target, contentRect } as ResizeObserverEntry], this)
        })
      }
    }
  )
  ctx.onTestFinished(() => {
    vi.unstubAllGlobals()
  })
  await renderAnalytics(
    '/dashboard/flow',
    ROLE.USER,
    Array.from({ length: 47 }, (_, i) => ({
      model_name: `model-${i}`,
      token_id: 1,
      use_group: 'default',
      count: 1,
      quota: 10,
    }))
  )
  const pane = await screen.findByRole('group', { name: 'Flow' })
  const canvas = await waitFor(() => {
    const element = pane.querySelector('canvas')
    assert(element)
    return element
  })
  const scroller = pane.parentElement
  const resizePane = resize.get(pane)
  assert(scroller && resizePane)
  scroller.style.overflowY = 'auto'
  scroller.scrollTop = 240
  vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 100, 800, 280)
  )
  let top = 370
  vi.spyOn(pane, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(0, top - scroller.scrollTop, 800, 1200)
  )
  act(() => resizePane(340))
  fireEvent.pointerDown(canvas, { clientY: 160 })
  fireEvent.pointerUp(canvas)
  // The shorter controls in landscape move the selected row behind the header.
  top = 255
  act(() => resizePane(800))
  expect(pane.getBoundingClientRect().top + 30).toBeGreaterThanOrEqual(100)
  scroller.scrollTop = 480
  act(() => resizePane(340))
  expect(scroller.scrollTop).toBe(480)
})

test('phone flow opens the full route in place, masks the labels and keeps all filter controls', async () => {
  const original = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...original(query),
    matches: query === PHONE_LAYOUT_QUERY,
  }))
  const user = userEvent.setup()
  await renderAnalytics('/dashboard/flow', ROLE.SUPER_ADMIN, [
    {
      user_id: 1,
      username: 'alex',
      node_name: 'studio',
      token_id: 9,
      token_name: 'team-key',
      use_group: 'qa-group',
      model_name: 'test-model',
      channel_id: 1,
      channel_name: 'north',
      count: 3,
      quota: 1,
      token_used: 101,
    },
  ])
  const item = await screen.findByRole('button', {
    name: /test-model/,
    expanded: false,
  })
  const period = screen.getByRole('button', { name: 'Filter 24 hours' })
  expect(period).toHaveTextContent('24 hours')
  expect(
    period.compareDocumentPosition(
      screen.getByRole('tablist', { name: 'Analytics' })
    ) & Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy()
  const pane = screen.getByRole('group', { name: 'Flow' })
  expect(pane.querySelector('canvas')).not.toBeInTheDocument()
  expect(item).toHaveTextContent('$0.000002')
  await user.click(item)
  const routes = await screen.findByRole('list', { name: 'Routes' })
  for (const label of [
    'alex',
    'studio',
    'team-key',
    'qa-group',
    'test-model',
    'north',
  ]) {
    expect(within(routes).getByText(label)).toBeVisible()
  }
  await user.click(screen.getByRole('button', { name: 'Hide sensitive data' }))
  expect(routes).not.toHaveTextContent(/alex|studio|team-key|qa-group|north/)
  expect(within(routes).getByText('test-model')).toBeVisible()
  await user.click(screen.getByRole('tab', { name: 'By requests' }))
  expect(
    screen.getByRole('button', { name: /test-model/, expanded: true })
  ).toHaveTextContent('3')
  await user.click(screen.getByRole('button', { name: 'Flow settings' }))
  expect(screen.getByRole('button', { name: 'Filter by node' })).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'API key' }))
  expect(within(routes).queryByText('API key')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Flow settings' }))
  await user.click(screen.getByRole('combobox', { name: 'Group by' }))
  await user.click(await screen.findByRole('option', { name: 'Group' }))
  expect(screen.queryByRole('list', { name: 'Routes' })).not.toBeInTheDocument()
  expect(
    screen.getByRole('button', { name: /••••/, expanded: false })
  ).toBeVisible()
})

test('the flow user filter searches by name and shows the selected count', async () => {
  const user = userEvent.setup()
  await renderAnalytics('/dashboard/flow', ROLE.ADMIN, [
    {
      user_id: 1,
      username: 'alice',
      model_name: 'demo',
      use_group: 'default',
      token_id: 1,
      quota: 10,
      count: 1,
    },
  ])
  expect(await screen.findByText('All users')).toBeVisible()
  const filter = screen.getByRole('combobox', { name: 'All users' })
  await user.click(filter)
  await user.type(filter, 'ali')
  await user.click(await screen.findByRole('option', { name: /alice/ }))
  expect(screen.getByText('Selected users: 1')).toBeVisible()
})

test('hiding flow details conceals selected key names while keeping the model filter and selection', async () => {
  const user = userEvent.setup()
  await renderAnalytics('/dashboard/flow', ROLE.USER, [
    {
      token_id: 7,
      token_name: 'team-key',
      use_group: 'qa-team',
      model_name: 'demo-model',
      count: 1,
      quota: 10,
    },
  ])
  const filter = await screen.findByRole(
    'button',
    { name: 'Filter by node' },
    { timeout: 8000 }
  )
  await user.click(filter)
  await user.click(await screen.findByText('team-key'))
  await user.keyboard('{Escape}')
  expect(await screen.findByText('API key: team-key')).toBeVisible()

  await user.click(screen.getByRole('button', { name: 'Hide sensitive data' }))
  expect(screen.queryByText(/team-key/)).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Filter by node' }))
  expect(await screen.findByText('demo-model')).toBeVisible()
  expect(screen.queryByText(/team-key|qa-team/)).not.toBeInTheDocument()
  await user.keyboard('{Escape}')
  await user.click(screen.getByRole('button', { name: 'Show sensitive data' }))
  expect(await screen.findByText('API key: team-key')).toBeVisible()

  await user.click(screen.getByRole('button', { name: 'API key' }))
  expect(screen.queryByText('API key: team-key')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'API key' }))
  const modelColumn = screen.getByRole('button', { name: 'Model' })
  await user.click(modelColumn)
  expect(screen.getByRole('button', { name: 'Group' })).toHaveAttribute(
    'aria-disabled',
    'true'
  )
  await user.click(screen.getByRole('button', { name: 'Hide sensitive data' }))
  expect(screen.getByRole('button', { name: 'Filter by node' })).toBeDisabled()
  await user.click(modelColumn)
  expect(screen.getByRole('button', { name: 'Filter by node' })).toBeEnabled()
})
