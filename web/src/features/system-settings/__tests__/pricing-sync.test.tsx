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
  cleanup,
  render,
  screen,
  within,
  waitFor,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next from 'i18next'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  pricingOptions,
  applyPriceSyncSelections,
  pricingValuesByModel,
} from '@/features/model-pricing/pricing'
import { PHONE_LAYOUT_QUERY } from '@/hooks/use-mobile'
import { api } from '@/lib/api'
import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import { ChannelSelectorDialog } from '../models/channel-selector-dialog'
import { adjustSyncPrice } from '../models/upstream-price-adjustment'
import { SyncPriceCell } from '../models/upstream-price-cells'
import { UpstreamRatioSync } from '../models/upstream-ratio-sync'
import {
  getSyncExpressionPricing,
  type PricingSourceSelections,
} from '../models/upstream-ratio-sync-helpers'
import { UpstreamRatioSyncTable } from '../models/upstream-ratio-sync-table'
import type { PricingSyncModels } from '../types'

const expression = 'tier("base", p * 2 + cr * 0 + c * 8)'
const priced = (billing_expr: string) => ({
  billing_mode: 'tiered_expr',
  billing_expr,
})
const fixed = (price: number) => priced(`tier("request", fixed(${price}))`)
const differences = {
  m: {
    billing_expr: {
      current: 'tier("base", p * 1 + c * 2)',
      upstreams: { upstream: expression },
      confidence: { upstream: true },
    },
  },
}
const prices: PricingSyncModels = {
  m: {
    current: priced('tier("base", p * 1 + c * 2)'),
    upstreams: { upstream: priced(expression) },
  },
}
function TableFixture(props: { prices: PricingSyncModels }) {
  const [selectedSources, setSelectedSources] =
    useState<PricingSourceSelections>({})
  return (
    <UpstreamRatioSyncTable
      prices={props.prices}
      differences={differences}
      selectedSources={selectedSources}
      isDisabled={false}
      isSyncing={false}
      onSelectPrices={(selections) =>
        setSelectedSources((previous) => ({
          ...previous,
          ...Object.fromEntries(
            selections.map((selection) => [selection.model, selection.source])
          ),
        }))
      }
      onUnselectPrices={(models) =>
        setSelectedSources((previous) =>
          Object.fromEntries(
            Object.entries(previous).filter(
              ([model]) => !models.includes(model)
            )
          )
        )
      }
    />
  )
}
afterEach(() => {
  cleanup()
  useSystemConfigStore
    .getState()
    .setConfig({ currency: DEFAULT_CURRENCY_CONFIG })
})

describe('pricing synchronization', () => {
  it('shows every dollar price inline, including an explicit zero cache price', () => {
    render(
      <TableFixture
        prices={{ m: { current: {}, upstreams: prices.m.upstreams } }}
      />
    )
    expect(screen.getByText('$2')).toBeVisible()
    expect(screen.getByText('$8')).toBeVisible()
    expect(screen.getByText('$0')).toBeVisible()
    expect(screen.getByText('Cache Read')).toBeVisible()
    expect(
      screen.queryByRole('button', { name: /details/i })
    ).not.toBeInTheDocument()
  })

  it('parses expression prices inline while copying the unchanged source expression', async () => {
    render(
      <TableFixture
        prices={{
          m: {
            current: {},
            upstreams: {
              upstream: {
                billing_mode: 'tiered_expr',
                billing_expr: expression,
              },
            },
          },
        }}
      />
    )
    expect(screen.queryByText(expression)).not.toBeInTheDocument()
    expect(screen.getByText('$2')).toBeVisible()
    expect(screen.getByText('$8')).toBeVisible()
    expect(screen.getByText('$0')).toBeVisible()
    expect(
      screen.getByRole('button', { name: 'Copy billing expression' })
    ).toBeVisible()
    expect(
      screen.queryByRole('button', { name: /details/i })
    ).not.toBeInTheDocument()
    const user = userEvent.setup()
    const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    await user.click(
      screen.getByRole('button', { name: 'Copy billing expression' })
    )
    expect(copy).toHaveBeenCalledWith(expression)
  })

  it('shows every parsed tier and falls back to the full expression when pricing cannot be parsed safely', () => {
    const tiered =
      'len <= 272000 ? tier("0_272k", p * 2 + cr * 0.2 + cc * 2.5 + cc12h * 5 + c * 12) : tier("272k_plus", p * 4 + cr * 0.4 + cc * 5 + cc12h * 10 + c * 18)'
    const custom = 'tier("custom", p * 2 + c * 8) * max(1, param("factor"))'
    render(
      <TableFixture
        prices={{
          tiered: {
            current: {},
            upstreams: {
              upstream: { billing_mode: 'tiered_expr', billing_expr: tiered },
            },
          },
          custom: {
            current: {},
            upstreams: {
              upstream: { billing_mode: 'tiered_expr', billing_expr: custom },
            },
          },
        }}
      />
    )
    expect(screen.queryByText(tiered)).not.toBeInTheDocument()
    expect(screen.getByText('Full input length <= 272,000')).toBeVisible()
    expect(screen.getByText('272k_plus')).toBeVisible()
    expect(screen.getAllByText('Cache Write (12h)')).toHaveLength(2)
    expect(
      screen.getAllByRole('definition').map((cell) => cell.textContent)
    ).toEqual([
      '$2',
      '$12',
      '$0.2',
      '$2.5',
      '$5',
      '$4',
      '$18',
      '$0.4',
      '$5',
      '$10',
    ])
    expect(screen.getByText(custom)).toBeVisible()
  })

  it('shows an explicit zero price only in the tier that defines it', () => {
    const parsed = getSyncExpressionPricing(
      'len <= 100 ? tier("short", p * 2 + c * 8 + cr * 0) : tier("long", p * 4 + c * 12)',
      (key) => key
    )
    expect(
      parsed?.tiers.map((tier) =>
        tier.lines.filter((line) => line.label === 'Cache Read')
      )
    ).toEqual([[{ label: 'Cache Read', value: '$0' }], []])
  })

  it('updates the tier threshold when the interface language changes', async () => {
    const billingExpr =
      'len <= 272000 ? tier("short", p * 1) : tier("long", p * 2)'
    render(
      <SyncPriceCell
        values={{ billing_mode: 'tiered_expr', billing_expr: billingExpr }}
      />
    )
    const thresholds = {
      en: '272,000',
      fr: '272\u202f000',
      ja: '272,000',
      ru: '272\u00a0000',
      vi: '272.000',
      'invalid locale': (272000).toLocaleString(),
    }
    try {
      for (const [language, threshold] of Object.entries(thresholds)) {
        await act(() => i18next.changeLanguage(language))
        expect(screen.getByText(/^Full input length/).textContent).toBe(
          `Full input length <= ${threshold}`
        )
      }
    } finally {
      await act(() => i18next.changeLanguage('en'))
    }
  })

  it.each([
    'tier("invalid", p * 1e309 + c * 8)',
    'tier("base", p * 2) * (header("speed") == "fast" ? 1e309 : 1)',
    'len <= 100 ? tier("token", p * 2) : tier("request", fixed(0.1))',
    'tier("base", p * 2 + c * 8) * image_count',
  ])(
    'keeps the source when it cannot be quoted per million tokens: %s',
    (source) => {
      expect(getSyncExpressionPricing(source, (key) => key)).toBeNull()
    }
  )

  it('edits an endpoint on a phone and keeps selected sources across a search', async () => {
    const media = window.matchMedia
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      ...media(query),
      matches: query === PHONE_LAYOUT_QUERY,
    }))
    const confirm = vi.fn()
    const channels = [
      {
        id: 3,
        name: 'NorthwindEnterpriseProvider',
        base_url: 'https://northwind.example/long-path',
        status: 1,
      },
      { id: 9, name: 'Other', base_url: 'https://other.example', status: 2 },
    ]
    const user = userEvent.setup()
    render(
      <ChannelSelectorDialog
        onOpenChange={vi.fn()}
        channels={channels}
        selectedChannelIds={[]}
        channelEndpoints={{}}
        onConfirm={confirm}
      />
    )
    const list = screen.getByRole('list', { name: 'Select price sources' })
    const source = within(list).getAllByRole('listitem')[0]
    await user.click(within(source).getByRole('combobox'))
    await user.click(await screen.findByRole('option', { name: 'custom' }))
    const input = within(source).getByRole('textbox', { name: 'Sync Endpoint' })
    await user.type(input, '/my/prices')
    expect(input).toHaveValue('/my/prices')
    expect(input).toHaveFocus()
    await user.click(within(source).getByRole('checkbox'))
    await user.type(
      screen.getByPlaceholderText('Search by name or URL'),
      'other'
    )
    await waitFor(() =>
      expect(within(list).queryByText(channels[0].name)).toBeNull()
    )
    await user.click(
      within(list).getByRole('checkbox', { name: 'Select Other' })
    )
    await user.click(screen.getByRole('button', { name: 'Confirm Selection' }))
    expect(confirm).toHaveBeenCalledWith([3, 9], { 3: '/my/prices' })
  })

  it('shows a mobile comparison list and preserves source-wide selection', async () => {
    const original = window.matchMedia
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      ...original(query),
      matches: query === PHONE_LAYOUT_QUERY,
    }))
    render(<TableFixture prices={prices} />)
    const user = userEvent.setup()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.getByText('m')).toBeVisible()
    await user.click(
      screen.getByRole('checkbox', { name: 'Select all prices from upstream' })
    )
    const source = screen.getByRole('checkbox', {
      name: 'Select price for m from upstream',
    })
    expect(source).toBeChecked()
    source.focus()
    await user.keyboard(' ')
    expect(source).not.toBeChecked()
    expect(source).toHaveFocus()
  })

  it('selects one complete source per model and keeps filtered-out selections', async () => {
    const candidates: PricingSyncModels = {
      ...prices,
      z: {
        current: priced('tier("base", p * 2)'),
        upstreams: { upstream: fixed(0) },
      },
    }
    candidates.m = {
      ...candidates.m,
      upstreams: {
        ...candidates.m.upstreams,
        alternative: { billing_mode: 'tiered_expr', billing_expr: expression },
      },
    }
    render(<TableFixture prices={candidates} />)
    const user = userEvent.setup()
    const first = screen.getByRole('checkbox', {
      name: 'Select price for m from upstream',
    })
    await user.click(first)
    await user.click(
      screen.getByRole('checkbox', {
        name: 'Select price for m from alternative',
      })
    )
    expect(first).not.toBeChecked()
    expect(
      screen.getByRole('checkbox', {
        name: 'Select price for m from alternative',
      })
    ).toBeChecked()
    await user.click(
      screen.getByRole('checkbox', { name: 'Select all prices from upstream' })
    )
    expect(first).toBeChecked()
    expect(
      screen.getByRole('checkbox', { name: 'Select price for z from upstream' })
    ).toBeChecked()
    await user.type(screen.getByRole('textbox', { name: 'Search models' }), 'm')
    await waitFor(() =>
      expect(
        screen.queryByRole('checkbox', {
          name: 'Select price for z from upstream',
        })
      ).not.toBeInTheDocument()
    )
    await user.click(
      screen.getByRole('checkbox', { name: 'Select all prices from upstream' })
    )
    await user.clear(screen.getByRole('textbox', { name: 'Search models' }))
    expect(
      await screen.findByRole('checkbox', {
        name: 'Select price for z from upstream',
      })
    ).toBeChecked()
    expect(
      screen.getByRole('checkbox', { name: 'Select price for m from upstream' })
    ).not.toBeChecked()
  })

  it('replaces only the selected model with the upstream expression', () => {
    const options = pricingOptions({
      BillingMode: '{"m":"tiered_expr","untouched":"tiered_expr"}',
      BillingExpr: JSON.stringify({
        m: 'tier("base", p * 1)',
        untouched: 'tier("base", p * 2)',
      }),
    })
    const applied = applyPriceSyncSelections(options, { m: priced(expression) })
    expect(pricingValuesByModel(applied).get('m')).toEqual({
      'billing_setting.billing_mode': 'tiered_expr',
      'billing_setting.billing_expr': expression,
    })
    expect(pricingValuesByModel(applied).get('untouched')).toEqual({
      'billing_setting.billing_mode': 'tiered_expr',
      'billing_setting.billing_expr': 'tier("base", p * 2)',
    })
  })

  it('previews the expression, rejects a stale save and reloads before applying', async () => {
    const currentPricing = {
      'billing_setting.billing_mode': 'tiered_expr',
      'billing_setting.billing_expr': 'tier("base", p * 1 + c * 2)',
    }
    let version = 'v1'
    const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/ratio_sync/channels') {
        return {
          data: {
            success: true,
            data: [
              {
                id: 7,
                name: 'Upstream',
                base_url: 'https://example.test',
                type: 1,
                status: 1,
              },
            ],
          },
        }
      }
      return {
        data: {
          success: true,
          data: {
            entries: [
              {
                model_name: 'm',
                version,
                configured: currentPricing,
                effective: currentPricing,
              },
            ],
            empty_version: 'empty',
            options: pricingOptions({
              BillingMode: '{"m":"tiered_expr","untouched":"tiered_expr"}',
              BillingExpr: JSON.stringify({
                m: 'tier("base", p * 1 + c * 2)',
                untouched: 'tier("base", p * 2)',
              }),
            }),
          },
        },
      }
    })
    const post = vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        success: true,
        data: {
          differences: {
            m: {
              billing_expr: {
                current: 'tier("base", p * 1 + c * 2)',
                upstreams: { 'Upstream(7)': expression },
                confidence: { 'Upstream(7)': true },
              },
            },
          },
          prices: {
            m: {
              current: priced('tier("base", p * 1 + c * 2)'),
              upstreams: {
                'Upstream(7)': {
                  billing_mode: 'tiered_expr',
                  billing_expr: expression,
                },
              },
            },
          },
          test_results: [{ name: 'Upstream(7)', status: 'success' }],
        },
      },
    })
    const patch = vi
      .spyOn(api, 'patch')
      .mockResolvedValueOnce({
        data: {
          success: false,
          message: 'Model pricing changed; reload before saving',
        },
      })
      .mockResolvedValue({ data: { success: true } })
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    const draftChange = vi.fn()
    render(
      <QueryClientProvider client={client}>
        <UpstreamRatioSync onDraftChange={draftChange} />
      </QueryClientProvider>
    )
    const user = userEvent.setup()
    await user.click(
      screen.getByRole('button', { name: 'Select price sources' })
    )
    await user.click(
      await screen.findByRole('checkbox', { name: 'Select Upstream' })
    )
    await user.click(screen.getByRole('button', { name: 'Confirm Selection' }))
    await user.click(
      await screen.findByRole('checkbox', {
        name: 'Select price for m from Upstream(7)',
      })
    )
    expect(screen.getByText('1 selected models')).toBeVisible()
    expect(draftChange).toHaveBeenLastCalledWith(true)
    await user.click(screen.getByRole('button', { name: 'Clear selection' }))
    expect(draftChange).toHaveBeenLastCalledWith(false)
    expect(screen.getByRole('button', { name: 'Apply Sync' })).toBeDisabled()
    await user.click(
      screen.getByRole('checkbox', {
        name: 'Select price for m from Upstream(7)',
      })
    )
    await user.click(screen.getByRole('button', { name: 'Apply Sync' }))
    const preview = screen.getByRole('alertdialog', {
      name: 'Preview price changes',
    })
    const [current, next] = within(preview).getAllByText(/Expression pricing/)
    expect(current).toHaveTextContent('Input: $1')
    expect(next).toHaveTextContent('Input: $2')
    expect(next).toHaveTextContent('Output: $8')
    expect(within(preview).queryByText(expression)).not.toBeInTheDocument()
    expect(patch).not.toHaveBeenCalled()
    await user.click(
      within(preview).getByRole('button', { name: 'Confirm Changes' })
    )
    expect(
      await screen.findByText('Model pricing changed; reload before saving')
    ).toBeVisible()
    expect(
      screen.getByRole('button', { name: 'Confirm Changes' })
    ).toBeDisabled()
    version = 'v2'
    await user.click(screen.getByRole('button', { name: 'Reload pricing' }))
    await user.click(screen.getByRole('button', { name: 'Confirm Selection' }))
    await user.click(
      await screen.findByRole('checkbox', {
        name: 'Select price for m from Upstream(7)',
      })
    )
    await user.click(screen.getByRole('button', { name: 'Apply Sync' }))
    await user.click(screen.getByRole('button', { name: 'Confirm Changes' }))
    await waitFor(() =>
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    )
    expect(
      await screen.findByText('No upstream price differences found')
    ).toBeVisible()
    expect(patch).toHaveBeenLastCalledWith('/api/option/model_pricing', {
      changes: [
        {
          model_name: 'm',
          expected_version: 'v2',
          pricing: {
            'billing_setting.billing_mode': 'tiered_expr',
            'billing_setting.billing_expr': expression,
          },
        },
      ],
    })
    expect(post).toHaveBeenCalledTimes(2)
    expect(
      get.mock.calls.filter(([url]) => url === '/api/option/model_pricing')
        .length
    ).toBeGreaterThanOrEqual(2)
  })
})

it('shows a source failure instead of a no-differences result and retries the selected source', async () => {
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/ratio_sync/channels') {
      return {
        data: {
          success: true,
          data: [
            {
              id: 7,
              name: 'Upstream',
              base_url: 'https://example.test',
              type: 1,
              status: 1,
            },
          ],
        },
      }
    }
    return {
      data: {
        success: true,
        data: {
          entries: [],
          empty_version: 'empty',
          options: pricingOptions({}),
        },
      },
    }
  })
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValueOnce({
      data: {
        success: true,
        data: {
          prices: {},
          differences: {},
          test_results: [
            {
              name: 'Upstream(7)',
              status: 'error',
              error: 'Source unavailable',
            },
          ],
        },
      },
    })
    .mockResolvedValue({
      data: {
        success: true,
        data: {
          prices: {},
          differences: {},
          test_results: [{ name: 'Upstream(7)', status: 'success' }],
        },
      },
    })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <UpstreamRatioSync />
    </QueryClientProvider>
  )
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'Select price sources' }))
  await user.click(
    await screen.findByRole('checkbox', { name: 'Select Upstream' })
  )
  await user.click(screen.getByRole('button', { name: 'Confirm Selection' }))
  expect(
    await screen.findByText('Upstream(7): Source unavailable')
  ).toBeVisible()
  expect(
    screen.queryByText('No upstream price differences found')
  ).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Apply Sync' })).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'Select price sources' }))
  expect(
    await screen.findByRole('checkbox', { name: 'Select Upstream' })
  ).toBeChecked()
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  await user.click(screen.getByRole('button', { name: 'Retry' }))
  expect(
    await screen.findByText('No upstream price differences found')
  ).toBeVisible()
  expect(post).toHaveBeenCalledTimes(2)
  expect(post.mock.calls[0]).toEqual(post.mock.calls[1])
})

it.each(['Cancel', 'Close', 'Escape'])(
  'discards unconfirmed sources and endpoints across pages on %s',
  async (dismiss) => {
    const channels = Array.from({ length: 11 }, (_, i) => ({
      id: i + 1,
      name: `Source ${i + 1}`,
      base_url: `https://source${i + 1}.example`,
      type: 1,
      status: 1,
    }))
    vi.spyOn(api, 'get').mockImplementation(async (url) => ({
      data: {
        success: true,
        data:
          url === '/api/ratio_sync/channels'
            ? channels
            : {
                entries: [],
                empty_version: 'empty',
                options: pricingOptions({}),
              },
      },
    }))
    const post = vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        success: true,
        data: { prices: {}, differences: {}, test_results: [] },
      },
    })
    render(
      <QueryClientProvider client={new QueryClient()}>
        <UpstreamRatioSync />
      </QueryClientProvider>
    )
    const user = userEvent.setup()
    const open = () =>
      user.click(screen.getByRole('button', { name: 'Select price sources' }))
    const confirm = () =>
      user.click(screen.getByRole('button', { name: 'Confirm Selection' }))
    const next = () =>
      user.click(
        within(screen.getByRole('dialog')).getByRole('button', {
          name: 'Go to next page',
        })
      )

    await open()
    await user.click(
      await screen.findByRole('checkbox', { name: 'Select Source 1' })
    )
    const first = within(
      screen.getByRole('row', { name: /Select Source 1 Source 1 / })
    )
    await user.click(first.getByRole('combobox'))
    await user.click(await screen.findByRole('option', { name: 'custom' }))
    await user.type(first.getByRole('textbox'), '/confirmed')
    await confirm()
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
    expect(post.mock.calls[0][1]).toMatchObject({
      upstreams: [{ id: 1, endpoint: '/confirmed' }],
    })

    await open()
    await user.clear(screen.getByRole('textbox', { name: 'Sync Endpoint' }))
    await user.type(
      screen.getByRole('textbox', { name: 'Sync Endpoint' }),
      '/draft'
    )
    await user.click(screen.getByRole('checkbox', { name: 'Select Source 1' }))
    await next()
    await user.click(screen.getByRole('checkbox', { name: 'Select Source 11' }))
    if (dismiss === 'Escape') await user.keyboard('{Escape}')
    else await user.click(screen.getByRole('button', { name: dismiss }))
    expect(post).toHaveBeenCalledTimes(1)
    await open()
    const prev = within(screen.getByRole('dialog')).getByRole('button', {
      name: 'Go to previous page',
    })
    if (!prev.hasAttribute('disabled')) await user.click(prev)
    expect(
      screen.getByRole('checkbox', { name: 'Select Source 1' })
    ).toBeChecked()
    expect(screen.getByRole('textbox', { name: 'Sync Endpoint' })).toHaveValue(
      '/confirmed'
    )
    await next()
    expect(
      screen.getByRole('checkbox', { name: 'Select Source 11' })
    ).not.toBeChecked()
    await confirm()
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2))
    expect(post.mock.calls[1]).toEqual(post.mock.calls[0])
  }
)

it('preserves upstream expression text so a repeated comparison remains unchanged', () => {
  const source =
    'tier("base", p * 2 + c * 8) * (header("service-tier") == "fast" ? 2 : 1)'
  const after = applyPriceSyncSelections(pricingOptions({}), {
    model: { billing_mode: 'tiered_expr', billing_expr: source },
  })
  expect(
    pricingValuesByModel(after).get('model')?.['billing_setting.billing_expr']
  ).toBe(source)
})

describe('sync price adjustments', () => {
  it('keeps source prices by default and leaves a free fixed price free', () => {
    const source = priced('tier("base", p * 7 + c * 28 + cr * 0)')
    expect(adjustSyncPrice(source, 'keep', null)).toEqual({ values: source })
    expect(adjustSyncPrice(source, 'divide', 7)).toEqual({
      values: priced('tier("base", p * 1 + c * 4 + cr * 0)'),
    })
    expect(adjustSyncPrice(fixed(0), 'divide', 7)).toEqual({
      values: fixed(0),
    })
  })

  it('preserves tier thresholds, explicit zero prices, version prefixes and request multipliers', () => {
    const source =
      'v1:(len <= 128000 ? tier("short", p * 7 + c * 21 + cr * 0) : tier("long", fixed(0.7))) * (header("speed") == "fast" ? 3 : 1)'
    expect(
      adjustSyncPrice(
        { billing_mode: 'tiered_expr', billing_expr: source },
        'divide',
        7
      )
    ).toEqual({
      values: {
        billing_mode: 'tiered_expr',
        billing_expr:
          'v1:(len <= 128000 ? tier("short", p * 1 + c * 3 + cr * 0) : tier("long", fixed(0.09999999999999999))) * (header("speed") == "fast" ? 3 : 1)',
      },
    })
  })

  it('rejects unsupported expressions, invalid rates and overflow without changing source prices', () => {
    for (const rate of [null, 0, -1, Number.NaN, Infinity]) {
      expect(adjustSyncPrice(fixed(1), 'divide', rate)).toHaveProperty('error')
    }
    for (const expr of [
      'max(p * 7, 10)',
      'tier("x", p * 7) + 5',
      'tier("x", p * 7) * max(1, param("factor"))',
    ]) {
      expect(
        adjustSyncPrice(
          { billing_mode: 'tiered_expr', billing_expr: expr },
          'divide',
          7
        )
      ).toHaveProperty('error')
    }
    expect(
      adjustSyncPrice(fixed(Number.MAX_VALUE), 'multiply', 7)
    ).toHaveProperty('error')
    expect(
      adjustSyncPrice(fixed(Number.MIN_VALUE), 'divide', 7)
    ).toHaveProperty('error')
  })
})

async function renderAdjustmentSync(
  candidates: PricingSyncModels = {
    a: {
      current: {},
      upstreams: {
        'Upstream(7)': fixed(7),
        alternative: fixed(14),
      },
    },
    b: {
      current: {},
      upstreams: {
        'Upstream(7)': priced('tier("base", p * 7 + c * 28 + cr * 0)'),
      },
    },
    c: { current: {}, upstreams: { 'Upstream(7)': fixed(21) } },
  }
) {
  useSystemConfigStore.getState().setConfig({
    currency: {
      ...DEFAULT_CURRENCY_CONFIG,
      quotaDisplayType: 'CUSTOM',
      customCurrencySymbol: '¥',
      customCurrencyExchangeRate: 7,
    },
  })
  vi.spyOn(api, 'get').mockImplementation(async (url) => ({
    data: {
      success: true,
      data:
        url === '/api/ratio_sync/channels'
          ? [
              {
                id: 7,
                name: 'Upstream',
                base_url: 'https://example.test',
                type: 1,
                status: 1,
              },
            ]
          : {
              entries: [],
              empty_version: 'empty',
              options: pricingOptions({}),
            },
    },
  }))
  vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: {
        prices: candidates,
        differences: {},
        test_results: [{ name: 'Upstream(7)', status: 'success' }],
      },
    },
  })
  const patch = vi
    .spyOn(api, 'patch')
    .mockResolvedValue({ data: { success: true } })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <UpstreamRatioSync />
    </QueryClientProvider>
  )
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'Select price sources' }))
  await user.click(
    await screen.findByRole('checkbox', { name: 'Select Upstream' })
  )
  await user.click(screen.getByRole('button', { name: 'Confirm Selection' }))
  await waitFor(() =>
    expect(
      screen.queryByText('Fetching upstream prices...')
    ).not.toBeInTheDocument()
  )
  return { user, patch }
}

it('applies bulk changes only to existing selections, allows row overrides and saves the frozen preview', async () => {
  const { user, patch } = await renderAdjustmentSync()
  await user.click(
    await screen.findByRole('checkbox', {
      name: 'Select price for a from Upstream(7)',
    })
  )
  await user.click(
    screen.getByRole('checkbox', {
      name: 'Select price for b from Upstream(7)',
    })
  )
  expect(
    screen.getByRole('button', {
      name: 'Price adjustment for a from Upstream(7)',
    })
  ).toHaveAttribute('title', 'Keep source price')
  await user.click(
    screen.getByRole('combobox', { name: 'Set selected prices' })
  )
  await user.click(
    screen.getByRole('option', { name: 'Divide by exchange rate (÷ 7)' })
  )
  await user.click(
    screen.getByRole('checkbox', {
      name: 'Select price for c from Upstream(7)',
    })
  )
  expect(
    screen.getByRole('button', {
      name: 'Price adjustment for c from Upstream(7)',
    })
  ).toHaveAttribute('title', 'Keep source price')
  await user.click(
    screen.getByRole('button', {
      name: 'Price adjustment for b from Upstream(7)',
    })
  )
  await user.click(
    screen.getByRole('menuitemradio', {
      name: 'Multiply by exchange rate (× 7)',
    })
  )
  await user.type(screen.getByRole('textbox', { name: 'Search models' }), 'a')
  await waitFor(() =>
    expect(
      screen.queryByRole('button', {
        name: 'Price adjustment for b from Upstream(7)',
      })
    ).not.toBeInTheDocument()
  )
  await user.clear(screen.getByRole('textbox', { name: 'Search models' }))
  expect(
    await screen.findByRole('button', {
      name: 'Price adjustment for b from Upstream(7)',
    })
  ).toHaveAttribute('title', 'Multiply by exchange rate (× 7)')
  await user.click(screen.getByRole('button', { name: 'Apply Sync' }))
  const dialog = screen.getByRole('alertdialog', {
    name: 'Preview price changes',
  })
  expect(within(dialog).getByText('a').closest('tr')).toHaveTextContent(
    'fixed(1)'
  )
  const rowB = within(dialog).getByText('b').closest('tr')
  expect(rowB).toHaveTextContent('Input: $49')
  expect(rowB).toHaveTextContent('Input: ¥343')
  expect(within(dialog).getByText('c').closest('tr')).toHaveTextContent(
    'fixed(21)'
  )
  await act(async () =>
    useSystemConfigStore.getState().setConfig({
      currency: {
        ...DEFAULT_CURRENCY_CONFIG,
        quotaDisplayType: 'CUSTOM',
        customCurrencySymbol: '¥',
        customCurrencyExchangeRate: 8,
      },
    })
  )
  expect(
    within(dialog).getByText('Current exchange rate: 1 USD = 7 ¥')
  ).toBeVisible()
  await user.click(
    within(dialog).getByRole('button', { name: 'Confirm Changes' })
  )
  await waitFor(() =>
    expect(patch).toHaveBeenCalledWith('/api/option/model_pricing', {
      changes: expect.arrayContaining([
        {
          model_name: 'a',
          expected_version: 'empty',
          pricing: {
            'billing_setting.billing_mode': 'tiered_expr',
            'billing_setting.billing_expr': 'tier("request", fixed(1))',
          },
        },
        {
          model_name: 'b',
          expected_version: 'empty',
          pricing: {
            'billing_setting.billing_mode': 'tiered_expr',
            'billing_setting.billing_expr':
              'tier("base", p * 49 + c * 196 + cr * 0)',
          },
        },
        {
          model_name: 'c',
          expected_version: 'empty',
          pricing: {
            'billing_setting.billing_mode': 'tiered_expr',
            'billing_setting.billing_expr': 'tier("request", fixed(21))',
          },
        },
      ]),
    })
  )
  expect(patch.mock.calls[0][1]).toHaveProperty('changes.length', 3)
})

it('does not compound repeated bulk conversion and resets adjustments when switching sources or clearing selection', async () => {
  const { user } = await renderAdjustmentSync()
  await user.click(
    await screen.findByRole('checkbox', {
      name: 'Select price for a from Upstream(7)',
    })
  )
  for (let i = 0; i < 2; i++) {
    await user.click(
      screen.getByRole('combobox', { name: 'Set selected prices' })
    )
    await user.click(
      screen.getByRole('option', { name: 'Divide by exchange rate (÷ 7)' })
    )
  }
  await user.click(screen.getByRole('button', { name: 'Apply Sync' }))
  expect(
    within(screen.getByRole('alertdialog')).getByText(/fixed\(1\)/)
  ).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  await user.click(
    screen.getByRole('checkbox', {
      name: 'Select price for a from alternative',
    })
  )
  expect(
    screen.getByRole('button', {
      name: 'Price adjustment for a from alternative',
    })
  ).toHaveAttribute('title', 'Keep source price')
  await user.click(
    screen.getByRole('button', {
      name: 'Price adjustment for a from alternative',
    })
  )
  await user.click(
    screen.getByRole('menuitemradio', {
      name: 'Multiply by exchange rate (× 7)',
    })
  )
  await user.click(screen.getByRole('button', { name: 'Clear selection' }))
  expect(
    screen.getByRole('combobox', { name: 'Set selected prices' })
  ).toBeDisabled()
  await user.click(
    screen.getByRole('checkbox', {
      name: 'Select price for a from alternative',
    })
  )
  expect(
    screen.getByRole('button', {
      name: 'Price adjustment for a from alternative',
    })
  ).toHaveAttribute('title', 'Keep source price')
})

it('allows matching prices to be selected and adjusted in the mobile list', async () => {
  const original = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...original(query),
    matches: query === PHONE_LAYOUT_QUERY,
  }))
  const { user, patch } = await renderAdjustmentSync({
    same: {
      current: fixed(7),
      upstreams: { 'Upstream(7)': fixed(7) },
    },
  })
  expect(
    screen.queryByRole('checkbox', {
      name: 'Select price for same from Upstream(7)',
    })
  ).not.toBeInTheDocument()
  await user.click(
    screen.getByRole('checkbox', { name: 'Show models with matching prices' })
  )
  await user.click(
    screen.getByRole('checkbox', {
      name: 'Select price for same from Upstream(7)',
    })
  )
  const selector = screen.getByRole('button', {
    name: 'Price adjustment for same from Upstream(7)',
  })
  selector.focus()
  await user.keyboard('{Enter}')
  await user.click(
    screen.getByRole('menuitemradio', { name: 'Divide by exchange rate (÷ 7)' })
  )
  await user.click(screen.getByRole('button', { name: 'Apply Sync' }))
  expect(screen.getByRole('alertdialog')).toHaveTextContent('fixed(1)')
  await user.click(screen.getByRole('button', { name: 'Confirm Changes' }))
  await waitFor(() => expect(patch).toHaveBeenCalled())
})

it('blocks unsupported expressions until restored and disables conversion for invalid site rates', async () => {
  const { user } = await renderAdjustmentSync({
    custom: {
      current: {},
      upstreams: {
        'Upstream(7)': {
          billing_mode: 'tiered_expr',
          billing_expr: 'max(p * 7, 10)',
        },
      },
    },
  })
  await user.click(
    await screen.findByRole('checkbox', {
      name: 'Select price for custom from Upstream(7)',
    })
  )
  await user.click(
    screen.getByRole('button', {
      name: 'Price adjustment for custom from Upstream(7)',
    })
  )
  await user.click(
    screen.getByRole('menuitemradio', { name: 'Divide by exchange rate (÷ 7)' })
  )
  expect(screen.getByRole('alert')).toHaveTextContent(
    'This expression cannot be adjusted automatically.'
  )
  expect(screen.getByRole('button', { name: 'Apply Sync' })).toBeDisabled()
  await user.click(
    screen.getByRole('button', {
      name: 'Price adjustment for custom from Upstream(7)',
    })
  )
  await user.click(
    screen.getByRole('menuitemradio', { name: 'Keep source price' })
  )
  expect(screen.getByRole('button', { name: 'Apply Sync' })).toBeEnabled()
  await act(async () =>
    useSystemConfigStore.getState().setConfig({
      currency: {
        ...DEFAULT_CURRENCY_CONFIG,
        quotaDisplayType: 'CUSTOM',
        customCurrencyExchangeRate: 0,
      },
    })
  )
  await user.click(
    screen.getByRole('combobox', { name: 'Set selected prices' })
  )
  expect(
    screen.getByRole('option', { name: /Divide by exchange rate/ })
  ).toHaveAttribute('aria-disabled', 'true')
  expect(
    screen.getByRole('option', { name: 'Keep source price' })
  ).not.toHaveAttribute('aria-disabled', 'true')
})

it('uses the custom currency rate and blocks an invalid rate after a conversion is selected', async () => {
  const { user } = await renderAdjustmentSync()
  await act(async () =>
    useSystemConfigStore.getState().setConfig({
      currency: {
        ...DEFAULT_CURRENCY_CONFIG,
        quotaDisplayType: 'CUSTOM',
        customCurrencySymbol: '€',
        customCurrencyExchangeRate: 2,
        usdExchangeRate: 7,
      },
    })
  )
  await user.click(
    await screen.findByRole('checkbox', {
      name: 'Select price for a from Upstream(7)',
    })
  )
  await user.click(
    screen.getByRole('button', {
      name: 'Price adjustment for a from Upstream(7)',
    })
  )
  await user.click(
    screen.getByRole('menuitemradio', { name: 'Divide by exchange rate (÷ 2)' })
  )
  await user.click(screen.getByRole('button', { name: 'Apply Sync' }))
  const dialog = screen.getByRole('alertdialog')
  expect(dialog).toHaveTextContent('fixed(3.5)')
  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  await act(async () =>
    useSystemConfigStore.getState().setConfig({
      currency: {
        ...DEFAULT_CURRENCY_CONFIG,
        quotaDisplayType: 'CUSTOM',
        customCurrencySymbol: '€',
        customCurrencyExchangeRate: 0,
      },
    })
  )
  expect(screen.getByRole('alert')).toHaveTextContent(
    'A valid site exchange rate is required.'
  )
  expect(screen.getByRole('button', { name: 'Apply Sync' })).toBeDisabled()
  await user.click(
    screen.getByRole('button', {
      name: 'Price adjustment for a from Upstream(7)',
    })
  )
  await user.click(
    screen.getByRole('menuitemradio', { name: 'Keep source price' })
  )
  expect(screen.getByRole('button', { name: 'Apply Sync' })).toBeEnabled()
})

it('keeps a positive converted price below display precision instead of rounding it to free', () => {
  const adjusted = adjustSyncPrice(
    priced('tier("base", p * 0.0001)'),
    'divide',
    1e7
  )
  const lines = getSyncExpressionPricing(
    adjusted.values?.billing_expr ?? '',
    (key) => key
  )?.tiers[0].lines
  expect(lines).toHaveLength(1)
  expect(lines?.[0].label).toBe('Input')
  expect(Number(lines?.[0].value.slice(1))).toBeCloseTo(1e-11, 20)
  expect(lines?.[0].value).not.toBe('$0')
})

it('adjusts a price from its source cell without expanding the model column or requiring prior selection', async () => {
  const { user } = await renderAdjustmentSync()
  const button = await screen.findByRole('button', {
    name: 'Price adjustment for a from Upstream(7)',
  })
  const row = button.closest('tr')
  expect(row).not.toBeNull()
  expect(button.closest('td')).toHaveTextContent('fixed(7)')
  expect(
    screen.queryByRole('combobox', { name: /Price adjustment for/ })
  ).not.toBeInTheDocument()
  expect(screen.queryByText('Final saved price')).not.toBeInTheDocument()
  await user.click(button)
  expect(
    screen.getByRole('menuitemradio', { name: 'Keep source price' })
  ).toHaveAttribute('aria-checked', 'true')
  await user.keyboard('{Escape}')
  expect(
    screen.getByRole('checkbox', {
      name: 'Select price for a from Upstream(7)',
    })
  ).not.toBeChecked()
  expect(button).toHaveFocus()
  await user.click(button)
  await user.click(
    screen.getByRole('menuitemradio', { name: 'Divide by exchange rate (÷ 7)' })
  )
  expect(
    screen.getByRole('checkbox', {
      name: 'Select price for a from Upstream(7)',
    })
  ).toBeChecked()
  expect(button).toHaveTextContent('÷ 7')
  expect(button.closest('td')).toHaveTextContent('fixed(1)')
  expect(button.closest('td')).not.toHaveTextContent('fixed(7)')
  expect(screen.getByText('a').closest('td')).not.toHaveTextContent('÷ 7')
  expect(screen.queryByText('Final saved price')).not.toBeInTheDocument()
  await user.click(button)
  expect(
    screen.getByRole('menuitemradio', { name: 'Divide by exchange rate (÷ 7)' })
  ).toHaveAttribute('aria-checked', 'true')
  await user.click(
    screen.getByRole('menuitemradio', { name: 'Keep source price' })
  )
  expect(button.closest('td')).toHaveTextContent('fixed(7)')
  expect(button).toHaveAttribute('title', 'Keep source price')
})

it('applies multiply and divide shortcuts to selected models across filters without affecting later selections', async () => {
  const { user } = await renderAdjustmentSync()
  const multiply = screen.getByRole('button', {
    name: 'Multiply by exchange rate (× 7)',
  })
  const divide = screen.getByRole('button', {
    name: 'Divide by exchange rate (÷ 7)',
  })
  expect(multiply).toBeDisabled()
  expect(divide).toBeDisabled()
  await user.click(
    await screen.findByRole('checkbox', {
      name: 'Select price for a from Upstream(7)',
    })
  )
  await user.click(
    screen.getByRole('checkbox', {
      name: 'Select price for b from Upstream(7)',
    })
  )
  await user.type(screen.getByRole('textbox', { name: 'Search models' }), 'a')
  await waitFor(() =>
    expect(
      screen.queryByRole('checkbox', {
        name: 'Select price for b from Upstream(7)',
      })
    ).not.toBeInTheDocument()
  )
  await user.click(multiply)
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  expect(
    screen.getByRole('button', {
      name: 'Price adjustment for a from Upstream(7)',
    })
  ).toHaveAttribute('title', 'Multiply by exchange rate (× 7)')
  await user.click(divide)
  await user.click(divide)
  await user.clear(screen.getByRole('textbox', { name: 'Search models' }))
  expect(
    await screen.findByRole('button', {
      name: 'Price adjustment for b from Upstream(7)',
    })
  ).toHaveAttribute('title', 'Divide by exchange rate (÷ 7)')
  await user.click(
    screen.getByRole('checkbox', {
      name: 'Select price for c from Upstream(7)',
    })
  )
  expect(
    screen.getByRole('button', {
      name: 'Price adjustment for c from Upstream(7)',
    })
  ).toHaveAttribute('title', 'Keep source price')
  await user.click(screen.getByRole('button', { name: 'Apply Sync' }))
  const dialog = screen.getByRole('alertdialog')
  expect(within(dialog).getByText('a').closest('tr')).toHaveTextContent(
    'fixed(1)'
  )
  expect(within(dialog).getByText('b').closest('tr')).toHaveTextContent(
    'Input: $1'
  )
  expect(within(dialog).getByText('c').closest('tr')).toHaveTextContent(
    'fixed(21)'
  )
})

it('disables both batch shortcuts when the configured exchange rate becomes invalid', async () => {
  const { user } = await renderAdjustmentSync()
  await user.click(
    await screen.findByRole('checkbox', {
      name: 'Select price for a from Upstream(7)',
    })
  )
  await act(async () =>
    useSystemConfigStore.getState().setConfig({
      currency: {
        ...DEFAULT_CURRENCY_CONFIG,
        quotaDisplayType: 'CUSTOM',
        customCurrencyExchangeRate: 0,
      },
    })
  )
  expect(
    screen.getByRole('button', { name: /Multiply by exchange rate/ })
  ).toBeDisabled()
  expect(
    screen.getByRole('button', { name: /Divide by exchange rate/ })
  ).toBeDisabled()
})
