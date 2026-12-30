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
import { QueryClientProvider } from '@tanstack/react-query'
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
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'

import { PHONE_LAYOUT_QUERY } from '@/hooks/use-mobile'
import { api } from '@/lib/api'
import { createAppQueryClient } from '@/lib/query-client'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { Pricing } from '..'
import { ModelDetails } from '../components'
import { ModelDetailsContent } from '../components/model-details'

// The page's details sheet draws charts; the catalog states draw none.
vi.mock('@/lib/vchart', () => ({
  VChart: () => null,
  ThemeManager: { registerTheme: vi.fn(), setCurrentTheme: vi.fn() },
}))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  useAuthStore.getState().auth.reset()
})

// The /api/pricing answer; `null` makes the request fail.
function renderCatalog(options: {
  redirect?: () => void
  role: number
  initialEntry?: string
  waitForPricing?: Promise<void>
  pricing: { data: unknown[]; vendors: unknown[] } | null
}) {
  useAuthStore.setState((state) => ({
    auth: {
      ...state.auth,
      user: { id: 1, username: 'alice', role: options.role },
    },
  }))
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/pricing') {
      await options.waitForPricing
      if (!options.pricing) {
        throw Object.assign(new Error('network down'), {
          response: { status: 500 },
        })
      }
      return {
        data: {
          success: true,
          group_ratio: { default: 1 },
          usable_group: { default: 'Default' },
          supported_endpoint: {
            openai: { path: '/v1/chat/completions', method: 'POST' },
          },
          ...options.pricing,
        },
      }
    }
    return { data: { success: true, data: {} } }
  })

  const rootRoute = createRootRoute()
  const authenticated = createRoute({
    getParentRoute: () => rootRoute,
    id: '_authenticated',
  })
  const pricing = createRoute({
    getParentRoute: () => authenticated,
    path: '/pricing/',
    component: Pricing,
  })
  const channels = createRoute({
    getParentRoute: () => authenticated,
    path: '/channels',
  })
  const details = createRoute({
    getParentRoute: () => authenticated,
    path: '/pricing/$modelId/',
    component: ModelDetails,
  })
  const rankings = createRoute({
    getParentRoute: () => authenticated,
    path: '/rankings/',
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      authenticated.addChildren([pricing, channels, details, rankings]),
    ]),
    history: createMemoryHistory({
      initialEntries: [options.initialEntry ?? '/pricing/'],
    }),
  })
  const queryClient = createAppQueryClient(options.redirect)
  queryClient.setDefaultOptions({ queries: { retry: false, gcTime: 0 } })
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  return router
}

async function openFilter(
  user: ReturnType<typeof userEvent.setup>,
  name: string,
  container = screen.getByRole('complementary')
) {
  const trigger = within(container).getByRole('button', { name })
  if (trigger.getAttribute('aria-expanded') !== 'true') {
    await user.click(trigger)
  }
  return within(await screen.findByRole('dialog', { name }))
}

test('an empty catalog tells a client that no model is available yet and offers nothing to filter', async () => {
  renderCatalog({ role: ROLE.USER, pricing: { data: [], vendors: [] } })

  expect(await screen.findByText('No models available')).toBeVisible()
  expect(
    screen.getByText(
      'No models are available to your account yet. Ask your administrator to add one.'
    )
  ).toBeVisible()
  expect(screen.queryByText('No models match your current filters.')).toBeNull()
  expect(screen.queryByRole('textbox', { name: 'Search models' })).toBeNull()
  expect(screen.queryByRole('complementary')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Filter' })).toBeNull()
  expect(screen.queryByRole('link', { name: 'Open Channels' })).toBeNull()
})

test.each(['/pricing/', '/pricing/chat-model/'])(
  'a model opened from %s has a full-width scrollable area for all API details',
  async (initialEntry) => {
    const user = userEvent.setup()
    renderCatalog({
      role: ROLE.USER,
      initialEntry,
      pricing: {
        data: [
          {
            id: 1,
            model_name: 'chat-model',
            enable_groups: ['default'],
            supported_endpoint_types: ['openai'],
          },
        ],
        vendors: [],
      },
    })
    if (initialEntry === '/pricing/') {
      await user.click(await screen.findByRole('button', { name: 'Details' }))
    }
    await user.click(await screen.findByRole('tab', { name: 'API' }))

    const pane = screen.getByRole('region', { name: 'Model details' })
    expect(pane).toHaveClass('w-full', 'min-h-0', 'flex-1', 'overflow-y-auto')
    expect(pane).toHaveAttribute('tabindex', '0')
    expect(pane).toContainElement(
      screen.getByRole('button', { name: 'Copy code' })
    )
    expect(pane).toContainElement(screen.getByRole('table'))
  }
)

test('model details keep the last metrics and allow a retry on each tab when a refresh fails', async () => {
  const user = userEvent.setup()
  const redirect = vi.fn()
  const client = createAppQueryClient(redirect)
  const model = { id: 1, model_name: 'atlas', enable_groups: ['default'] }
  const response = (rate: number) => {
    const summary = { success_rate: rate, avg_tps: 60, avg_latency_ms: 99 }
    return {
      success: true,
      data: {
        model_name: model.model_name,
        summary,
        groups: [{ ...summary, group: 'default', avg_ttft_ms: 33, series: [] }],
      },
    }
  }
  client.setQueryData(['perf-metrics', model.model_name], response(55.25), {
    updatedAt: 1,
  })
  const request = vi
    .spyOn(api, 'get')
    .mockRejectedValue(
      Object.assign(new Error('Unavailable'), { response: { status: 500 } })
    )
  render(
    <QueryClientProvider client={client}>
      <ModelDetailsContent
        model={model}
        groupRatio={{ default: 1 }}
        usableGroup={{ default: { desc: '', ratio: 1 } }}
        endpointMap={{}}
        autoGroups={[]}
        priceRate={1}
        usdExchangeRate={1}
        tokenUnit='M'
      />
    </QueryClientProvider>
  )
  expect(await screen.findByRole('button', { name: 'Retry' })).toBeVisible()
  expect(screen.getByText('55.25%')).toBeVisible()
  await user.click(screen.getByRole('tab', { name: 'Performance' }))
  const retry = await screen.findByRole('button', { name: 'Retry' })
  await waitFor(() => expect(retry).toBeEnabled())
  expect(screen.getAllByText('55.25%').length).toBeGreaterThan(0)
  expect(redirect).not.toHaveBeenCalled()
  request.mockResolvedValue({ data: response(99.75) })
  await user.click(retry)
  await waitFor(() =>
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  )
  expect(screen.getAllByText('99.75%').length).toBeGreaterThan(0)
  expect(screen.queryByText('55.25%')).toBeNull()
  client.clear()
})

test('the search and display controls use the same edges beside an expanded sidebar', async () => {
  renderCatalog({
    role: ROLE.USER,
    pricing: { data: [{ id: 1, model_name: 'atlas' }], vendors: [] },
  })
  const search = await screen.findByRole('textbox', { name: 'Search models' })
  const display = screen.getByLabelText('Price display mode')
  for (const control of [search, display]) {
    expect(control.parentElement).toHaveClass(
      'max-w-full',
      'md:@max-[42rem]/content:w-screen'
    )
  }
})

test('a new catalog search starts with the first match, even from the third card page', async () => {
  const user = userEvent.setup()
  const data = Array.from({ length: 57 }, (_, index) => ({
    id: index + 1,
    model_name:
      (index < 33 ? 'atlas-' : 'other-') + String(index + 1).padStart(2, '0'),
  }))
  renderCatalog({ role: ROLE.USER, pricing: { data, vendors: [] } })
  const next = await screen.findByRole('button', { name: 'Next page' })
  const results = next.closest<HTMLElement>('[data-slot=section-page-content]')
  if (!results) throw new Error('Missing catalog scroll area')
  await user.click(next)
  await user.click(next)
  expect(screen.getByText('Page 3 of 3')).toBeVisible()
  results.scrollTop = 1800
  const input = screen.getByRole('textbox', { name: 'Search models' })
  await user.type(input, 'atlas')
  expect(await screen.findByText('Page 1 of 2')).toBeVisible()
  expect(screen.getByText('atlas-01')).toBeVisible()
  expect(input).toHaveFocus()
  expect(results.scrollTop).toBe(0)
})

test('Back restores the selected vendor ID and table view without changing other catalog visits', async () => {
  const user = userEvent.setup()
  const router = renderCatalog({
    role: ROLE.USER,
    pricing: {
      data: [
        { id: 1, model_name: 'ember-1', vendor_id: 4 },
        { id: 2, model_name: 'ember-2', vendor_id: 8 },
        { id: 3, model_name: 'ember-3', vendor_id: 8 },
      ],
      vendors: [
        { id: 4, name: 'Common' },
        { id: 8, name: 'Common' },
      ],
    },
  })
  await screen.findByRole('complementary')
  await openFilter(user, 'Model vendors')
  await user.click(
    await screen.findByRole('button', { name: /^Common #8\s*2$/ })
  )
  await user.click(screen.getByRole('button', { name: 'Table view' }))
  await user.type(
    screen.getByRole('textbox', { name: 'Search models' }),
    'ember'
  )
  expect(screen.queryByText('ember-1')).toBeNull()
  await act(() => router.navigate({ to: '/channels' }))
  await act(async () => router.history.back())
  expect(
    await screen.findByRole('textbox', { name: 'Search models' })
  ).toHaveValue('ember')
  expect(screen.getByRole('button', { name: 'Table view' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await openFilter(user, 'Model vendors')
  expect(
    screen.getByRole('button', { name: /^Common #8\s*2$/ })
  ).toHaveAttribute('aria-pressed', 'true')
  expect(screen.queryByText('ember-1')).toBeNull()
  await act(() => router.navigate({ to: '/channels' }))
  await act(() => router.navigate({ to: '/pricing' }))
  expect(
    await screen.findByRole('button', { name: 'Card view' })
  ).toHaveAttribute('aria-pressed', 'true')
  expect(await screen.findByText('ember-1')).toBeVisible()
})

test('a table search replaces history, trims comparisons, and Back returns focus to the model', async () => {
  const user = userEvent.setup()
  const router = renderCatalog({
    role: ROLE.USER,
    initialEntry: '/pricing/?view=table&search=first',
    pricing: {
      data: ['first', 'second'].map((model_name, index) => ({
        id: index + 1,
        model_name,
        enable_groups: ['default'],
        supported_endpoint_types: ['openai'],
      })),
      vendors: [],
    },
  })
  const input = await screen.findByRole('textbox', { name: 'Search models' })
  const length = router.history.length
  await user.clear(input)
  await user.type(input, ' second ')
  const name = await screen.findByRole('button', { name: 'second' })
  await waitFor(() =>
    expect(screen.queryByRole('button', { name: 'first' })).toBeNull()
  )
  expect(input).toHaveValue(' second ')
  expect(router.state.location.search).toMatchObject({
    view: 'table',
    search: ' second ',
  })
  expect(router.history.length).toBe(length)

  name.focus()
  await user.keyboard('{Enter}')
  expect(await screen.findByRole('dialog')).toBeVisible()
  expect(router.state.location.search).toMatchObject({ detail: 'second' })
  expect(router.history.length).toBe(length + 1)
  await act(async () => router.history.back())
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  await waitFor(() => expect(name).toHaveFocus())
  expect(input).toHaveValue(' second ')
  await user.click(screen.getByRole('button', { name: 'Clear search' }))
  await waitFor(() =>
    expect(router.state.location.search).toEqual({ view: 'table' })
  )
})

test('editing inside the model search keeps the caret in place across URL updates', async () => {
  const user = userEvent.setup()
  const router = renderCatalog({
    role: ROLE.USER,
    initialEntry: '/pricing/?search=gpt-mini',
    pricing: { data: [{ id: 1, model_name: 'gpt-4o-mini' }], vendors: [] },
  })
  const input = await screen.findByRole<HTMLInputElement>('textbox', {
    name: 'Search models',
  })
  await user.click(input)
  input.setSelectionRange(4, 4)
  await user.keyboard('4o-')
  expect(input).toHaveValue('gpt-4o-mini')
  await waitFor(() =>
    expect(router.state.location.search).toEqual({ search: 'gpt-4o-mini' })
  )
  expect(input.selectionStart).toBe(7)
  await user.keyboard('{Backspace}{Backspace}')
  expect(input).toHaveValue('gpt-4mini')
  expect(input.selectionStart).toBe(5)
})

test.each([
  ['Reset', 'gpt', { search: 'gpt' }],
  ['Clear all filters', 'claude', {}],
] as const)(
  '%s removes stale linked filters without changing display options',
  async (action, search, kept) => {
    const user = userEvent.setup()
    const router = renderCatalog({
      role: ROLE.USER,
      initialEntry: `/pricing/?view=table&tokenUnit=K&vendor=OpenAI&group=default&search=${search}`,
      pricing: {
        data: [
          {
            id: 1,
            model_name: 'gpt',
            vendor_id: 7,
            enable_groups: ['default'],
          },
          {
            id: 2,
            model_name: 'claude',
            vendor_id: 8,
            enable_groups: ['default'],
          },
        ],
        vendors: [
          { id: 7, name: 'OpenAI' },
          { id: 8, name: 'Anthropic' },
        ],
      },
    })
    const length = router.history.length
    await user.click(await screen.findByRole('button', { name: action }))
    const input = screen.getByRole('textbox', { name: 'Search models' })
    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        view: 'table',
        tokenUnit: 'K',
        ...kept,
      })
    )
    await user.clear(input)
    await user.type(input, 'claude')
    expect(await screen.findByRole('button', { name: 'claude' })).toBeVisible()
    expect(router.state.location.search).toEqual({
      view: 'table',
      tokenUnit: 'K',
      search: 'claude',
    })
    expect(router.history.length).toBe(length)
  }
)

test('a phone table link opens a compact price list and restores the chosen row after details', async () => {
  const matchMedia = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...matchMedia(query),
    matches: query === PHONE_LAYOUT_QUERY,
  }))
  const name = `provider/${'x'.repeat(70)}-1204`
  const router = renderCatalog({
    role: ROLE.USER,
    initialEntry: '/pricing/?view=table&search=provider',
    pricing: {
      data: [
        {
          id: 1,
          model_name: name,
          vendor_id: 1,
          enable_groups: ['default'],
          tags: 'text',
          supported_endpoint_types: ['openai', 'anthropic'],
          billing_mode: 'tiered_expr',
          billing_expr: 'tier("standard", p * 5 + c * 30 + cr * 1.25)',
        },
      ],
      vendors: [{ id: 1, name: 'Example vendor' }],
    },
  })
  const list = await screen.findByRole('list', { name: 'Models' })
  const item = within(list).getByRole('listitem')
  expect(within(item).getByText(/OpenAI Chat Completions/)).toHaveTextContent(
    'Anthropic Messages'
  )
  expect(item).toHaveTextContent('Example vendor')
  expect(within(item).getByText('Input').parentElement).toHaveTextContent(
    /^Input\s*5$/
  )
  expect(within(item).getByText('Output').parentElement).toHaveTextContent(
    /^Output\s*30$/
  )
  expect(within(item).getByText('Cache Read').parentElement).toHaveTextContent(
    /1\.25\s*\/\s*1M$/
  )
  expect(screen.queryByRole('table')).toBeNull()

  const user = userEvent.setup()
  const opener = within(item).getByRole('button', { name })
  await user.click(opener)
  const drawer = await screen.findByRole('dialog', { name })
  expect(
    within(drawer).getByRole('button', { name: 'Copy model name' })
  ).toBeVisible()
  expect(within(drawer).getByText('text')).toBeVisible()
  await act(async () => router.history.back())
  await waitFor(() => expect(opener).toHaveFocus())
  expect(router.state.location.search).toEqual({
    view: 'table',
    search: 'provider',
  })

  const settings = screen.getByRole('button', { name: 'Display Options' })
  await user.click(settings)
  const panel = await screen.findByRole('dialog', { name: 'Display Options' })
  await user.selectOptions(
    within(panel).getByRole('combobox', { name: 'Sort' }),
    'input-price-low'
  )
  expect(
    within(panel).getByRole('option', { name: 'Input Price: Low to High' })
  ).toHaveTextContent('Input price ↑')
  expect(within(panel).getByRole('combobox', { name: 'Sort' })).toHaveValue(
    'input-price-low'
  )
  await user.click(within(panel).getByRole('button', { name: '/1K' }))
  expect(within(panel).getByRole('button', { name: '/1K' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await user.keyboard('{Escape}')
  await waitFor(() => expect(settings).toHaveFocus())
  expect(item).toHaveTextContent('1K')
})

test.each([
  { phone: true, close: 'Escape' },
  { phone: false, close: 'Back' },
])(
  'restores focus to the same model after a layout change and $close',
  async ({ phone, close }) => {
    const matchMedia = window.matchMedia.bind(window)
    const changes = new EventTarget()
    let mobile = phone
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => {
      const media = matchMedia(query)
      if (query !== PHONE_LAYOUT_QUERY) return media
      return {
        ...media,
        matches: mobile,
        addEventListener: changes.addEventListener.bind(changes),
        removeEventListener: changes.removeEventListener.bind(changes),
      }
    })
    const name = 'provider/model["extended"]'
    const router = renderCatalog({
      role: ROLE.USER,
      initialEntry: '/pricing/?view=table&search=provider',
      pricing: {
        data: [
          { id: 1, model_name: 'provider/first' },
          { id: 2, model_name: name },
        ],
        vendors: [],
      },
    })
    const user = userEvent.setup()
    const opener = await screen.findByRole('button', { name })
    await user.click(opener)
    expect(await screen.findByRole('dialog', { name })).toBeVisible()
    act(() => {
      mobile = !mobile
      changes.dispatchEvent(new Event('change'))
    })
    expect(opener).not.toBeInTheDocument()
    if (close === 'Back') await act(async () => router.history.back())
    else await user.keyboard('{Escape}')
    const replacement = await screen.findByRole('button', { name })
    await waitFor(() => expect(replacement).toHaveFocus())
    expect(router.state.location.search).toEqual({
      view: 'table',
      search: 'provider',
    })
  }
)

test('a long ID wraps inside the model column and still opens the exact model', async () => {
  const user = userEvent.setup()
  const name = `provider/${'x'.repeat(70)}-1204`
  const router = renderCatalog({
    role: ROLE.USER,
    initialEntry: '/pricing/?view=table',
    pricing: {
      data: [
        { id: 1, model_name: 'mini' },
        { id: 2, model_name: name },
      ],
      vendors: [],
    },
  })
  const model = await screen.findByRole('button', { name })
  // A fixed layout bounds names to the remaining column width, including
  // with the sidebar expanded. The text must wrap without clipping the ID.
  expect(model.closest('table')).toHaveClass('table-fixed')
  expect(model.parentElement).toHaveClass('w-full', 'min-w-0')
  expect(model).toHaveClass('shrink', 'h-auto', 'whitespace-normal')
  expect(within(model).getByText(name)).toHaveClass('wrap-anywhere')
  model.focus()
  await user.keyboard('{Enter}')
  expect(await screen.findByRole('dialog')).toBeVisible()
  expect(router.state.location.search).toMatchObject({ detail: name })
  await user.keyboard('{Escape}')
  await waitFor(() => expect(model).toHaveFocus())
})

test('changing page or search resets only the catalog content, leaving search in view', async () => {
  const user = userEvent.setup()
  renderCatalog({
    role: ROLE.USER,
    initialEntry: '/pricing/?view=table',
    pricing: {
      data: Array.from({ length: 21 }, (_, i) => ({
        id: i + 1,
        model_name: `item-${String(i + 1).padStart(2, '0')}`,
        enable_groups: ['default'],
        supported_endpoint_types: ['openai'],
      })),
      vendors: [],
    },
  })
  const pager = await screen.findByRole('navigation', { name: 'Page' })
  const results = pager.closest<HTMLElement>('[data-slot=section-page-content]')
  if (!results) throw new Error('Missing catalog scroll area')
  results.scrollTop = 800
  await user.click(
    within(pager).getByRole('button', { name: 'Go to next page' })
  )
  expect(await screen.findByRole('button', { name: 'item-21' })).toBeVisible()
  expect(results.scrollTop).toBe(0)
  results.scrollTop = 200
  const input = screen.getByRole('textbox', { name: 'Search models' })
  await user.type(input, 'item-01')
  expect(await screen.findByRole('button', { name: 'item-01' })).toBeVisible()
  expect(input).toHaveFocus()
  expect(results.scrollTop).toBe(0)
})

test('closing a shared drawer link keeps the catalog open', async () => {
  const user = userEvent.setup()
  const router = renderCatalog({
    role: ROLE.USER,
    initialEntry: '/pricing/?detail=chat-model&search=chat',
    pricing: {
      data: [
        {
          id: 1,
          model_name: 'chat-model',
          enable_groups: ['default'],
          supported_endpoint_types: ['openai'],
        },
      ],
      vendors: [],
    },
  })
  await screen.findByRole('dialog')
  await user.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(router.state.location.search).toEqual({ search: 'chat' })
  expect(router.history.length).toBe(1)
})

test('a direct link to a missing model still allows returning to the catalog', async () => {
  const user = userEvent.setup()
  renderCatalog({
    role: ROLE.USER,
    initialEntry: '/pricing/missing/',
    pricing: { data: [], vendors: [] },
  })
  expect(await screen.findByText('Model not found')).toBeVisible()
  expect(screen.getByRole('region', { name: 'Model details' })).toHaveClass(
    'w-full',
    'overflow-y-auto'
  )
  await user.click(screen.getByRole('link', { name: 'Back to Models' }))
  expect(await screen.findByText('No models available')).toBeVisible()
})

test('an empty catalog sends an admin to the Channels page', async () => {
  renderCatalog({ role: ROLE.ADMIN, pricing: { data: [], vendors: [] } })

  expect(
    await screen.findByText(
      'No enabled channel offers a model to your groups yet. Add a channel or enable one, and its models appear here.'
    )
  ).toBeVisible()
  expect(screen.getByRole('link', { name: 'Open Channels' })).toHaveAttribute(
    'href',
    '/channels'
  )
})

test('a catalog that failed to load offers a retry instead of calling itself empty', async () => {
  renderCatalog({ role: ROLE.USER, pricing: null })

  expect(await screen.findByText('Failed to load models')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Retry' })).toBeVisible()
  expect(screen.queryByText('No models available')).toBeNull()
})

test('a failed direct link stays on the model page and retries the catalog', async () => {
  const redirect = vi.fn()
  const user = userEvent.setup()
  renderCatalog({
    role: ROLE.USER,
    redirect,
    initialEntry: '/pricing/gpt-example',
    pricing: null,
  })
  await user.click(await screen.findByRole('button', { name: 'Retry' }))
  expect(
    vi.mocked(api.get).mock.calls.filter(([url]) => url === '/api/pricing')
  ).toHaveLength(2)
  expect(redirect).not.toHaveBeenCalled()
})

test('a catalog without a vendor named all keeps its models and filters on legacy links', async () => {
  renderCatalog({
    role: ROLE.USER,
    initialEntry: '/pricing/?vendor=all',
    pricing: {
      data: [
        {
          id: 1,
          model_name: 'chat-model',
          enable_groups: ['default'],
          supported_endpoint_types: ['openai'],
        },
      ],
      vendors: [],
    },
  })

  expect(
    await screen.findByRole('textbox', { name: 'Search models' })
  ).toBeVisible()
  expect(screen.getByRole('button', { name: 'API formats' })).toBeVisible()
  expect(screen.getByText('chat-model')).toBeVisible()
  expect(screen.queryByText('Filters active')).toBeNull()
  expect(screen.queryByText('No models available')).toBeNull()
})

test.each([
  ['tag=retired-tag', 'Model Tags', 'retired-tag'],
  ['vendor=Retired', 'Model vendors', 'Retired'],
  ['group=retired-group', 'Groups', 'retired-group'],
])(
  'keeps an unavailable linked %s visible and removable',
  async (query, category, value) => {
    const user = userEvent.setup()
    renderCatalog({
      role: ROLE.USER,
      initialEntry: `/pricing/?${query}`,
      pricing: {
        data: [
          {
            id: 1,
            model_name: 'atlas',
            vendor_id: 7,
            tags: 'chat',
            enable_groups: ['default'],
          },
        ],
        vendors: [{ id: 7, name: 'Current' }],
      },
    })
    const rail = await screen.findByRole('complementary')
    const trigger = within(rail).getByRole('button', { name: category })
    expect(trigger).toHaveTextContent(value)
    expect(screen.queryByText('atlas')).toBeNull()
    const menu = await openFilter(user, category)
    const unavailable = menu.getByRole('button', { pressed: true })
    expect(unavailable).toHaveTextContent(value)
    expect(unavailable).toHaveTextContent(/0$/)
    await user.click(unavailable)
    expect(await screen.findByText('atlas')).toBeVisible()
    expect(within(rail).getByRole('button', { name: 'Reset' })).toBeDisabled()
  }
)

test('a vendor named all stays selected after loading, clears, and can be selected again', async () => {
  const user = userEvent.setup()
  let release!: () => void
  const waitForPricing = new Promise<void>((resolve) => {
    release = resolve
  })
  renderCatalog({
    role: ROLE.USER,
    initialEntry: '/pricing/?vendor=all',
    waitForPricing,
    pricing: {
      data: [
        { id: 1, model_name: 'custom-model', vendor_id: 7 },
        { id: 2, model_name: 'gpt-model', vendor_id: -1012 },
      ],
      vendors: [
        { id: 7, name: 'all' },
        { id: -1012, name: 'OpenAI' },
      ],
    },
  })
  await screen.findByRole('heading', { name: 'Models' })
  expect(screen.queryByRole('complementary')).toBeNull()
  release()

  await screen.findByRole('complementary')
  await openFilter(user, 'Model vendors')
  const vendor = await screen.findByRole('button', { name: /^all\s*1$/ })
  expect(vendor).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByText('custom-model')).toBeVisible()
  expect(screen.queryByText('gpt-model')).toBeNull()
  await user.click(screen.getByRole('button', { name: /^All Vendors\s*2$/ }))
  expect(screen.getByText('gpt-model')).toBeVisible()
  expect(screen.getByText('custom-model')).toBeVisible()
  const choices = await openFilter(user, 'Model vendors')
  await user.click(choices.getByRole('button', { name: /^all\s*1$/ }))
  expect(screen.queryByText('gpt-model')).toBeNull()
  await openFilter(user, 'Model vendors')
  await user.click(screen.getByRole('button', { name: /^OpenAI\s*1$/ }))
  expect(screen.getByText('gpt-model')).toBeVisible()
  expect(screen.queryByText('custom-model')).toBeNull()
})

test('legacy vendor links match both namesakes while individual buttons count and filter by ID', async () => {
  const user = userEvent.setup()
  const router = renderCatalog({
    role: ROLE.USER,
    initialEntry: '/pricing/?vendor=Legacy&tokenUnit=K',
    pricing: {
      data: [
        { id: 1, model_name: 'first', vendor_id: 5 },
        { id: 2, model_name: 'second', vendor_id: 8 },
        { id: 3, model_name: 'third', vendor_id: 8 },
        { id: 4, model_name: 'other' },
      ],
      vendors: [
        { id: 5, name: 'Legacy' },
        { id: 8, name: 'Legacy' },
      ],
    },
  })
  const filters = await screen.findByRole('complementary')
  const vendors = within(filters).getByRole('button', { name: 'Model vendors' })
  expect(vendors).toHaveTextContent('Legacy #8')
  expect(vendors).toHaveTextContent('Legacy #5')
  await openFilter(user, 'Model vendors')
  const first = await screen.findByRole('button', { name: /^Legacy #5\s*1$/ })
  const second = screen.getByRole('button', { name: /^Legacy #8\s*2$/ })
  const vendorOptions = () =>
    screen.getAllByRole('button', { name: /^Legacy #/ })
  expect(vendorOptions()).toEqual([second, first])
  expect(first).toHaveClass('w-full', 'justify-start')
  expect(screen.getAllByRole('button', { name: 'Details' })).toHaveLength(3)
  expect(screen.queryByText('other')).toBeNull()
  await user.click(first)
  expect(screen.getByText('first')).toBeVisible()
  expect(screen.queryByText('second')).toBeNull()
  expect(vendors).toHaveTextContent('Legacy #5')
  const current = await openFilter(user, 'Model vendors')
  const alternative = current.getByRole('button', { name: /^Legacy #8\s*2$/ })
  expect(alternative).toHaveAttribute('aria-pressed', 'false')
  expect(vendorOptions()).toEqual([
    alternative,
    current.getByRole('button', { name: /^Legacy #5\s*1$/ }),
  ])
  await waitFor(() =>
    expect(router.state.location.search).toEqual({ tokenUnit: 'K' })
  )
  await user.click(alternative)
  expect(screen.queryByText('first')).toBeNull()
  expect(screen.getByText('second')).toBeVisible()
  expect(screen.getByText('third')).toBeVisible()
})

test('pricing filters account for the whole catalog across cards, table and reset', async () => {
  const user = userEvent.setup()
  const tokenModels = Array.from({ length: 45 }, (_, id) => ({
    id: id + 1,
    model_name: `token-${id}`,
    billing_mode: 'tiered_expr',
    billing_expr: 'tier("base", p * 1)',
  }))
  renderCatalog({
    role: ROLE.USER,
    pricing: {
      data: [
        ...tokenModels,
        { id: 46, model_name: 'no-price' },
        {
          id: 47,
          model_name: 'zero-price',
          billing_mode: 'tiered_expr',
          billing_expr: 'tier("free", fixed(0))',
        },
      ],
      vendors: [],
    },
  })
  await screen.findByRole('complementary')
  await openFilter(user, 'Pricing Type')
  expect(
    await screen.findByRole('button', { name: /^All Models\s*47$/ })
  ).toBeVisible()
  expect(
    screen.getByRole('button', { name: /^Token-based\s*45$/ })
  ).toBeVisible()
  await user.click(screen.getByRole('button', { name: /^Unset price\s*1$/ }))
  expect(screen.getByText('no-price')).toBeVisible()
  expect(screen.queryByText('zero-price')).toBeNull()
  await openFilter(user, 'Pricing Type')
  const selected = screen.getByRole('button', {
    name: /^Unset price\s*1$/,
    pressed: true,
  })
  expect(selected).toHaveClass('aria-pressed:text-signal')
  await user.click(selected)
  await openFilter(user, 'Pricing Type')
  expect(
    screen.getByRole('button', { name: /^All Models\s*47$/ })
  ).toHaveAttribute('aria-pressed', 'true')
  expect(screen.queryByText('Filters active')).toBeNull()
  await user.click(screen.getByRole('button', { name: /^Unset price\s*1$/ }))
  await user.click(screen.getByRole('button', { name: 'Table view' }))
  await openFilter(user, 'Pricing Type')
  await user.click(screen.getByRole('button', { name: /^Free of charge\s*1$/ }))
  expect(screen.getByText('zero-price')).toBeVisible()
  expect(screen.queryByText('no-price')).toBeNull()
  expect(screen.getByText('Filters active')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Reset' }))
  await openFilter(user, 'Pricing Type')
  expect(
    screen.getByRole('button', { name: /^All Models\s*47$/ })
  ).toHaveAttribute('aria-pressed', 'true')
  expect(screen.queryByText('Filters active')).toBeNull()
})

test('model search matches an API format by name or by its wire ID', async () => {
  const user = userEvent.setup()
  renderCatalog({
    role: ROLE.USER,
    pricing: {
      data: [
        {
          id: 1,
          model_name: 'first',
          supported_endpoint_types: ['openai-response'],
        },
        {
          id: 2,
          model_name: 'second',
          supported_endpoint_types: ['anthropic'],
        },
      ],
      vendors: [],
    },
  })
  const field = await screen.findByRole('textbox', { name: 'Search models' })
  for (const query of ['OPENAI RESPONSES', 'openai-response']) {
    await user.clear(field)
    await user.type(field, query)
    await waitFor(() => expect(screen.queryByText('second')).toBeNull())
    expect(screen.getByText('first')).toBeVisible()
  }
})

test('a short desktop opens all filters in a sheet without taking focus from search', async () => {
  const media = window.matchMedia.bind(window)
  const changes = new EventTarget()
  let short = true
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => {
    if (!query.includes('(height < 35rem)')) return media(query)
    return {
      ...media(query),
      matches: short,
      addEventListener: changes.addEventListener.bind(changes),
      removeEventListener: changes.removeEventListener.bind(changes),
    }
  })
  const user = userEvent.setup()
  renderCatalog({
    role: ROLE.USER,
    pricing: {
      data: [
        {
          id: 1,
          model_name: 'atlas',
          tags: 'chat',
          vendor_id: 1,
          supported_endpoint_types: ['openai'],
          enable_groups: ['default'],
        },
      ],
      vendors: [{ id: 1, name: 'Atlas' }],
    },
  })
  const search = await screen.findByRole('textbox', { name: 'Search models' })
  expect(screen.queryByRole('complementary')).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Filter' }))
  const sheet = await screen.findByRole('dialog', { name: 'Filter' })
  for (const name of [
    'Groups',
    'Model vendors',
    'Model Tags',
    'Pricing Type',
    'API formats',
  ]) {
    expect(within(sheet).getByRole('button', { name })).toBeVisible()
  }
  await user.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  await user.click(search)
  act(() => {
    short = false
    changes.dispatchEvent(new Event('change'))
  })
  const rail = screen.getByRole('complementary')
  expect(rail).toBeVisible()
  // The keyboard outline must fit the scrollable rail, including its last row.
  expect(within(rail).getByRole('button', { name: 'API formats' })).toHaveClass(
    'focus-visible:-outline-offset-2'
  )
  expect(search).toHaveFocus()
})

test('counts possible replacements and blocks empty combinations across both filter panels', async () => {
  const user = userEvent.setup()
  const media = window.matchMedia.bind(window)
  const changes = new EventTarget()
  let compact = false
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => {
    if (!query.includes('(width < 80rem)')) return media(query)
    return {
      ...media(query),
      matches: compact,
      addEventListener: changes.addEventListener.bind(changes),
      removeEventListener: changes.removeEventListener.bind(changes),
    }
  })
  const token = {
    billing_mode: 'tiered_expr',
    billing_expr: 'tier("base", p * 1)',
  }
  renderCatalog({
    role: ROLE.USER,
    pricing: {
      data: [
        {
          id: 1,
          model_name: 'flash-a',
          vendor_id: 1,
          tags: 'chat,Chat,All',
          supported_endpoint_types: ['openai', 'anthropic', 'anthropic'],
        },
        {
          id: 2,
          model_name: 'flash-b',
          vendor_id: 1,
          tags: 'fast',
          supported_endpoint_types: ['openai'],
        },
        {
          id: 3,
          model_name: 'reasoner',
          vendor_id: 1,
          tags: 'fast',
          supported_endpoint_types: ['openai'],
          ...token,
        },
        {
          id: 4,
          model_name: 'gpt',
          vendor_id: 2,
          tags: 'vision',
          supported_endpoint_types: ['openai-response'],
          ...token,
        },
      ],
      vendors: [
        { id: 1, name: 'DeepSeek' },
        { id: 2, name: 'OpenAI' },
      ],
    },
  })
  let rail = await screen.findByRole('complementary')
  const choose = async (group: string, label: RegExp, container = rail) => {
    const menu = await openFilter(user, group, container)
    await user.click(menu.getByRole('button', { name: label }))
  }
  const checkChoices = async (
    group: string,
    choices: [RegExp, boolean][],
    container = rail
  ) => {
    const menu = await openFilter(user, group, container)
    for (const [name, available] of choices) {
      const option = menu.getByRole('button', { name })
      if (available) expect(option).toBeEnabled()
      else expect(option).toBeDisabled()
    }
    await user.keyboard('{Escape}')
  }

  await choose('Model Tags', /^all\s*1$/)
  expect(screen.getAllByRole('button', { name: 'Details' })).toHaveLength(1)
  await choose('Model Tags', /^All Tags\s*4$/)
  await choose('Pricing Type', /^Unset price\s*2$/)
  await checkChoices('Model vendors', [
    [/^All Vendors\s*2$/, true],
    [/^DeepSeek\s*2$/, true],
    [/^OpenAI\s*0$/, false],
  ])
  await checkChoices('API formats', [[/^OpenAI Responses\s*0$/, false]])
  await checkChoices('Model Tags', [[/^vision\s*0$/, false]])
  await checkChoices('Pricing Type', [
    [/^Token-based\s*2$/, true],
    [/^All Models\s*4$/, true],
  ])
  await choose('Model Tags', /^chat\s*1$/i)
  await checkChoices('Model vendors', [[/^DeepSeek\s*1$/, true]])
  await checkChoices('API formats', [[/^Anthropic Messages\s*1$/, true]])
  await checkChoices('Model Tags', [[/^fast\s*1$/, true]])
  await checkChoices('Pricing Type', [[/^Token-based\s*0$/, false]])
  expect(screen.getAllByRole('button', { name: 'Details' })).toHaveLength(1)
  await user.click(within(rail).getByRole('button', { name: 'Reset' }))
  await choose('Model vendors', /^OpenAI\s*1$/)
  await checkChoices('Pricing Type', [
    [/^Unset price\s*0$/, false],
    [/^Token-based\s*1$/, true],
  ])
  await checkChoices('Model vendors', [[/^DeepSeek\s*3$/, true]])
  await openFilter(user, 'Model vendors')
  act(() => {
    compact = true
    changes.dispatchEvent(new Event('change'))
  })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(rail).not.toBeInTheDocument()
  const filters = screen.getByRole('button', { name: /^Filter\s*1$/ })
  expect(filters).toHaveFocus()
  await user.click(filters)
  const mobile = await screen.findByRole('dialog', { name: 'Filter' })
  await checkChoices('Pricing Type', [[/^Unset price\s*0$/, false]], mobile)
  await choose('Model vendors', /^DeepSeek\s*3$/, mobile)
  await checkChoices('Pricing Type', [[/^Unset price\s*2$/, true]], mobile)
  await openFilter(user, 'Pricing Type', mobile)
  act(() => {
    compact = false
    changes.dispatchEvent(new Event('change'))
  })
  expect(screen.queryByRole('dialog')).toBeNull()
  rail = await screen.findByRole('complementary')
  expect(rail).toContainElement(document.activeElement as HTMLElement)
  await user.type(
    screen.getByRole('textbox', { name: 'Search models' }),
    'flash-a'
  )
  await waitFor(() =>
    expect(
      within(rail).getByRole('button', { name: 'Pricing Type' })
    ).toHaveTextContent(/All Models\s*1$/)
  )
  await checkChoices('Pricing Type', [
    [/^All Models\s*1$/, true],
    [/^Unset price\s*1$/, true],
    [/^Token-based\s*0$/, false],
  ])
  await checkChoices('Model vendors', [[/^OpenAI\s*0$/, false]])
  expect(screen.getByText('flash-a')).toBeVisible()
})

test.each([true, false])(
  'returns to the same ranking for a ranked model (available=%s)',
  async (available) => {
    const user = userEvent.setup()
    const model = {
      id: 1,
      model_name: 'atlas/chat',
      enable_groups: ['default'],
      supported_endpoint_types: ['openai'],
    }
    const router = renderCatalog({
      role: ROLE.USER,
      initialEntry: '/pricing/atlas%2Fchat?rankingPeriod=month',
      pricing: { data: available ? [model] : [], vendors: [] },
    })
    if (available) {
      expect(await screen.findByRole('tab', { name: 'API' })).toBeVisible()
    } else {
      expect(await screen.findByText('Model unavailable')).toBeVisible()
      expect(
        screen.getByText('atlas/chat is unavailable in your catalog.')
      ).toBeVisible()
    }
    await user.click(
      screen.getByRole('link', {
        name: available ? 'Back' : 'Back to rankings',
      })
    )
    await waitFor(() =>
      expect(router.state.location.href).toBe('/rankings?period=month')
    )
  }
)
