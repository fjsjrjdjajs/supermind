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
import { createInstance } from 'i18next'
import { I18nextProvider, initReactI18next } from 'react-i18next'
import { describe, expect, it, vi } from 'vitest'

import { PHONE_LAYOUT_QUERY } from '@/hooks/use-mobile'
import en from '@/i18n/locales/en.json'
import ru from '@/i18n/locales/ru.json'

import { PricingSidebar } from '../components/pricing-sidebar'
import {
  PricingToolbar,
  type PricingToolbarProps,
} from '../components/pricing-toolbar'
import { SearchBar } from '../components/search-bar'
import { filterPricingCatalog, indexPricingModels } from '../lib/filters'
import type { PricingModel } from '../types'

async function openFilter(name: string) {
  const trigger = screen.getByRole('button', { name, expanded: false })
  await userEvent.click(trigger)
  expect(trigger).toHaveAttribute('aria-expanded', 'true')
  return within(screen.getByRole('dialog', { name }))
}

function toolbarProps(): PricingToolbarProps {
  return {
    filtersInSheet: true,
    filteredCount: 2,
    totalCount: 2,
    sortBy: 'name',
    tokenUnit: 'M',
    showRechargePrice: false,
    viewMode: 'card',
    quotaTypeFilter: 'all',
    endpointTypeFilter: 'all',
    vendorFilter: undefined,
    groupFilter: 'all',
    tagFilter: '',
    onSortChange: vi.fn(),
    onTokenUnitChange: vi.fn(),
    onRechargePriceChange: vi.fn(),
    onViewModeChange: vi.fn(),
    onQuotaTypeChange: vi.fn(),
    onEndpointTypeChange: vi.fn(),
    onVendorChange: vi.fn(),
    onGroupChange: vi.fn(),
    onTagChange: vi.fn(),
    vendors: [],
    groups: ['default', 'premium'],
    groupRatios: { default: 1, premium: 3 },
    filterCounts: filterPricingCatalog([]).counts,
    hasActiveFilters: false,
    activeFilterCount: 0,
    onClearFilters: vi.fn(),
  }
}

describe('pricing controls', () => {
  it('keeps the full search criteria accessible when the phone hint is shortened', () => {
    const media = window.matchMedia
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      ...media(query),
      matches: query === PHONE_LAYOUT_QUERY,
    }))
    const hint = 'Search by model name, provider, API format, or tag'
    render(
      <SearchBar
        value=''
        onChange={vi.fn()}
        onClear={vi.fn()}
        placeholder={hint}
      />
    )
    const field = screen.getByRole('textbox', { name: 'Search models' })
    expect(field).toHaveAttribute('placeholder', 'Search models')
    expect(field).toHaveAccessibleDescription(hint)
  })

  it('uses the shared field for model search and a plain rail for filters', () => {
    render(
      <>
        <SearchBar value='' onChange={vi.fn()} onClear={vi.fn()} />
        <PricingSidebar {...toolbarProps()} />
      </>
    )
    expect(
      screen.getByRole('textbox', { name: 'Search models' })
    ).toHaveAttribute('data-slot', 'input')
    const rail = screen.getByRole('complementary')
    expect(rail).not.toHaveClass('bg-card')
    expect(rail).not.toHaveClass('rounded-xl')
  })

  it('leaves browser shortcuts alone and releases model-search focus on Escape', async () => {
    render(<SearchBar value='' onChange={vi.fn()} onClear={vi.fn()} />)
    const field = screen.getByRole('textbox', { name: 'Search models' })
    await userEvent.keyboard('{Control>}k{/Control}{Meta>}k{/Meta}')
    expect(field).not.toHaveFocus()
    await userEvent.click(field)
    expect(field).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    expect(field).not.toHaveFocus()
  })

  it.each<{
    name: string
    pricing: Partial<PricingModel>
    matches: string[]
  }>([
    {
      name: 'a future billing mode',
      pricing: { billing_mode: 'new-mode' },
      matches: ['unknown'],
    },
    {
      name: 'image-count pricing',
      pricing: {
        billing_mode: 'tiered_expr',
        billing_expr: 'tier("image", fixed(0.01)) * image_count',
      },
      matches: ['image'],
    },
    {
      name: 'per-image pricing with a request multiplier',
      pricing: {
        billing_mode: 'tiered_expr',
        billing_expr:
          'tier("image", fixed(0.04)) * image_count * (header("x-fast") == "yes" ? 2 : 1)',
      },
      matches: ['image'],
    },
    {
      name: 'time-based per-image pricing',
      pricing: {
        billing_mode: 'tiered_expr',
        billing_expr:
          'hour("UTC") < 12 ? tier("day", fixed(0.01)) * image_count : tier("night", fixed(0.02)) * image_count',
      },
      matches: ['image'],
    },
    {
      name: 'multiple time-based zero prices',
      pricing: {
        billing_mode: 'tiered_expr',
        billing_expr:
          'hour("UTC") < 12 ? tier("day", fixed(0)) : tier("night", p * 0)',
      },
      matches: ['free'],
    },
    {
      name: 'explicitly zero token rates',
      pricing: {
        billing_mode: 'tiered_expr',
        billing_expr: 'tier("base", p * 0 + c * 0)',
      },
      matches: ['free'],
    },
    {
      name: 'free input and paid output',
      pricing: {
        billing_mode: 'tiered_expr',
        billing_expr: 'tier("base", p * 0 + c * 2)',
      },
      matches: ['token'],
    },
    {
      name: 'different token prices at different context lengths',
      pricing: {
        billing_mode: 'tiered_expr',
        billing_expr: 'len < 1000 ? tier("short", p * 1) : tier("long", p * 2)',
      },
      matches: ['token'],
    },
    {
      name: 'a paid request price discounted to zero for some requests',
      pricing: {
        billing_mode: 'tiered_expr',
        billing_expr:
          'tier("base", fixed(0.1)) * (header("x-promo") == "yes" ? 0 : 1)',
      },
      matches: ['request'],
    },
    { name: 'a model without an expression', pricing: {}, matches: ['unset'] },
    {
      name: 'dynamic fixed pricing',
      pricing: {
        billing_mode: 'tiered_expr',
        billing_expr: 'tier("request", fixed(0.01))',
      },
      matches: ['request'],
    },
    {
      name: 'free dynamic per-request pricing',
      pricing: {
        billing_mode: 'tiered_expr',
        billing_expr: 'v1:tier("free", fixed(0))',
      },
      matches: ['free'],
    },
    {
      name: 'request-dependent fixed tiers with an extra multiplier',
      pricing: {
        billing_mode: 'tiered_expr',
        billing_expr:
          '(param("quality") == "hd" ? tier("hd", fixed(0.02)) : tier("base", fixed(0.01))) * (header("x-fast") == "true" ? 2 : 1)',
      },
      matches: ['request'],
    },
    {
      name: 'mixed pricing across nested time tiers classified as mixed',
      pricing: {
        billing_mode: 'tiered_expr',
        billing_expr:
          'hour("UTC") < 12 ? (len < 1000 ? tier("short", fixed(0.01)) : tier("long", p * 2 + c * 8)) : tier("night", fixed(0.02))',
      },
      matches: ['mixed'],
    },
    {
      name: 'token pricing with fixed syntax only in its tier label',
      pricing: {
        billing_mode: 'tiered_expr',
        billing_expr: 'tier("fixed(0.01)", p * 2)',
      },
      matches: ['token'],
    },
    {
      name: 'task usage retaining its separate category',
      pricing: {
        billing_mode: 'tiered_expr',
        billing_expr: 'tier("base", u("seconds") * 0.4)',
        billing_usage_schema: { seconds: { type: 'number', unit: 'second' } },
      },
      matches: ['task'],
    },
    {
      name: 'a plugin model whose ordinary requests pay a token expression',
      pricing: {
        billing_mode: 'tiered_expr',
        billing_expr: 'tier("base", p * 2 + c * 8)',
        billing_usage_schema: { seconds: { type: 'number', unit: 'second' } },
        ordinary_pricing: true,
        billing_plugin_variants: [
          {
            plugin_key: 'alpha',
            plugin_name: 'Alpha',
            billing_expr: '',
            billing_usage_schema: {
              seconds: { type: 'number', unit: 'second' },
            },
          },
        ],
      },
      matches: ['token'],
    },
    {
      name: 'a plugin model without ordinary requests with missing plugin prices',
      pricing: {
        billing_usage_schema: { seconds: { type: 'number', unit: 'second' } },
        billing_plugin_variants: [
          {
            plugin_key: 'alpha',
            plugin_name: 'Alpha',
            billing_expr: '',
            billing_usage_schema: {
              seconds: { type: 'number', unit: 'second' },
            },
          },
        ],
      },
      matches: ['task'],
    },
    {
      name: 'ordinary requests with a zero base price and a paid task variant',
      pricing: {
        ordinary_pricing: true,
        billing_mode: 'tiered_expr',
        billing_expr: 'tier("free", fixed(0))',
        billing_plugin_variants: [
          {
            plugin_key: 'paid',
            plugin_name: 'Paid',
            billing_expr: 'u("seconds") * 0.2',
            billing_usage_schema: {
              seconds: { type: 'number', unit: 'second' },
            },
          },
        ],
      },
      matches: ['request'],
    },
    {
      name: 'unparseable dynamic pricing',
      pricing: {
        billing_mode: 'tiered_expr',
        billing_expr: 'tier("request", fixed(',
      },
      matches: ['unknown'],
    },
  ])(
    'keeps filter results and sidebar counts consistent for $name',
    async ({ pricing, matches }) => {
      const model: PricingModel = {
        id: 1,
        model_name: 'pricing-model',
        enable_groups: ['default'],
        ...pricing,
      }
      const catalog = indexPricingModels([model])
      render(
        <PricingSidebar
          {...toolbarProps()}
          filterCounts={filterPricingCatalog(catalog).counts}
        />
      )

      if (matches.length > 0) await openFilter('Pricing Type')
      for (const [quotaType, label] of [
        ['token', 'Token-based'],
        ['request', 'Per Request'],
        ['task', 'Task billing'],
        ['unset', 'Unset price'],
        ['unknown', 'Unknown pricing'],
        ['free', 'Free of charge'],
        ['image', 'Per image'],
        ['mixed', 'Token or per-call pricing'],
      ]) {
        const included = matches.includes(quotaType)
        expect(filterPricingCatalog(catalog, { quotaType }).matches).toEqual(
          included ? [model] : []
        )
        // A type no model has is not offered at all.
        const chip = screen.queryByRole('button', {
          name: new RegExp(`^${label}\\s*\\d+$`),
        })
        if (included) {
          expect(chip).toHaveAccessibleName(new RegExp(`^${label}\\s*1$`))
        } else {
          expect(chip).toBeNull()
        }
      }
      expect(
        filterPricingCatalog(catalog, { quotaType: 'all' }).matches
      ).toEqual([model])
      // With no type to pick, the section would offer "All Models" alone.
      const all = screen.queryByRole('button', { name: /^All Models\s*1$/ })
      if (matches.length > 0) {
        expect(all).toBeVisible()
      } else {
        expect(all).toBeNull()
        expect(
          screen.queryByRole('button', { name: 'Pricing Type' })
        ).toBeNull()
      }
    }
  )

  it('counts each model once per filter and updates counts when the catalog changes', async () => {
    const props = toolbarProps()
    const base: PricingModel = {
      id: 1,
      model_name: 'text-model',
      vendor_id: 1,
      vendor_name: 'Vendor A',
      billing_mode: 'tiered_expr',
      billing_expr: 'tier("base", p * 1 + c * 1)',
      enable_groups: ['default'],
      tags: 'Chat,chat',
      supported_endpoint_types: ['openai', 'openai', 'custom-api', 'anthropic'],
    }
    const models: PricingModel[] = [
      base,
      {
        ...base,
        id: 2,
        model_name: 'image-model',
        billing_expr: 'tier("request", fixed(0.04))',
        tags: 'chat,Image',
        supported_endpoint_types: ['image-generation'],
      },
      {
        ...base,
        id: 3,
        model_name: 'task-model',
        vendor_id: 2,
        vendor_name: 'Vendor B',
        tags: 'Video',
        supported_endpoint_types: ['openai-video'],
        billing_usage_schema: { seconds: { type: 'number', unit: 'second' } },
      },
    ]
    const sidebarProps = {
      ...props,
      vendors: [
        { id: 1, name: 'Vendor A' },
        { id: 2, name: 'Vendor B' },
      ],
    }
    const { rerender } = render(
      <PricingSidebar
        {...sidebarProps}
        filterCounts={filterPricingCatalog(indexPricingModels(models)).counts}
      />
    )

    const formats = await openFilter('API formats')
    for (const name of [
      /^custom-api\s*1$/,
      /^Anthropic Messages\s*1$/,
      /^OpenAI Chat Completions\s*1$/,
    ]) {
      expect(formats.getByRole('button', { name })).toBeVisible()
    }
    await userEvent.keyboard('{Escape}')
    // The trigger names the category. Its summary shows the selection and count.
    expect(
      screen.getByRole('button', { name: 'Model vendors' })
    ).toHaveTextContent(/All Vendors\s*3/)
    expect(screen.queryByRole('button', { name: 'All Vendors' })).toBeNull()
    const vendors = await openFilter('Model vendors')
    for (const name of [
      /^All Vendors\s*3$/,
      /^Vendor A\s*2$/,
      /^Vendor B\s*1$/,
    ]) {
      expect(vendors.getByRole('button', { name })).toBeVisible()
    }
    await userEvent.keyboard('{Escape}')
    const tags = await openFilter('Model Tags')
    expect(tags.getByRole('button', { name: /^chat\s*2$/i })).toBeVisible()
    await userEvent.keyboard('{Escape}')
    const types = await openFilter('Pricing Type')
    for (const name of [
      /^Token-based\s*1$/,
      /^Per Request\s*1$/,
      /^Task billing\s*1$/,
    ]) {
      expect(types.getByRole('button', { name })).toBeVisible()
    }
    await userEvent.keyboard('{Escape}')

    rerender(
      <PricingSidebar
        {...sidebarProps}
        filterCounts={
          filterPricingCatalog(indexPricingModels([models[1]])).counts
        }
      />
    )
    const updatedVendors = await openFilter('Model vendors')
    expect(
      updatedVendors.getByRole('button', { name: /^All Vendors\s*1$/ })
    ).toBeVisible()
    expect(
      updatedVendors.getByRole('button', { name: /^Vendor A\s*1$/ })
    ).toBeVisible()
    expect(
      updatedVendors.queryByRole('button', { name: /^Vendor B/ })
    ).toBeNull()
    await userEvent.keyboard('{Escape}')
    // The tag "chat" still has the image model; the Chat endpoint has none.
    const updatedTags = await openFilter('Model Tags')
    expect(
      updatedTags.getByRole('button', { name: /^chat\s*1$/i })
    ).toBeVisible()
    expect(
      updatedTags.queryByRole('button', { name: /^chat\s*0$/i })
    ).toBeNull()
    await userEvent.keyboard('{Escape}')
    const updatedFormats = await openFilter('API formats')
    expect(
      updatedFormats.queryByRole('button', { name: /^OpenAI Chat Completions/ })
    ).toBeNull()
    await userEvent.keyboard('{Escape}')
    const updatedTypes = await openFilter('Pricing Type')
    expect(
      updatedTypes.getByRole('button', { name: /^Per Request\s*1$/ })
    ).toBeVisible()
    expect(
      updatedTypes.queryByRole('button', { name: /^Token-based/ })
    ).toBeNull()
    expect(
      updatedTypes.queryByRole('button', { name: /^Task billing/ })
    ).toBeNull()
  })

  it('offers only the filter options some model has and drops a section left with "All" alone', async () => {
    const model: PricingModel = {
      id: 1,
      model_name: 'chat-model',
      billing_mode: 'tiered_expr',
      billing_expr: 'tier("base", p * 1 + c * 1)',
      enable_groups: ['default'],
      supported_endpoint_types: ['openai'],
    }
    render(
      <PricingSidebar
        {...toolbarProps()}
        groups={['default', 'premium']}
        filterCounts={filterPricingCatalog(indexPricingModels([model])).counts}
      />
    )

    const endpointSection = await openFilter('API formats')
    expect(
      endpointSection.getByText(
        'A model can accept requests in several API formats.'
      )
    ).toBeVisible()
    expect(
      endpointSection
        .getAllByRole('button')
        .filter((button) => button.hasAttribute('aria-pressed'))
        .map((button) => button.textContent)
    ).toEqual(['All formats1', 'OpenAI Chat Completions1'])
    await userEvent.keyboard('{Escape}')
    await openFilter('Groups')
    expect(
      screen.getByRole('button', { name: /^Main group\s*x1$/ })
    ).toBeVisible()
    // No model is enabled in the premium group.
    expect(screen.queryByRole('button', { name: /^premium/ })).toBeNull()
    await userEvent.keyboard('{Escape}')
    // No vendor and no tag: those sections would offer "All" alone.
    expect(screen.queryByRole('button', { name: 'Model vendors' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Model Tags' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Pricing Type' })).toBeVisible()
  })

  it('disables unavailable groups while keeping their price ratios and alternative providers visible', async () => {
    const models = indexPricingModels([
      {
        id: 1,
        model_name: 'a',
        vendor_id: 1,
        enable_groups: ['default', 'default'],
      },
      { id: 2, model_name: 'b', vendor_id: 2, enable_groups: ['premium'] },
    ])
    const filters = filterPricingCatalog(models, { vendor: [1] })
    expect(filters.matches.map((model) => model.model_name)).toEqual(['a'])
    expect(filters.counts.groups.get('default')).toBe(1)
    render(
      <PricingSidebar
        {...toolbarProps()}
        filterCounts={filters.counts}
        vendorFilter={[1]}
        vendors={[
          { id: 1, name: 'DeepSeek' },
          { id: 2, name: 'OpenAI' },
        ]}
      />
    )
    await openFilter('Groups')
    expect(
      screen.getByRole('button', { name: /^premium\s*x3$/ })
    ).toBeDisabled()
    expect(
      screen.getByRole('button', { name: /^Main group\s*x1$/ })
    ).toBeEnabled()
    await userEvent.keyboard('{Escape}')
    await openFilter('Model vendors')
    expect(screen.getByRole('button', { name: /^OpenAI\s*1$/ })).toBeEnabled()
  })

  it('keeps a selected option without models so it can be cleared', async () => {
    const props = toolbarProps()
    const model: PricingModel = {
      id: 1,
      model_name: 'chat-model',
      enable_groups: ['default'],
      supported_endpoint_types: ['openai'],
    }
    render(
      <PricingSidebar
        {...props}
        groups={['default', 'premium']}
        groupFilter='premium'
        endpointTypeFilter='gemini'
        vendors={[{ id: 1, name: 'Vendor A' }]}
        vendorFilter={[1]}
        filterCounts={
          filterPricingCatalog(indexPricingModels([model]), {
            group: 'premium',
            endpointType: 'gemini',
            vendor: [1],
          }).counts
        }
      />
    )

    await openFilter('Groups')
    expect(
      screen.getByRole('button', { name: /^premium\s*x3$/ })
    ).toHaveAttribute('aria-pressed', 'true')
    await userEvent.keyboard('{Escape}')
    await openFilter('Model vendors')
    expect(
      screen.getByRole('button', { name: /^Vendor A\s*0$/ })
    ).toHaveAttribute('aria-pressed', 'true')
    await userEvent.keyboard('{Escape}')
    await openFilter('API formats')
    const gemini = screen.getByRole('button', { name: /^Gemini\s*0$/ })
    expect(gemini).toHaveAttribute('aria-pressed', 'true')
    // The other endpoint types without models stay hidden.
    expect(screen.queryByRole('button', { name: /^Rerank/ })).toBeNull()

    // Clearing the format still leaves a vendor and group with no results.
    // The reset action must remain usable in this state.
    await userEvent.click(
      screen.getByRole('button', { name: /^All formats\s*0$/ })
    )
    expect(props.onEndpointTypeChange).toHaveBeenCalledWith('all')
  })

  it('names a vendor option by its label, not its logo too', async () => {
    const props = toolbarProps()
    render(
      <PricingSidebar
        {...props}
        groups={['default']}
        vendors={[{ id: 1, name: 'OpenAI', icon: 'OpenAI' }]}
        vendorFilter={[1]}
        filterCounts={
          filterPricingCatalog(
            indexPricingModels([
              { id: 1, model_name: 'chat-model', enable_groups: ['default'] },
            ]),
            { vendor: [1] }
          ).counts
        }
      />
    )

    await openFilter('Model vendors')
    // The logo loads after the first render, with an SVG title of its own.
    const vendor = () =>
      screen.getByRole('button', { pressed: true, name: /OpenAI/ })
    await waitFor(() => expect(vendor().querySelector('svg')).not.toBeNull())
    expect(vendor()).toHaveAccessibleName(/^OpenAI\s*0$/)
  })

  it('changes the token unit and keeps the selected unit pressed when clicked again', async () => {
    const props = toolbarProps()
    const user = userEvent.setup()
    const { rerender } = render(<PricingToolbar {...props} />)
    await user.click(screen.getByRole('button', { name: '/1K' }))
    expect(props.onTokenUnitChange).toHaveBeenCalledWith('K')
    rerender(<PricingToolbar {...props} tokenUnit='K' />)
    const selected = screen.getByRole('button', { name: '/1K' })
    expect(selected).toHaveAttribute('aria-pressed', 'true')
    await user.click(selected)
    expect(selected).toHaveAttribute('aria-pressed', 'true')
    expect(props.onTokenUnitChange).toHaveBeenCalledTimes(1)
  })

  it('changes the recharge display mode with an accessible selected state', async () => {
    const props = toolbarProps()
    const user = userEvent.setup()
    const { rerender } = render(<PricingToolbar {...props} />)
    await user.click(screen.getByRole('button', { name: 'Recharge' }))
    expect(props.onRechargePriceChange).toHaveBeenCalledWith(true)
    rerender(<PricingToolbar {...props} showRechargePrice />)
    expect(screen.getByRole('button', { name: 'Recharge' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    expect(screen.getByRole('button', { name: 'Standard' })).toHaveAttribute(
      'aria-pressed',
      'false'
    )
  })

  it('switches to table view with the keyboard and exposes the selected view', async () => {
    const props = toolbarProps()
    const user = userEvent.setup()
    const { rerender } = render(<PricingToolbar {...props} />)
    const tableButton = screen.getByRole('button', { name: 'Table view' })
    tableButton.focus()
    await user.keyboard('{Enter}')
    expect(props.onViewModeChange).toHaveBeenCalledWith('table')
    rerender(<PricingToolbar {...props} viewMode='table' />)
    expect(tableButton).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Card view' })).toHaveAttribute(
      'aria-pressed',
      'false'
    )
  })

  it('selects price sorting from the shared dropdown', async () => {
    const props = toolbarProps()
    const user = userEvent.setup()
    render(<PricingToolbar {...props} />)
    await user.click(screen.getByRole('button', { name: 'Name' }))
    await user.click(
      screen.getByRole('menuitem', { name: 'Input Price: Low to High' })
    )
    expect(props.onSortChange).toHaveBeenCalledWith('input-price-low')
  })

  it('opens mobile filters from the left, selects a group, and restores focus on close', async () => {
    const props = {
      ...toolbarProps(),
      filterCounts: filterPricingCatalog(
        indexPricingModels([
          {
            id: 1,
            model_name: 'example-model',
            enable_groups: ['default', 'premium'],
          },
        ])
      ).counts,
    }
    const user = userEvent.setup()
    const { rerender } = render(<PricingToolbar {...props} />)
    await user.click(screen.getByRole('button', { name: 'Filter' }))
    const dialog = await screen.findByRole('dialog', { name: 'Filter' })
    expect(dialog).toHaveAttribute('data-side', 'left')
    expect(
      within(dialog).getAllByRole('heading', { name: 'Filter' })
    ).toHaveLength(1)
    expect(within(dialog).queryByText(/provider, group, type/)).toBeNull()
    expect(within(dialog).getByRole('button', { name: 'Reset' })).toBeDisabled()
    const types = await openFilter('Pricing Type')
    await user.click(types.getByRole('button', { name: /^Unset price\s*1$/ }))
    expect(props.onQuotaTypeChange).toHaveBeenCalledWith('unset')
    expect(screen.queryByRole('dialog', { name: 'Pricing Type' })).toBeNull()
    const groups = await openFilter('Groups')
    await user.click(groups.getByRole('button', { name: /premium/ }))
    expect(props.onGroupChange).toHaveBeenCalledWith('premium')
    expect(screen.queryByRole('dialog', { name: 'Groups' })).toBeNull()
    rerender(
      <PricingToolbar
        {...props}
        groupFilter='premium'
        hasActiveFilters
        activeFilterCount={1}
      />
    )
    const groupTrigger = within(dialog).getByRole('button', { name: 'Groups' })
    expect(groupTrigger).toHaveTextContent('premium')
    const updatedGroups = await openFilter('Groups')
    expect(
      updatedGroups.getByRole('button', { name: /premium/ })
    ).toHaveAttribute('aria-pressed', 'true')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: 'Groups' })).toBeNull()
    expect(screen.getByRole('dialog', { name: 'Filter' })).toBeVisible()
    await waitFor(() => expect(groupTrigger).toHaveFocus())
    await user.click(within(dialog).getByRole('button', { name: 'Reset' }))
    expect(props.onClearFilters).toHaveBeenCalledOnce()
    await user.keyboard('{Escape}')
    expect(await screen.findByRole('button', { name: /Filter/ })).toHaveFocus()
  })
})

it.each([
  ['en', 12, '12 models'],
  ['en', 1, '1 model'],
  ['ru', 12, 'Моделей: 12'],
  ['ru', 1, '1 модель'],
])(
  'the model count in %s reads as one phrase for %i models',
  async (language, count, expected) => {
    const i18n = createInstance()
    await i18n.use(initReactI18next).init({
      lng: language,
      fallbackLng: false,
      nsSeparator: false,
      resources: { en, ru },
      interpolation: { escapeValue: false },
    })

    render(
      <I18nextProvider i18n={i18n}>
        <PricingToolbar
          {...toolbarProps()}
          filteredCount={count}
          totalCount={count}
        />
      </I18nextProvider>
    )

    expect(screen.getByText(String(count)).parentElement).toHaveTextContent(
      expected
    )
  }
)
