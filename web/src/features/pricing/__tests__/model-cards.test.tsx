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
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createJSONStorage } from 'zustand/middleware'

import { api } from '@/lib/api'
import { formatTimestamp } from '@/lib/format'
import { createAppQueryClient } from '@/lib/query-client'
import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import { CachedPriceCell } from '../components/cached-price-cell'
import { ModelCard } from '../components/model-card'
import { ModelCardGrid } from '../components/model-card-grid'
import type { PricingModel } from '../types'

function pricingModel(overrides: Partial<PricingModel> = {}): PricingModel {
  return {
    id: 1,
    model_name: 'example-model',
    billing_mode: 'tiered_expr',
    billing_expr: 'tier("base", p * 2 + c * 6)',
    enable_groups: ['default', 'premium'],
    group_ratio: { default: 1, premium: 3 },
    ...overrides,
  }
}

let queryClient: QueryClient
const originalStorage = useSystemConfigStore.persist.getOptions().storage
beforeEach(() => {
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
    clear: () => storage.clear(),
    key: (index: number) => [...storage.keys()][index] ?? null,
    get length() {
      return storage.size
    },
  })
  useSystemConfigStore.persist.setOptions({
    storage: createJSONStorage(() => localStorage),
  })
  useSystemConfigStore.getState().setConfig({
    currency: { ...DEFAULT_CURRENCY_CONFIG, quotaDisplayType: 'USD' },
  })
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  })
})
afterEach(() => {
  queryClient.clear()
  useSystemConfigStore
    .getState()
    .setConfig({ currency: { ...DEFAULT_CURRENCY_CONFIG } })
  vi.useRealTimers()
  vi.unstubAllGlobals()
  useSystemConfigStore.persist.setOptions({ storage: originalStorage })
})

describe('model cards', () => {
  it('distinguishes model availability from measured success, including a change of group', () => {
    const now = Math.floor(Date.now() / 1000)
    const model = pricingModel({
      enable_groups: ['default', 'premium'],
      availability: { state: 'responding', checked_at: now },
      availability_by_group: {
        default: { state: 'listed', checked_at: now },
        premium: { state: 'failed', checked_at: now },
      },
    })
    const props = { model, onClick: vi.fn() }
    const { rerender } = render(<ModelCard {...props} />)
    expect(screen.getByText('Responding')).toBeVisible()
    expect(screen.queryByText('No data')).toBeNull()
    expect(screen.queryByText(/100[.,]00/)).toBeNull()
    rerender(<ModelCard {...props} selectedGroup='default' />)
    expect(screen.getByText('Listed by provider')).toBeVisible()
    expect(screen.queryByText('Responding')).toBeNull()
    rerender(
      <ModelCard
        {...props}
        selectedGroup='premium'
        perf={{ avg_latency_ms: 1350, avg_tps: 0, success_rate: 75 }}
      />
    )
    expect(screen.getByText('Test error')).toBeVisible()
    expect(screen.getByText('75.00%')).toBeVisible()
    expect(screen.getByText('1.35s')).toBeVisible()
    expect(screen.queryByText('Listed by provider')).toBeNull()
    rerender(<ModelCard {...props} selectedGroup='removed' />)
    expect(screen.getByText('No active route')).toBeVisible()
    expect(screen.queryByText('Responding')).toBeNull()
    rerender(
      <ModelCard
        {...props}
        model={{
          ...model,
          enable_groups: ['all'],
          availability_by_group: undefined,
        }}
        selectedGroup='default'
      />
    )
    expect(screen.getByText('No active route')).toBeVisible()
  })

  it.each([
    ['connected', 'No recent check'],
    ['unavailable', 'No active route'],
    ['unlisted', 'Not in provider list'],
  ] as const)(
    'shows %s without inventing performance figures',
    (state, label) => {
      render(
        <ModelCard
          model={pricingModel({ availability: { state } })}
          onClick={vi.fn()}
        />
      )
      expect(screen.getByText(label)).toBeVisible()
      expect(screen.queryByText('No data')).toBeNull()
      expect(screen.queryByText('Latency short')).toBeNull()
      expect(screen.queryByText('Throughput short')).toBeNull()
      expect(screen.getByRole('button', { name: 'Details' })).toBeEnabled()
    }
  )

  it('wraps performance metrics and the details action when a catalog card is narrow', () => {
    render(<ModelCard model={pricingModel()} onClick={vi.fn()} />)
    const metrics = screen.getByLabelText(
      'Performance metrics for the last 24 hours'
    )
    expect(metrics).toHaveClass('flex-wrap')
    const details = within(metrics).getByRole('button', { name: 'Details' })
    expect(details).toBeVisible()
    expect(details).toHaveClass('ml-auto')
  })

  it('aligns prices below wrapping labels and keeps amounts and units inside their column', () => {
    render(
      <ModelCard
        model={pricingModel()}
        selectedGroup='default'
        tokenUnit='M'
        onClick={vi.fn()}
      />
    )
    const prices = within(screen.getByRole('group', { name: 'Pricing' }))
    for (const [label, amount] of [
      ['Input', '$2'],
      ['Output', '$6'],
    ]) {
      const column = prices.getByText(label).parentElement
      if (!column) throw new Error('Expected the price column')
      expect(column).toHaveClass('grid-rows-subgrid', 'row-span-2')
      expect(within(column).getByText(amount)).toHaveClass('wrap-anywhere')
      expect(within(column).getByText('/ 1M')).toHaveClass('wrap-anywhere')
    }
  })

  it('shows separate generic and image cache prices including a free image cache', () => {
    render(
      <CachedPriceCell
        model={pricingModel({
          billing_mode: 'tiered_expr',
          billing_expr:
            'tier("standard", p * 5 + cr * 1.25 + img * 8 + img_cr * 0 + c * 30)',
        })}
        options={{ tokenUnit: 'M' }}
      />
    )
    expect(screen.getByText('Cache Read').parentElement).toHaveTextContent(
      '$1.25'
    )
    expect(screen.getByText('Image Cache').parentElement).toHaveTextContent(
      '$0'
    )
  })
  it('shows fixed prices per request in both token display units', () => {
    const model = pricingModel({
      billing_mode: 'tiered_expr',
      billing_expr: 'tier("request", fixed(0.01))',
    })
    const { rerender } = render(
      <ModelCard model={model} onClick={vi.fn()} tokenUnit='K' />
    )
    expect(screen.getByText('$0.01')).toBeVisible()
    expect(screen.getByText('/ request')).toBeVisible()
    rerender(<ModelCard model={model} onClick={vi.fn()} tokenUnit='M' />)
    expect(screen.getByText('$0.01')).toBeVisible()
    expect(screen.queryByText('/ 1M')).not.toBeInTheDocument()
  })
  it('updates the current time tier at a minute boundary and after returning to the page', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-09-07T08:59:59+08:00'))
    const model = pricingModel({
      billing_mode: 'tiered_expr',
      billing_expr:
        'hour("Asia/Shanghai") >= 9 && hour("Asia/Shanghai") < 12 ? tier("peak", p * 3 + c * 9) : tier("off_peak", p * 1.5 + c * 4.5)',
    })
    render(<ModelCard model={model} onClick={vi.fn()} tokenUnit='M' />)
    expect(screen.getByText('Current period price')).toBeVisible()
    expect(screen.getByText('$1.5')).toBeVisible()
    act(() => vi.advanceTimersByTime(1000))
    expect(screen.getByText('$3')).toBeVisible()
    act(() => {
      vi.setSystemTime(new Date('2026-09-07T12:00:00+08:00'))
      fireEvent(document, new Event('visibilitychange'))
    })
    expect(screen.getByText('$1.5')).toBeVisible()
  })

  it('copies the complete long model name without opening details', async () => {
    const user = userEvent.setup()
    const onClick = vi.fn()
    const name = 'provider/model-with-a-long-name-and-a-version-suffix-20260906'
    render(
      <ModelCard model={pricingModel({ model_name: name })} onClick={onClick} />
    )
    // The name is never clamped, so the card shows all of it: no class like
    // 'line-clamp-2' or 'truncate' on the heading.
    expect(screen.getByRole('heading', { name }).className).not.toMatch(
      /line-clamp|truncate/
    )
    await user.click(screen.getByRole('button', { name: 'Copy model name' }))
    expect(await navigator.clipboard.readText()).toBe(name)
    expect(onClick).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Details' }))
    expect(onClick).toHaveBeenCalledOnce()
    expect(onClick).toHaveBeenCalledWith(name)
  })

  it('leaves out latency and throughput without placeholder bars when metrics are unavailable', () => {
    render(<ModelCard model={pricingModel()} onClick={vi.fn()} />)
    const metrics = screen.getByLabelText(
      'Performance metrics for the last 24 hours'
    )
    expect(within(metrics).getByText('No data')).toBeVisible()
    expect(within(metrics).queryByText('—')).not.toBeInTheDocument()
    expect(within(metrics).queryByText('Latency short')).not.toBeInTheDocument()
    expect(
      within(metrics).queryByText('Throughput short')
    ).not.toBeInTheDocument()
    expect(metrics).not.toHaveTextContent('—s')
    expect(metrics).not.toHaveTextContent('t/s')
    expect(within(metrics).queryByText(/100/)).not.toBeInTheDocument()
    expect(within(metrics).queryByRole('img')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Details' })).toBeEnabled()
  })

  // An embedding or image model answers without output tokens, so it has a
  // latency but never a throughput.
  it('shows the measured latency of a model that reports no throughput', () => {
    render(
      <ModelCard
        model={pricingModel()}
        onClick={vi.fn()}
        perf={{ avg_latency_ms: 1350, avg_tps: 0, success_rate: 100 }}
      />
    )
    const metrics = screen.getByLabelText(
      'Performance metrics for the last 24 hours'
    )
    expect(within(metrics).getByText('Latency short')).toBeVisible()
    expect(within(metrics).getByText('1.35s')).toBeVisible()
    expect(
      within(metrics).queryByText('Throughput short')
    ).not.toBeInTheDocument()
    expect(metrics).not.toHaveTextContent('t/s')
  })

  it.each([
    { description: undefined, case: 'none' },
    { description: '   ', case: 'only spaces' },
  ])(
    'shows no description line when the description is $case',
    ({ description }) => {
      const { container } = render(
        <ModelCard model={pricingModel({ description })} onClick={vi.fn()} />
      )
      const content = container.querySelector<HTMLElement>(
        '[data-slot=card-content]'
      )
      if (!content) throw new Error('Expected the card content')
      expect(within(content).queryByRole('paragraph')).toBeNull()
      expect(container).not.toHaveTextContent('No description available.')
    }
  )

  it('shows the description of a model that has one', () => {
    render(
      <ModelCard
        model={pricingModel({ description: 'Fast general model' })}
        onClick={vi.fn()}
      />
    )
    expect(screen.getByText('Fast general model')).toBeVisible()
  })

  it('keeps the test source and hourly strip together in a padded row that wraps on narrow cards', () => {
    render(
      <ModelCard
        model={pricingModel()}
        onClick={vi.fn()}
        perf={{
          channelTest: true,
          avg_latency_ms: 1200,
          avg_tps: 42,
          success_rate: 50,
          recent_success_series: [
            { ts: 3600, success_rate: 100 },
            { ts: 18000, success_rate: 0 },
          ],
        }}
      />
    )
    const statusStrip = screen.getByRole('img', {
      name: 'Test success rate',
    })
    const sourceRow = screen.getByText('Tests').parentElement
    expect(sourceRow).toContainElement(statusStrip)
    expect(sourceRow).toHaveClass('w-full', 'min-w-0', 'flex-wrap')
    expect(sourceRow).not.toContainElement(
      screen.getByRole('button', { name: 'Details' })
    )
    expect(statusStrip).toHaveClass('gap-px')
    expect(statusStrip).not.toHaveClass('justify-between')
    expect(statusStrip.closest('button')).toHaveClass(
      'px-2',
      'py-1',
      'max-w-full'
    )
  })

  it('shows server history for idle models while preserving the current window metrics', async () => {
    const request = vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        data: {
          window_start: 7200,
          window_end: 93599,
          models: [
            {
              model_name: 'active-model',
              avg_latency_ms: 1200,
              avg_tps: 42,
              success_rate: 99.8,
              recent_success_series: [{ ts: 7200, success_rate: 99.8 }],
            },
          ],
          recent_success_series: {
            'active-model': [
              { ts: 3600, success_rate: 0 },
              { ts: 7200, success_rate: 0 },
            ],
            'idle-model': [
              { ts: 3600, success_rate: 0 },
              { ts: 5400, success_rate: 100 },
            ],
          },
        },
      },
    })
    render(
      <QueryClientProvider client={queryClient}>
        <ModelCardGrid
          models={[
            pricingModel({ model_name: 'active-model' }),
            pricingModel({
              id: 2,
              model_name: 'idle-model',
              availability: { state: 'listed' },
            }),
          ]}
          onModelClick={vi.fn()}
        />
      </QueryClientProvider>
    )
    await screen.findByText('99.80%')
    expect(request).toHaveBeenCalledWith('/api/perf-metrics/summary', {
      params: { hours: 24, recent_model: ['active-model', 'idle-model'] },
      paramsSerializer: { indexes: null },
      signal: expect.any(AbortSignal),
      disableDuplicate: true,
    })
    const idle = screen.getByLabelText('Request history')
    const active = screen.getByLabelText(
      'Performance metrics for the last 24 hours'
    )
    expect(within(active).getByText('1.20s')).toBeVisible()
    const current = within(active).getByRole('img', { name: 'Success rate' })
    expect(within(active).getByText('24h')).toBeVisible()
    expect(current.children).toHaveLength(1)
    expect(current.children[0]).toHaveClass('bg-success')
    const samples = within(idle).getByRole('img', {
      name: 'Hourly success rates over the last 7 days',
    }).children
    expect(samples).toHaveLength(2)
    expect(samples[0]).toHaveClass('bg-destructive')
    expect(samples[1]).toHaveClass('bg-success')
    expect(within(idle).getByText('No measurements in 24h')).toBeVisible()
    expect(within(idle).getByText('Success over 7 days')).toBeVisible()
    expect(within(idle).queryByText('—')).toBeNull()
    expect(within(idle).queryByText('Latency short')).not.toBeInTheDocument()
    expect(within(idle).queryByText('Throughput short')).not.toBeInTheDocument()
    const user = userEvent.setup()
    const activeHistory = within(active).getByRole('button', {
      name: 'Success rate (last 24h)',
    })
    activeHistory.focus()
    await user.keyboard('{Enter}')
    const currentDetails = await screen.findByRole('dialog', {
      name: 'Success rate (last 24h)',
    })
    expect(
      within(currentDetails).getByTitle(formatTimestamp(7200))
    ).toBeVisible()
    expect(within(currentDetails).getByText('99.80%')).toBeVisible()
    await user.keyboard('{Escape}')
    expect(activeHistory).toHaveFocus()
    await user.pointer({
      keys: '[TouchA]',
      target: within(idle).getByRole('button', {
        name: 'Hourly success rates over the last 7 days',
      }),
    })
    const earlier = await screen.findByRole('dialog', {
      name: 'Hourly success rates over the last 7 days',
    })
    const rows = within(earlier).getAllByRole('listitem')
    expect(rows).toHaveLength(2)
    expect(within(rows[0]).getByTitle(formatTimestamp(3600))).toHaveAttribute(
      'datetime',
      new Date(3600000).toISOString()
    )
    expect(rows[0]).toHaveTextContent('0.00%')
    expect(within(rows[1]).getByTitle(formatTimestamp(5400))).toHaveAttribute(
      'datetime',
      new Date(5400000).toISOString()
    )
    expect(rows[1]).toHaveTextContent('100.00%')
  })

  it('rules the price off inside the card instead of boxing it', () => {
    render(<ModelCard model={pricingModel()} onClick={vi.fn()} />)
    const price = screen.getByRole('group', { name: 'Pricing' })
    expect(price).toHaveClass('border-t')
    expect(price).not.toHaveClass('rounded-lg')
    expect(price.className).not.toMatch(/\bbg-/)
  })

  it('keeps group, endpoint and tag overflow counts with their own metadata', () => {
    const groups = ['default-with-a-long-group-name', 'premium', 'internal']
    const endpoints = ['openai-response', 'openai', 'claude', 'gemini', 'jina']
    const tags = [
      'video-generation',
      'high-resolution',
      'fast',
      'batch',
      'hd',
      'pro',
    ]
    render(
      <ModelCard
        model={pricingModel({
          enable_groups: groups,
          supported_endpoint_types: endpoints,
          tags: tags.join(','),
        })}
        onClick={vi.fn()}
      />
    )

    const groupField = screen.getByText('Groups').parentElement
    const endpointField = screen.getByText('API formats').parentElement
    if (!groupField || !endpointField) {
      throw new Error('Expected labeled group and endpoint fields')
    }
    const tagField = screen.getByRole('group', { name: 'Tags' })
    // The fields wrap at their own width instead of sharing two equal halves,
    // so a long endpoint list moves to its own line before it is cut.
    expect(groupField.parentElement).toHaveClass('flex', 'flex-wrap')
    expect(groupField.parentElement).not.toHaveClass('grid-cols-2')
    expect(within(groupField).getByText(groups[0])).toBeVisible()
    expect(within(groupField).getByText('+2')).toHaveAttribute(
      'title',
      groups.slice(1).join(', ')
    )
    expect(
      within(endpointField).getByText(
        'OpenAI Responses, OpenAI Chat Completions, claude, Gemini, jina'
      )
    ).toBeVisible()
    expect(
      within(tagField).getByText('video-generation, high-resolution')
    ).toHaveAttribute('title', tags.join(', '))
    expect(within(tagField).getByText('+4')).toBeVisible()
  })

  // The price lines already name a fixed token or request price; a caption
  // repeating it on every card is the filler the catalogue had.
  it.each([
    ['one token price', 'tier("base", p * 2 + c * 6)'],
    ['one price per request', 'tier("request", fixed(0.01))'],
  ])('adds no pricing caption to %s', (_case, expression) => {
    render(
      <ModelCard
        model={pricingModel({ billing_expr: expression })}
        onClick={vi.fn()}
      />
    )
    const pricing = within(screen.getByRole('group', { name: 'Pricing' }))
    for (const caption of ['Dynamic Pricing', 'Token-based', 'Per Request']) {
      expect(pricing.queryByText(caption)).not.toBeInTheDocument()
    }
  })

  // A card shorter than its row keeps the spare height above the footer;
  // pushed down, the pricing left a gap under the name that read as a
  // missing line.
  it('starts the pricing right after the header instead of at the foot of the card', () => {
    render(<ModelCard model={pricingModel()} onClick={vi.fn()} />)
    expect(screen.getByRole('group', { name: 'Pricing' })).not.toHaveClass(
      'mt-auto'
    )
  })

  it('captions a price that changes with the context length as Dynamic Pricing', () => {
    render(
      <ModelCard
        model={pricingModel({
          billing_expr:
            'len <= 200000 ? tier("standard", p * 3 + c * 15) : tier("long_context", p * 6 + c * 22.5)',
        })}
        onClick={vi.fn()}
      />
    )
    expect(
      within(screen.getByRole('group', { name: 'Pricing' })).getByText(
        'Dynamic Pricing'
      )
    ).toBeVisible()
  })

  it('omits metadata fields when the model has no groups, endpoints or tags', () => {
    render(
      <ModelCard
        model={pricingModel({ enable_groups: [] })}
        onClick={vi.fn()}
      />
    )
    expect(screen.queryByText('Groups')).not.toBeInTheDocument()
    expect(screen.queryByText('API formats')).not.toBeInTheDocument()
    expect(
      screen.queryByRole('group', { name: 'Tags' })
    ).not.toBeInTheDocument()
  })

  it.each([
    { success_rate: 0, expected: '0.00%', tone: 'bg-destructive-subtle' },
    { success_rate: 70, expected: '70.00%', tone: 'bg-warning-subtle' },
    { success_rate: 90, expected: '90.00%', tone: 'bg-success-subtle' },
    { success_rate: 99.8, expected: '99.80%', tone: 'bg-success-subtle' },
    { success_rate: Number.NaN, expected: 'No data', tone: 'bg-muted' },
  ])(
    'shows $expected for the reported request success rate $success_rate',
    ({ success_rate, expected, tone }) => {
      render(
        <ModelCard
          model={pricingModel()}
          onClick={vi.fn()}
          perf={{ avg_latency_ms: 1200, avg_tps: 42, success_rate }}
        />
      )
      const metrics = screen.getByLabelText(
        'Performance metrics for the last 24 hours'
      )
      const status = within(metrics).getByText(expected)
      expect(status).toBeVisible()
      expect(status.closest('[data-slot="status-badge"]')).toHaveClass(tone)
      expect(within(metrics).getByText('Status')).toBeVisible()
      expect(within(metrics).getByText('1.20s')).toBeVisible()
      expect(within(metrics).getByText('Throughput short')).toBeVisible()
      expect(within(metrics).getByText('42.0')).toBeVisible()
    }
  )

  it('keeps group and recharge pricing correct when changing the token unit, including a free cache price', () => {
    const props = {
      model: pricingModel({
        billing_expr: 'tier("base", p * 2 + c * 6 + cr * 0)',
      }),
      onClick: vi.fn(),
      selectedGroup: 'premium',
      showRechargePrice: true,
      priceRate: 3,
      usdExchangeRate: 6,
    }
    const { rerender } = render(<ModelCard {...props} tokenUnit='M' />)
    expect(screen.getByText('Input').parentElement).toHaveTextContent(
      /\$3\s*\/\s*1M/
    )
    expect(screen.getByText('Output').parentElement).toHaveTextContent(
      /\$9\s*\/\s*1M/
    )
    expect(screen.getByText('Cache Read').parentElement).toHaveTextContent(
      /\$0\s*\/\s*1M/
    )
    rerender(<ModelCard {...props} tokenUnit='K' />)
    expect(screen.getByText('Input').parentElement).toHaveTextContent(
      /\$0.003\s*\/\s*1K/
    )
    expect(screen.getByText('Output').parentElement).toHaveTextContent(
      /\$0.009\s*\/\s*1K/
    )
    expect(screen.getByText('Cache Read').parentElement).toHaveTextContent(
      /\$0\s*\/\s*1K/
    )
  })

  it('shows a per-request price with the selected group and recharge multiplier without a token unit', () => {
    render(
      <ModelCard
        model={pricingModel({ billing_expr: 'tier("request", fixed(0.4))' })}
        onClick={vi.fn()}
        selectedGroup='premium'
        showRechargePrice
        priceRate={3}
        usdExchangeRate={6}
        tokenUnit='K'
      />
    )
    expect(screen.getByText('$0.6').parentElement).toHaveTextContent(
      /\$0.6\s*\/\s*request/
    )
    expect(screen.queryByText(/1K|1M/)).not.toBeInTheDocument()
  })

  it('preserves expression prices and makes the selected token unit explicit', () => {
    render(
      <ModelCard
        model={pricingModel({
          billing_mode: 'tiered_expr',
          billing_expr: 'tier("base", p * 3 + c * 15)',
        })}
        onClick={vi.fn()}
        tokenUnit='K'
        selectedGroup='premium'
        showRechargePrice
        priceRate={3}
        usdExchangeRate={6}
      />
    )
    expect(screen.getByText('Input').parentElement).toHaveTextContent(
      /\$0.0045\s*\/\s*1K/
    )
    expect(screen.getByText('Output').parentElement).toHaveTextContent(
      /\$0.0225\s*\/\s*1K/
    )
  })

  it('shows the cache read price of an expression model after its input and output prices', () => {
    render(
      <ModelCard
        model={pricingModel({
          billing_mode: 'tiered_expr',
          billing_expr: 'tier("base", p * 0.15 + c * 0.6 + cr * 0.003)',
        })}
        onClick={vi.fn()}
        tokenUnit='M'
        selectedGroup='default'
      />
    )
    expect(screen.getByText('Input').parentElement).toHaveTextContent(
      /\$0.15\s*\/\s*1M/
    )
    expect(screen.getByText('Output').parentElement).toHaveTextContent(
      /\$0.6\s*\/\s*1M/
    )
    expect(screen.getByText('Cache Read').parentElement).toHaveTextContent(
      /\$0.003\s*\/\s*1M/
    )
  })

  it('shows the cache read price once when a plugin provider already lists it as a main price', () => {
    render(
      <ModelCard
        model={pricingModel({
          billing_plugin_variants: [
            {
              plugin_key: 'alpha',
              plugin_name: 'Alpha',
              billing_expr: 'tier("base", p * 1 + c * 2 + cr * 0.5)',
              billing_usage_schema: {},
            },
          ],
        })}
        onClick={vi.fn()}
        tokenUnit='M'
        selectedGroup='default'
      />
    )
    expect(screen.getAllByText('Cache Read')).toHaveLength(1)
  })

  it('shows the cache read price of an expression model that prices nothing else', () => {
    render(
      <ModelCard
        model={pricingModel({
          billing_mode: 'tiered_expr',
          billing_expr: 'tier("base", cr * 0.5)',
        })}
        onClick={vi.fn()}
        tokenUnit='M'
        selectedGroup='default'
      />
    )
    expect(screen.getByText('Cache Read').parentElement).toHaveTextContent(
      /\$0.5\s*\/\s*1M/
    )
  })

  it('keeps task price ranges in their actual usage unit instead of the selected token unit', () => {
    render(
      <ModelCard
        model={pricingModel({
          billing_mode: 'tiered_expr',
          billing_expr:
            'u("mode") == "pro" ? tier("pro", u("seconds") * 0.8) : tier("std", u("seconds") * 0.4)',
          billing_usage_schema: {
            seconds: { type: 'number', unit: 'second' },
            mode: { enum: ['std', 'pro'] },
          },
        })}
        onClick={vi.fn()}
        tokenUnit='K'
      />
    )
    expect(screen.getByText(/0.4.*0.8/)).toHaveTextContent(/0.4 – \$0.8/)
    expect(screen.getByText(/^\/\s*s$/)).toBeVisible()
    expect(screen.queryByText(/1K|1M/)).not.toBeInTheDocument()
  })

  it('hides a task usage price left at zero while another usage price is set', () => {
    render(
      <ModelCard
        model={pricingModel({
          billing_mode: 'tiered_expr',
          billing_expr: 'tier("base", u("count") * 0 + u("seconds") * 0.7)',
          billing_usage_schema: {
            count: {
              type: 'number',
              unit: 'count',
              description: { en: 'Per-task price' },
            },
            seconds: {
              type: 'number',
              unit: 'second',
              description: { en: 'Video generation unit price' },
            },
          },
        })}
        onClick={vi.fn()}
      />
    )
    expect(screen.getByText('Video generation unit price')).toBeVisible()
    expect(screen.queryByText('Per-task price')).not.toBeInTheDocument()
  })

  it('does not show the tier name of a single-tier task price', () => {
    render(
      <ModelCard
        model={pricingModel({
          billing_mode: 'tiered_expr',
          billing_expr: 'tier("base", u("seconds") * 0.4)',
          billing_usage_schema: { seconds: { type: 'number', unit: 'second' } },
        })}
        onClick={vi.fn()}
      />
    )
    expect(screen.getByText(/^\$0\.4$/)).toBeVisible()
    expect(screen.queryByText('(base)')).not.toBeInTheDocument()
  })

  it('shows the unconfigured usage message without inventing a token price', () => {
    render(
      <ModelCard
        model={pricingModel({
          billing_mode: undefined,
          billing_expr: undefined,
          billing_usage_schema: { seconds: { type: 'number', unit: 'second' } },
        })}
        onClick={vi.fn()}
      />
    )
    expect(
      screen.getByText('Usage-based billing · price not configured')
    ).toBeVisible()
    expect(screen.queryByText('Input')).not.toBeInTheDocument()
  })

  it('shows a spaced task token range with its unit when an example price is present', () => {
    render(
      <ModelCard
        model={pricingModel({
          billing_mode: 'tiered_expr',
          billing_expr:
            'u("mode") == "pro" ? tier("pro", u("tokens") * 70 / 1000000) : tier("std", u("tokens") * 42 / 1000000)',
          billing_usage_schema: {
            tokens: { type: 'number', unit: 'token' },
            mode: { enum: ['std', 'pro'] },
          },
          billing_usage_examples: [
            { label: '480p · 5s', facts: { tokens: 48000, mode: 'std' } },
          ],
        })}
        onClick={vi.fn()}
        tokenUnit='K'
      />
    )
    expect(screen.getByText('$42 – $70').parentElement).toHaveTextContent(
      '$42 – $70 / 1M token'
    )
    expect(screen.getByText(/480p · 5s ≈/)).toBeVisible()
  })

  it('keeps an unrecognized expression visible with the special billing message', () => {
    const expression =
      'u("seconds") > 30 ? tier("long", u("seconds") * 0.3) : tier("short", u("seconds") * 0.4)'
    render(
      <ModelCard
        model={pricingModel({
          billing_mode: 'tiered_expr',
          billing_expr: expression,
          billing_usage_schema: { seconds: { type: 'number', unit: 'second' } },
        })}
        onClick={vi.fn()}
      />
    )
    expect(screen.getByText('Special billing expression')).toBeVisible()
    expect(screen.getByText(expression)).toBeVisible()
  })

  it('keeps browsing and missing metric values available after the metrics request fails', async () => {
    const request = vi
      .spyOn(api, 'get')
      .mockRejectedValue(new Error('metrics unavailable'))
    const onModelClick = vi.fn()
    render(
      <QueryClientProvider client={queryClient}>
        <ModelCardGrid models={[pricingModel()]} onModelClick={onModelClick} />
      </QueryClientProvider>
    )
    await waitFor(() =>
      expect(
        queryClient.getQueryState([
          'perf-metrics-summary',
          24,
          ['example-model'],
        ])?.status
      ).toBe('error')
    )
    expect(request).toHaveBeenCalledWith('/api/perf-metrics/summary', {
      params: { hours: 24, recent_model: ['example-model'] },
      paramsSerializer: { indexes: null },
      signal: expect.any(AbortSignal),
      disableDuplicate: true,
    })
    expect(
      within(
        screen.getByLabelText('Performance metrics for the last 24 hours')
      ).getByText('No data')
    ).toBeVisible()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Details' }))
    expect(onModelClick).toHaveBeenCalledWith('example-model')
  })

  it.each([403, 500])(
    'keeps the catalog usable after a metrics error %i and can retry',
    async (status) => {
      const navigateToError = vi.fn()
      queryClient = createAppQueryClient(navigateToError)
      vi.spyOn(api, 'get')
        .mockRejectedValueOnce(
          Object.assign(new Error('Unavailable'), { response: { status } })
        )
        .mockResolvedValueOnce({
          data: {
            success: true,
            data: {
              models: [
                {
                  model_name: 'example-model',
                  avg_latency_ms: 1200,
                  success_rate: 100,
                  avg_tps: 42,
                },
              ],
            },
          },
        })
      render(
        <QueryClientProvider client={queryClient}>
          <ModelCardGrid
            models={[pricingModel({ availability: { state: 'listed' } })]}
            onModelClick={vi.fn()}
          />
        </QueryClientProvider>
      )
      const retry = await screen.findByRole('button', { name: 'Retry' })
      expect(screen.getByText('No performance data available')).toBeVisible()
      expect(screen.queryByText('No measurements in 24h')).toBeNull()
      expect(navigateToError).not.toHaveBeenCalled()
      expect(
        screen.getByRole('heading', { name: 'example-model' })
      ).toBeVisible()
      await userEvent.click(retry)
      expect(await screen.findByText('100.00%')).toBeVisible()
      expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
    }
  )

  it('fills rows of two or three cards and fetches metrics for exactly the visible models', async () => {
    const request = vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: { models: [] } },
    })
    const models = Array.from({ length: 49 }, (_, index) =>
      pricingModel({ id: index + 1, model_name: `model-${index + 1}` })
    )
    const user = userEvent.setup()
    const grid = (items: typeof models) => (
      <QueryClientProvider client={queryClient}>
        <ModelCardGrid models={items} onModelClick={vi.fn()} />
      </QueryClientProvider>
    )
    const { rerender } = render(grid(models))
    const scroll = vi.fn()
    const anchor = screen
      .getByRole('heading', { name: 'model-1' })
      .closest('[class*="@container/model-cards"]')
    if (!anchor) throw new Error('Missing model grid')
    Object.defineProperty(anchor, 'scrollIntoView', { value: scroll })
    const previous = screen.getByRole('button', { name: 'Previous page' })
    const next = screen.getByRole('button', { name: 'Next page' })
    expect(previous).toBeDisabled()
    for (const [start, end] of [
      [0, 24],
      [24, 48],
      [48, 49],
    ]) {
      if (start) await user.click(next)
      const names = models.slice(start, end).map((model) => model.model_name)
      expect(
        screen
          .getAllByRole('heading', { level: 3 })
          .map((node) => node.textContent)
      ).toEqual(names)
      expect(request).toHaveBeenLastCalledWith('/api/perf-metrics/summary', {
        params: { hours: 24, recent_model: names },
        paramsSerializer: { indexes: null },
        signal: expect.any(AbortSignal),
        disableDuplicate: true,
      })
    }
    expect(next).toBeDisabled()
    expect(scroll).toHaveBeenCalledTimes(2)
    rerender(grid(models.slice(0, 47)))
    expect(scroll).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('heading', { name: 'model-47' })).toBeVisible()
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(23)
    expect(next).toBeDisabled()
    await user.click(previous)
    expect(screen.getByRole('heading', { name: 'model-1' })).toBeVisible()
    expect(previous).toBeDisabled()
  })

  // The filter rail takes part of the window, so a window breakpoint gave
  // three 223 px cards at 1280 px and cut model names. The columns follow the
  // width of the card area instead, with at most three.
  it('lays the cards out by the width of the card area instead of the window', () => {
    queryClient.setQueryData(['perf-metrics-summary', 24, ['example-model']], {
      success: true,
      data: { models: [] },
    })
    render(
      <QueryClientProvider client={queryClient}>
        <ModelCardGrid models={[pricingModel()]} onModelClick={vi.fn()} />
      </QueryClientProvider>
    )
    const grid = screen
      .getByRole('heading', { name: 'example-model' })
      .closest('[data-slot="card"]')?.parentElement
    expect(grid).toHaveClass('grid')
    expect(grid?.parentElement).toHaveClass('@container/model-cards')
    expect(grid).toHaveClass(
      'grid-cols-1',
      '@min-[35rem]/model-cards:grid-cols-2',
      '@min-[53rem]/model-cards:grid-cols-3'
    )
    // No window breakpoint: matches 'xl:grid-cols-3', not '@min-[53rem]/…'.
    expect(grid?.className).not.toMatch(/(^|\s)(md|lg|xl|2xl):grid-cols/)
  })

  it('shows the first measurement on an open catalog page', async () => {
    vi.useFakeTimers()
    queryClient.setQueryData(['perf-metrics-summary', 24, ['example-model']], {
      success: true,
      data: { models: [] },
    })
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        data: {
          models: [
            {
              model_name: 'example-model',
              success_rate: 99.25,
              avg_tps: 12,
              avg_latency_ms: 345,
            },
          ],
        },
      },
    })
    render(
      <QueryClientProvider client={queryClient}>
        <ModelCardGrid models={[pricingModel()]} onModelClick={vi.fn()} />
      </QueryClientProvider>
    )
    expect(screen.getByText('No data')).toBeVisible()
    await act(() => vi.advanceTimersByTimeAsync(60_001))
    expect(screen.getByText('99.25%')).toBeVisible()
    expect(screen.queryByText('No data')).toBeNull()
  })

  it('shows only sparse valid samples in chronological order without placeholder bars', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-09-07T12:00:00.000Z'))
    const currentHourStart = Math.floor(Date.now() / 1000 / 3600) * 3600

    render(
      <ModelCard
        model={pricingModel()}
        onClick={vi.fn()}
        perf={{
          avg_latency_ms: 1200,
          avg_tps: 42,
          success_rate: 100,
          window_start: currentHourStart - 23 * 3600,
          recent_success_series: [
            { ts: currentHourStart, success_rate: 100 },
            { ts: currentHourStart - 5 * 3600, success_rate: 80 },
            { ts: currentHourStart - 3 * 3600, success_rate: 0 },
          ],
        }}
      />
    )

    const spans = [
      ...screen.getByRole('img', {
        name: 'Success rate',
      }).children,
    ]
    expect(spans).toHaveLength(3)
    expect(spans[0]).toHaveClass('bg-warning')
    expect(spans[1]).toHaveClass('bg-destructive')
    expect(spans[2]).toHaveClass('bg-success')
    vi.useRealTimers()
  })

  it('skips invalid samples without inserting gaps or dropping a zero success rate', () => {
    const windowStart = Date.parse('2026-09-07T00:00:00.000Z') / 1000
    render(
      <ModelCard
        model={pricingModel()}
        onClick={vi.fn()}
        perf={{
          avg_latency_ms: 1200,
          avg_tps: 42,
          success_rate: 50,
          window_start: windowStart,
          recent_success_series: [
            { ts: windowStart, success_rate: 100 },
            { ts: windowStart + 3600, success_rate: Number.NaN },
            { ts: windowStart + 2 * 3600, success_rate: -1 },
            { ts: windowStart + 3 * 3600, success_rate: 101 },
            {
              ts: windowStart + 4 * 3600,
              success_rate: Number.POSITIVE_INFINITY,
            },
            { ts: windowStart + 5 * 3600, success_rate: 0 },
            { ts: Number.NaN, success_rate: 100 },
          ],
        }}
      />
    )

    const spans = [
      ...screen.getByRole('img', {
        name: 'Success rate',
      }).children,
    ]
    expect(spans).toHaveLength(2)
    expect(spans[0]).toHaveClass('bg-success')
    expect(spans[1]).toHaveClass('bg-destructive')
  })

  it('keeps test results from both partial hours of a rolling day', () => {
    const start = Date.parse('2026-09-07T12:00:00Z') / 1000
    render(
      <ModelCard
        model={pricingModel()}
        onClick={vi.fn()}
        perf={{
          channelTest: true,
          avg_latency_ms: 1200,
          avg_tps: 42,
          success_rate: 96,
          window_start: start,
          window_end: start + 24 * 3600 + 1800,
          recent_success_series: Array.from({ length: 25 }, (_, index) => ({
            ts: start + index * 3600,
            success_rate: index === 0 ? 0 : 100,
          })),
        }}
      />
    )
    const samples = screen.getByRole('img', { name: 'Test success rate' })
    expect(samples.children).toHaveLength(25)
    expect(samples.firstElementChild).toHaveClass('bg-destructive')
    expect(samples.lastElementChild).toHaveClass('bg-success')
  })

  it('shows the latest 24 valid samples without requiring hourly window metadata or mutating the series', () => {
    const recentSeries = [
      { ts: 0, success_rate: 0 },
      ...Array.from({ length: 24 }, (_, index) => ({
        ts: (index + 1) * 7200,
        success_rate: 100,
      })),
      { ts: 25 * 7200, success_rate: Number.NaN },
    ].reverse()
    const originalSeries = [...recentSeries]
    render(
      <ModelCard
        model={pricingModel()}
        onClick={vi.fn()}
        perf={{
          avg_latency_ms: 1200,
          avg_tps: 42,
          success_rate: 100,
          recent_success_series: recentSeries,
        }}
      />
    )

    const spans = [
      ...screen.getByRole('img', {
        name: 'Success rate',
      }).children,
    ]
    expect(spans).toHaveLength(24)
    spans.forEach((sample) => {
      expect(sample).toHaveClass('bg-success')
    })
    expect(recentSeries).toEqual(originalSeries)
  })

  it.each([undefined, [], [{ ts: 3600, success_rate: Number.NaN }]])(
    'keeps the measured rate without invented bars when the series has no valid samples: %j',
    (series) => {
      render(
        <ModelCard
          model={pricingModel()}
          onClick={vi.fn()}
          perf={{
            avg_latency_ms: 1200,
            avg_tps: 42,
            success_rate: 100,
            recent_success_series: series,
          }}
        />
      )

      const metrics = screen.getByLabelText(
        'Performance metrics for the last 24 hours'
      )
      expect(within(metrics).getByText('100.00%')).toBeVisible()
      expect(within(metrics).queryByRole('img')).not.toBeInTheDocument()
      expect(within(metrics).queryByText('—')).not.toBeInTheDocument()
    }
  )

  it('shows a single server sample without padding when the browser clock is a day ahead', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-09-07T12:37:00.000Z'))
    const currentHourStart = Math.floor(Date.now() / 1000 / 3600) * 3600

    render(
      <ModelCard
        model={pricingModel()}
        onClick={vi.fn()}
        perf={{
          avg_latency_ms: 1200,
          avg_tps: 42,
          success_rate: 80,
          window_start: currentHourStart - 47 * 3600,
          recent_success_series: [
            { ts: currentHourStart - 29 * 3600, success_rate: 80 },
          ],
        }}
      />
    )

    const spans = [
      ...screen.getByRole('img', {
        name: 'Success rate',
      }).children,
    ]
    expect(spans).toHaveLength(1)
    expect(spans[0]).toHaveClass('bg-warning')
    vi.useRealTimers()
  })
})
