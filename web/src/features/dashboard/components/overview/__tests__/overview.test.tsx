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
import { act, cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import dayjs from 'dayjs'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import {
  type OverviewPeriod,
  overviewWindow,
} from '@/features/dashboard/lib/overview'
import { api } from '@/lib/api'
import { formatQuota } from '@/lib/format'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { OverviewDashboard } from '../overview-dashboard'

vi.mock('@/lib/vchart', () => ({
  VChart: () => <canvas />,
  ThemeManager: { registerTheme: vi.fn(), setCurrentTheme: vi.fn() },
}))

const NOW = new Date('2026-12-08T18:40:20')
const BALANCE = 2_000_000
const at = (time: string) => dayjs(time).unix()

// The last 24 hours spent 400,000 on 4 requests and 1,500 tokens; the 24
// hours before spent half as much on half as many requests, and as many tokens.
const CURRENT_USAGE = [
  {
    created_at: at('2026-12-08T10:00:00'),
    model_name: 'gpt-a',
    quota: 300_000,
    count: 3,
    token_used: 1200,
  },
  {
    created_at: at('2026-12-08T18:00:00'),
    model_name: 'gpt-b',
    quota: 100_000,
    count: 1,
    token_used: 300,
  },
]
const PREVIOUS_USAGE = [
  {
    created_at: at('2026-12-07T10:00:00'),
    model_name: 'gpt-a',
    quota: 200_000,
    count: 2,
    token_used: 1500,
  },
]
const RECENT_LOG = {
  id: 1,
  type: 2,
  created_at: NOW.getTime() / 1000 - 60,
  model_name: 'gpt-a',
  token_name: 'default-key',
  prompt_tokens: 1000,
  completion_tokens: 200,
  quota: 300_000,
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

// Windows taken at NOW answer with the fixtures; any other window (the clock
// has moved on) answers with `later`.
function usageFor(start: number, later: unknown) {
  for (const period of ['24h', '7d', '30d'] as OverviewPeriod[]) {
    const window = overviewWindow(period, NOW.getTime() / 1000)
    if (start === window.start) return CURRENT_USAGE
    if (start === window.previous.start) return PREVIOUS_USAGE
  }
  return later
}

let queryClient: QueryClient | undefined

// Every endpoint answers at once unless the test passes a promise for it.
async function renderOverview(options: {
  role: number
  status?: Record<string, unknown> | Promise<unknown>
  self?: Promise<unknown> | Error
  emptyUsage?: boolean
  usage?: typeof CURRENT_USAGE
  performance?: Record<string, unknown>
  recentLogs?: Promise<unknown>
  laterUsage?: Promise<unknown>
  path?: string
}) {
  useAuthStore
    .getState()
    .auth.setUser({ id: 1, username: 'alice', role: options.role })
  vi.spyOn(api, 'get').mockImplementation(async (url, config) => {
    const answer = async () => {
      if (url === '/api/status') return options.status ?? {}
      if (url === '/api/user/self') {
        if (options.self instanceof Error) throw options.self
        return options.self ?? { quota: BALANCE }
      }
      if (url === '/api/data/self') {
        if (options.emptyUsage) return []
        if (options.usage) return options.usage
        const params = (config as { params: { start_timestamp: number } })
          .params
        return usageFor(params.start_timestamp, options.laterUsage ?? [])
      }
      if (url.startsWith('/api/log/self?')) {
        return options.recentLogs ?? { items: [RECENT_LOG], total: 1 }
      }
      if (url === '/api/data/perf-metrics/summary') {
        return options.performance ?? { models: [] }
      }
      throw new Error(`unexpected read of ${url}`)
    }
    return { data: { success: true, data: await answer() } }
  })

  const root = createRootRoute()
  const auth = createRoute({ getParentRoute: () => root, id: '_authenticated' })
  const dashboard = createRoute({
    getParentRoute: () => auth,
    path: '/dashboard/$section',
    component: OverviewDashboard,
    validateSearch: (search: Record<string, unknown>) =>
      search as { period?: OverviewPeriod },
  })
  const router = createRouter({
    routeTree: root.addChildren([auth.addChildren([dashboard])]),
    history: createMemoryHistory({
      initialEntries: [options.path ?? '/dashboard/overview'],
    }),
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
  await screen.findByRole('heading', { name: 'Overview', level: 1 })
  return router
}

function reads(match: (url: string) => boolean) {
  return vi.mocked(api.get).mock.calls.filter(([url]) => match(url))
}

function kpi(label: string) {
  const cell = screen.getByText(label, { selector: 'dt' }).parentElement
  if (!cell) throw new Error(`no figure for ${label}`)
  return within(cell)
}

// Base UI reads viewport animations when a scroll area (API info) gets data.
const animationApi = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  'getAnimations'
)

beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  Object.defineProperty(HTMLElement.prototype, 'getAnimations', {
    configurable: true,
    value: () => [],
  })
})

afterEach(async () => {
  // Unmount first, or the page refetches against the restored mocks.
  cleanup()
  await queryClient?.cancelQueries()
  queryClient?.clear()
  vi.useRealTimers()
  vi.restoreAllMocks()
  useAuthStore.getState().auth.setUser(null)
  if (animationApi) {
    Object.defineProperty(HTMLElement.prototype, 'getAnimations', animationApi)
  } else Reflect.deleteProperty(HTMLElement.prototype, 'getAnimations')
})

test("a user sees the period's figures against the period before, and no setup", async () => {
  await renderOverview({ role: ROLE.USER })

  expect(
    await kpi('Balance').findByText(formatQuota(BALANCE))
  ).toBeInTheDocument()
  // 400,000 a day nearly (23 h 40 min so far) lasts 2,000,000 for 4.9 days.
  expect(
    await kpi('Balance').findByText('Enough for about 4 days')
  ).toBeVisible()
  expect(kpi('Spend').getByText(formatQuota(400_000))).toBeInTheDocument()
  expect(
    await kpi('Spend').findByText('+100% vs previous 24 hours')
  ).toBeVisible()
  expect(kpi('Requests').getByText('4')).toBeInTheDocument()
  expect(kpi('Requests').getByText('+100% vs previous 24 hours')).toBeVisible()
  expect(kpi('Tokens').getByText('0% vs previous 24 hours')).toBeVisible()

  expect(
    screen.getByRole('heading', { name: 'Spend by hour', level: 2 })
  ).toBeVisible()
  expect(
    await screen.findByRole('heading', { name: 'Recent requests', level: 2 })
  ).toBeVisible()
  expect(screen.getByText('default-key')).toBeVisible()
  const history = screen.getByRole('table', { name: 'Recent requests' })
  expect(
    within(history).getByRole('columnheader', { name: 'Model' })
  ).toBeVisible()
  expect(
    within(history).getByRole('columnheader', { name: 'Cost' })
  ).toBeVisible()
  expect(
    within(history).getByRole('cell', { name: 'default-key' })
  ).toBeVisible()
  expect(screen.getByRole('link', { name: 'Top up' })).toHaveAttribute(
    'href',
    '/wallet'
  )

  expect(screen.queryByText('Console setup')).not.toBeInTheDocument()
  expect(reads((url) => url === '/api/channel')).toHaveLength(0)
  expect(reads((url) => url.startsWith('/api/token/'))).toHaveLength(0)
  expect(reads((url) => url === '/api/models/missing')).toHaveLength(0)
  expect(reads((url) => url === '/api/data/perf-metrics/summary')).toHaveLength(
    0
  )
})

test('the blocks below the chart wait for their reads and appear together', async () => {
  const logs = deferred<unknown>()
  await renderOverview({ role: ROLE.USER, recentLogs: logs.promise })

  await kpi('Spend').findByText('+100% vs previous 24 hours')
  expect(screen.queryByText('Recent requests')).not.toBeInTheDocument()

  await act(async () => logs.resolve({ items: [], total: 0 }))

  expect(
    await screen.findByRole('heading', { name: 'Recent requests', level: 2 })
  ).toBeVisible()
  expect(screen.getByText('No requests yet')).toBeVisible()
})

test('a super admin sees populated content without console setup or inventory reads', async () => {
  await renderOverview({
    role: ROLE.SUPER_ADMIN,
    status: {
      announcements_enabled: true,
      announcements: [],
      faq_enabled: false,
      api_info_enabled: true,
      api_info: [
        {
          id: 1,
          url: 'https://api.example.com',
          route: 'main',
          description: 'Main route',
          color: 'blue',
        },
      ],
      uptime_kuma_enabled: false,
    },
  })

  await screen.findByRole('heading', { name: 'Recent requests' })
  expect(screen.queryByText('Console setup')).not.toBeInTheDocument()
  for (const prefix of ['/api/channel', '/api/token/', '/api/models/missing']) {
    expect(reads((url) => url.startsWith(prefix))).toHaveLength(0)
  }

  // A content panel shows only with content.
  expect(
    screen.getByRole('heading', { name: 'API Info', level: 2 })
  ).toBeVisible()
  expect(
    screen.queryByRole('heading', { name: 'Announcements' })
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('heading', { name: 'Performance health' })
  ).not.toBeInTheDocument()
  expect(reads((url) => url === '/api/uptime/status')).toHaveLength(0)
  const user = userEvent.setup()
  const details = screen.getByRole('button', { name: 'API details for main' })
  expect(details).toHaveAttribute('aria-expanded', 'false')
  details.focus()
  await user.keyboard('{Enter}')
  expect(details).toHaveAttribute('aria-expanded', 'true')
  const panel = document.querySelector(
    `[id="${details.getAttribute('aria-controls')}"]`
  )
  expect(panel).toHaveTextContent('Main route')
  expect(panel).toHaveTextContent('https://api.example.com')
  expect(screen.getByRole('button', { name: 'Copy URL' })).toBeEnabled()
  await user.click(details)
  expect(details).toHaveAttribute('aria-expanded', 'false')
})

test('the period lives in the address and reads its own window', async () => {
  const user = userEvent.setup()
  const router = await renderOverview({ role: ROLE.USER })
  await kpi('Spend').findByText('+100% vs previous 24 hours')

  await user.click(screen.getByRole('tab', { name: '7 days' }))

  expect(router.state.location.search).toEqual({ period: '7d' })
  expect(
    await kpi('Spend').findByText('+100% vs previous 7 days')
  ).toBeVisible()
  expect(
    screen.getByRole('heading', { name: 'Spend by day', level: 2 })
  ).toBeVisible()
  const week = overviewWindow('7d', NOW.getTime() / 1000)
  const starts = reads((url) => url === '/api/data/self').map(
    ([, config]) =>
      (config as { params: { start_timestamp: number } }).params.start_timestamp
  )
  expect(starts).toEqual(
    expect.arrayContaining([week.start, week.previous.start])
  )

  // Back to the default period, the address loses the parameter.
  await user.click(screen.getByRole('tab', { name: '24 hours' }))
  expect(router.state.location.search).toEqual({})
})

test('a period longer than the log range is not offered, even from the address', async () => {
  await renderOverview({
    role: ROLE.USER,
    status: { log_max_range_days: 7 },
    path: '/dashboard/overview?period=30d',
  })

  expect(
    await kpi('Spend').findByText('+100% vs previous 24 hours')
  ).toBeVisible()
  expect(screen.getByRole('tab', { name: '7 days' })).toBeVisible()
  expect(screen.queryByRole('tab', { name: '30 days' })).not.toBeInTheDocument()
})

test('the weekly spend chart carries its period to analytics', async () => {
  const router = await renderOverview({ role: ROLE.USER })

  await userEvent.click(screen.getByRole('tab', { name: '7 days' }))
  const chart = screen.getByRole('region', { name: 'Spend by day' })
  await userEvent.click(within(chart).getByRole('link', { name: 'Analytics' }))

  expect(router.state.location.pathname).toBe('/dashboard/models')
  expect(router.state.location.search).toEqual({ period: '7d' })
})

test('with usage statistics off the spend chart offers no analytics', async () => {
  await renderOverview({
    role: ROLE.USER,
    status: { enable_data_export: false },
  })

  const chart = await screen.findByRole('region', { name: 'Spend by hour' })
  expect(
    within(chart).queryByRole('link', { name: 'Analytics' })
  ).not.toBeInTheDocument()
})

test('spend by model lists each positive amount instead of a combined remainder on the overview', async () => {
  const usage = Array.from({ length: 12 }, (_, index) => ({
    ...CURRENT_USAGE[0],
    model_name: `test-model-${index}`,
    quota: (index + 1) * 5000,
  }))
  await renderOverview({ role: ROLE.USER, usage })
  const panel = within(
    await screen.findByRole('region', { name: 'Spend by model' })
  )
  await panel.findByText('test-model-11')
  const rows = panel.getAllByRole('listitem')
  expect(rows).toHaveLength(12)
  expect(rows[0]).toHaveTextContent('test-model-11')
  expect(rows.at(-1)).toHaveTextContent('test-model-0')
  expect(panel.queryByText('Other')).toBeNull()
})

test('the overview distinguishes tiny positive shares from zero and a near-total from 100%', async () => {
  const usage = [
    { ...CURRENT_USAGE[0], quota: 999999 },
    { ...CURRENT_USAGE[1], quota: 1 },
  ]
  await renderOverview({ role: ROLE.USER, usage })
  const panel = within(
    await screen.findByRole('region', { name: 'Spend by model' })
  )
  expect(await panel.findByText('<0.01%')).toBeVisible()
  expect(panel.getByText('>99.99%')).toBeVisible()
  // A chart next to this panel can be much taller than two rows.
  expect(panel.getByRole('list')).not.toHaveClass('justify-between')
})

test('with the analytics hidden from the sidebar the spend chart offers no analytics', async () => {
  await renderOverview({
    role: ROLE.USER,
    status: {
      SidebarModulesAdmin: JSON.stringify({
        console: { enabled: true, detail: false },
      }),
    },
  })

  const chart = await screen.findByRole('region', { name: 'Spend by hour' })
  expect(
    within(chart).queryByRole('link', { name: 'Analytics' })
  ).not.toBeInTheDocument()
})

test('with usage statistics off the figures say so and nothing is read', async () => {
  await renderOverview({
    role: ROLE.USER,
    status: { enable_data_export: false },
  })

  expect(
    await kpi('Balance').findByText(formatQuota(BALANCE))
  ).toBeInTheDocument()
  expect(kpi('Balance').getByText('No usage data')).toBeVisible()
  for (const label of ['Spend', 'Requests', 'Tokens']) {
    expect(kpi(label).getByText('Unavailable')).toBeInTheDocument()
    expect(kpi(label).getByText('Usage statistics are off')).toBeVisible()
  }
  expect(reads((url) => url === '/api/data/self')).toHaveLength(0)
})

test('a status that cannot be read does not hold the figures or the blocks below', async () => {
  const status = Promise.reject(new Error('offline'))
  status.catch(() => undefined)
  await renderOverview({ role: ROLE.SUPER_ADMIN, status })

  expect(
    await kpi('Spend').findByText('+100% vs previous 24 hours')
  ).toBeVisible()
  expect(
    await screen.findByRole('heading', { name: 'Recent requests', level: 2 })
  ).toBeVisible()
  expect(reads((url) => url === '/api/status')).toHaveLength(1)
})

test('a page left open moves its window on with the clock, without blanking the figures', async () => {
  vi.useFakeTimers({
    toFake: ['Date', 'setTimeout', 'clearTimeout'],
    shouldAdvanceTime: true,
  })
  vi.setSystemTime(NOW)
  const later = deferred<unknown>()
  await renderOverview({ role: ROLE.USER, laterUsage: later.promise })
  await kpi('Spend').findByText('+100% vs previous 24 hours')

  // 18:40:20 becomes 19:00:01: a new hour opens.
  await act(() => vi.advanceTimersByTimeAsync((19 * 60 + 41) * 1000))

  // The moved window and the one before it are read; the 24 hours now start
  // an hour later.
  const starts = reads((url) => url === '/api/data/self').map(
    ([, config]) =>
      (config as { params: { start_timestamp: number } }).params.start_timestamp
  )
  expect(starts).toHaveLength(4)
  expect(starts).toContain(at('2026-12-07T20:00:00'))
  // The last window's figures stay while the moved one loads.
  expect(kpi('Spend').getByText(formatQuota(400_000))).toBeInTheDocument()
  expect(
    screen.getByText('Spend', { selector: 'dt' }).closest('dl')
  ).toHaveAttribute('aria-busy', 'false')

  await act(async () => later.resolve([]))

  expect(await kpi('Spend').findByText(formatQuota(0))).toBeInTheDocument()
})

test('without a balance the balance says so and states no runway', async () => {
  const self = Promise.reject(new Error('offline'))
  self.catch(() => undefined)
  await renderOverview({ role: ROLE.USER, self })

  await kpi('Spend').findByText('+100% vs previous 24 hours')
  expect(kpi('Balance').getByText('Unavailable')).toBeInTheDocument()
  const runway = screen
    .getByText('Balance', { selector: 'dt' })
    .parentElement?.querySelectorAll('dd')[1]
  expect(runway).toBeEmptyDOMElement()
})

test('the blocks below the chart also wait for the status, which decides the content panels', async () => {
  const status = deferred<unknown>()
  await renderOverview({ role: ROLE.USER, status: status.promise })
  await vi.waitFor(() =>
    expect(reads((url) => url.startsWith('/api/log/self?'))).toHaveLength(1)
  )
  await act(async () => {})
  expect(screen.queryByText('Recent requests')).not.toBeInTheDocument()

  await act(async () =>
    status.resolve({
      faq_enabled: true,
      faq: [{ id: 1, question: 'Q?', answer: 'A.' }],
    })
  )

  expect(
    await screen.findByRole('heading', { name: 'Recent requests', level: 2 })
  ).toBeVisible()
  expect(screen.getByText('Q?')).toBeVisible()
})

const NEW_ACCOUNT = { quota: 0, used_quota: 0, request_count: 0 }

test('a new client sees their balance and empty activity without onboarding reads', async () => {
  await renderOverview({
    role: ROLE.USER,
    self: Promise.resolve(NEW_ACCOUNT),
    recentLogs: Promise.resolve({ items: [], total: 0 }),
    emptyUsage: true,
  })
  expect(await screen.findByText('No requests yet')).toBeVisible()
  expect(await kpi('Balance').findByText('Not topped up yet')).toBeVisible()
  expect(screen.queryByRole('region', { name: 'Get started' })).toBeNull()
  expect(screen.getByRole('region', { name: 'Spend by hour' })).toBeVisible()
  for (const prefix of ['/api/subscription/self', '/api/token/']) {
    expect(reads((url) => url.startsWith(prefix))).toHaveLength(0)
  }
})

test('the overview never promotes hidden wallet, chat, model, key or log routes', async () => {
  await renderOverview({
    role: ROLE.USER,
    self: Promise.resolve(NEW_ACCOUNT),
    recentLogs: Promise.resolve({ items: [], total: 0 }),
    emptyUsage: true,
    status: {
      SidebarModulesAdmin: JSON.stringify({
        chat: { enabled: false },
        personal: { topup: false },
        console: { token: false, log: false, pricing: false },
      }),
    },
  })
  await screen.findByText('No requests yet')
  for (const to of [
    '/wallet',
    '/keys',
    '/chat',
    '/pricing',
    '/usage-logs/common',
  ]) {
    expect(document.querySelector(`a[href="${to}"]`)).toBeNull()
  }
})

test('a balance spent to nothing is still an alarm', async () => {
  await renderOverview({
    role: ROLE.USER,
    self: Promise.resolve({ quota: 0, used_quota: 600_000, request_count: 6 }),
  })

  expect(await kpi('Balance').findByText('Balance depleted')).toHaveClass(
    'text-destructive'
  )
  expect(
    kpi('Balance').queryByText('Not topped up yet')
  ).not.toBeInTheDocument()
})

test('switching the period keeps the figures on screen until the new ones arrive', async () => {
  const user = userEvent.setup()
  await renderOverview({ role: ROLE.USER })
  expect(
    await kpi('Spend').findByText(formatQuota(400_000))
  ).toBeInTheDocument()
  const answers = vi.mocked(api.get).getMockImplementation()
  if (!answers) throw new Error('the reads are not mocked')
  vi.mocked(api.get).mockImplementation(async (url, config) =>
    url === '/api/data/self'
      ? new Promise(() => undefined)
      : answers(url, config)
  )

  await user.click(screen.getByRole('tab', { name: '7 days' }))

  expect(screen.getByRole('tab', { name: '7 days' })).toHaveAttribute(
    'aria-selected',
    'true'
  )
  expect(kpi('Spend').getByText(formatQuota(400_000))).toBeInTheDocument()
  expect(
    document.querySelector('dl [data-slot=skeleton]')
  ).not.toBeInTheDocument()
})

test('shows channel tests on the admin overview without adding them to request traffic', async () => {
  const summary = { success_rate: 75, avg_latency_ms: 500, avg_tps: 4 }
  await renderOverview({
    role: ROLE.SUPER_ADMIN,
    emptyUsage: true,
    performance: {
      models: [],
      summary: null,
      channel_tests: {
        summary,
        models: [{ ...summary, model_name: 'tested-model', sample_count: 4 }],
      },
    },
  })
  const panel = within(
    await screen.findByRole('region', { name: 'Performance health' })
  )
  expect(panel.getByText('Test success rates by model')).toBeVisible()
  expect(panel.getByText('tested-model')).toBeVisible()
  expect(panel.getByText(/≈.*4.00/)).toBeVisible()
  expect(panel.queryByText('Success rates for the most-used models')).toBeNull()
  expect(kpi('Requests').getByText('0')).toBeVisible()
})
