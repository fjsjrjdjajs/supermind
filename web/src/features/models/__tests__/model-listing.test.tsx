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
  createRootRoute,
  createRoute,
  createRouter,
  createMemoryHistory,
  RouterProvider,
} from '@tanstack/react-router'
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
} from '@tanstack/react-table'
import {
  render,
  screen,
  within,
  cleanup,
  waitFor,
  act,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from 'i18next'
import { toast } from 'sonner'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import type {
  ModelPricingConfig,
  ModelPricingEntry,
} from '@/features/model-pricing/api'
import { pricingOptions } from '@/features/model-pricing/pricing'
import { usePricingColumns } from '@/features/pricing/components/pricing-columns'
import type { PricingModel } from '@/features/pricing/types'
import { PHONE_LAYOUT_QUERY } from '@/hooks/use-mobile'
import ru from '@/i18n/locales/ru.json'
import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'
import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import { ModelsDialogs } from '../components/models-dialogs'
import { ModelsProvider } from '../components/models-provider'
import { ModelsTable } from '../components/models-table'
import { modelsQueryKeys } from '../lib'
import {
  handleBatchEnableModels,
  handleDisableModel,
} from '../lib/model-actions'
import type { Model } from '../types'

const metadata: Model = {
  id: 7,
  model_name: 'catalog-only',
  square_state: 'unavailable',
  has_metadata: true,
  configured_channel_count: 0,
  name_rule: 0,
  status: 1,
  sync_official: 1,
  created_time: 1,
  updated_time: 1,
}
const channel: Model = {
  ...metadata,
  id: 0,
  model_name: 'channel-only',
  has_metadata: false,
  configured_channel_count: 1,
  status: 0,
  sync_official: 0,
}
const clients: QueryClient[] = []

// The pricing button is named by the model, then the price it shows.
const pricingButtonName = (model: string) => (name: string) =>
  name.startsWith(`View pricing for ${model},`)

// Text shown on screen, without the screen-reader-only part of the name.
const visibleText = (element: HTMLElement) =>
  [...element.childNodes]
    .filter(
      (node) =>
        !(node instanceof HTMLElement && node.classList.contains('sr-only'))
    )
    .map((node) => node.textContent)
    .join('')

function Page() {
  return (
    <ModelsProvider>
      <ModelsTable />
      <ModelsDialogs />
    </ModelsProvider>
  )
}

function CatalogPrice(props: { model: PricingModel }) {
  const columns = usePricingColumns({ tokenUnit: 'M' })
  const table = useReactTable({
    data: [props.model],
    columns,
    getCoreRowModel: getCoreRowModel(),
  })
  const cell = table
    .getRowModel()
    .rows[0].getAllCells()
    .find((item) => item.column.id === 'price')
  return (
    <fieldset aria-label='Catalog price'>
      {cell && flexRender(cell.column.columnDef.cell, cell.getContext())}
    </fieldset>
  )
}

async function renderList(
  items: Model[] = [
    metadata,
    channel,
    { ...channel, model_name: 'other-channel' },
  ],
  options: {
    pricing?: ModelPricingEntry[] | Promise<ModelPricingConfig>
    waitForPricing?: boolean
    initialUrl?: string
    total?: number
  } = {}
) {
  useAuthStore.getState().auth.setUser({ id: 1, username: 'admin', role: 100 })
  const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/models/' || url === '/api/models/search') {
      return {
        data: {
          success: true,
          data: { items, total: options.total ?? items.length },
        },
      }
    }
    if (url === '/api/models/vendor-preview') {
      return { data: { success: true, data: { inherited_version: 'v1' } } }
    }
    if (url === '/api/models/7') {
      return { data: { success: true, data: metadata } }
    }
    if (url === '/api/option/model_pricing') {
      return {
        data: {
          success: true,
          data:
            options.pricing && !Array.isArray(options.pricing)
              ? await options.pricing
              : {
                  entries: options.pricing ?? [],
                  options: pricingOptions({}),
                  empty_version: 'empty',
                },
        },
      }
    }
    return { data: { success: true, data: { items: [] } } }
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  clients.push(client)
  const root = createRootRoute()
  const authenticated = createRoute({
    getParentRoute: () => root,
    id: '_authenticated',
  })
  const models = createRoute({
    getParentRoute: () => authenticated,
    path: 'models/$section',
    component: Page,
  })
  const router = createRouter({
    routeTree: root.addChildren([authenticated.addChildren([models])]),
    history: createMemoryHistory({
      initialEntries: [options.initialUrl ?? '/models/metadata'],
    }),
  })
  await router.load()
  const result = render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  if (items.length) {
    await screen.findByRole('button', { name: items[0].model_name })
  } else await screen.findByText('No Models Found')
  if (options.waitForPricing !== false) {
    await waitFor(() => expect(client.isFetching()).toBe(0))
  }
  return { ...result, get, router, client }
}

beforeEach(() => {
  useSystemConfigStore.getState().setConfig({
    currency: { ...DEFAULT_CURRENCY_CONFIG, quotaDisplayType: 'USD' },
  })
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  i18n.addResourceBundle('ru', 'translation', ru.translation, true, true)
  i18n.addResourceBundle('zhCN', 'translation', ru.translation, true, true)
})

afterEach(async () => {
  cleanup()
  for (const client of clients.splice(0)) client.clear()
  useAuthStore.getState().auth.reset()
  useSystemConfigStore
    .getState()
    .setConfig({ currency: { ...DEFAULT_CURRENCY_CONFIG } })
  await i18n.changeLanguage('en')
})

it('distinguishes automatic vendors from legacy blanks and never labels a multi-model rule with a single inferred name', async () => {
  const display_vendor = { name: 'OpenAI', icon: 'OpenAI' }
  await renderList([
    { ...channel, model_name: 'gpt-4o', display_vendor },
    { ...metadata, model_name: 'gpt-4', vendor_auto: true, display_vendor },
    { ...metadata, id: 8, model_name: 'gpt-4.1' },
    {
      ...metadata,
      id: 9,
      model_name: 'gpt-',
      name_rule: 1,
      matched_count: 2,
      vendor_auto: true,
      display_vendor,
    },
  ])
  expect(screen.getAllByText('Automatic · OpenAI')).toHaveLength(2)
  expect(screen.getByText('Automatic')).toBeVisible()
  expect(screen.getByText('No vendor')).toBeVisible()
  expect(screen.getByText('Missing metadata')).toBeVisible()
  expect(
    screen.getByRole('button', { name: /Vendor assignment/ })
  ).toBeVisible()
})

it('keeps an unresolved vendor ID visible instead of reporting an unassigned model', async () => {
  const model = { ...metadata, vendor_id: 3 }
  await renderList([model])
  expect(screen.getByText('Vendor #3')).toBeVisible()
  expect(screen.queryByText('No vendor')).not.toBeInTheDocument()
  vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: {
        sources: [],
        target: null,
        models: [{ ...model, vendor_name: '' }],
      },
    },
  })
  const user = userEvent.setup()
  await user.click(
    screen.getByRole('checkbox', { name: 'Select catalog-only' })
  )
  await user.click(screen.getByRole('button', { name: 'Clear vendor' }))
  const dialog = within(await screen.findByRole('dialog'))
  await user.click(dialog.getByRole('button', { name: 'Preview changes' }))
  expect(await dialog.findByText('catalog-only')).toBeVisible()
  expect(dialog.getByText('Vendor #3')).toBeVisible()
  expect(dialog.getByText('Source vendors: Vendor #3')).toBeVisible()
})

it('requests channel models and distinguishes catalog policy from availability using compact labels', async () => {
  const { get } = await renderList()
  expect(get).toHaveBeenCalledWith('/api/models/', {
    params: expect.objectContaining({ include_channel_models: true }),
  })
  expect(screen.getAllByText('Unavailable')).toHaveLength(3)
  const warning = screen
    .getAllByText('Unavailable')[0]
    .closest('[data-slot="status-badge"]')
  expect(warning).toHaveClass('text-warning-text')
  expect(warning?.querySelector('svg')).toBeInTheDocument()
  expect(warning).not.toHaveClass('text-success')
  expect(screen.getAllByText('Missing metadata')).toHaveLength(2)
  expect(screen.getAllByText('Channels 0 · Groups 0')).toHaveLength(3)
  expect(
    screen.queryByText(
      'No channel is configured. This model will not appear in the model square.'
    )
  ).not.toBeInTheDocument()
  const user = userEvent.setup()
  const trigger = screen.getAllByRole('button', {
    name: 'Unavailable',
  })[0]
  expect(trigger).toHaveAttribute(
    'title',
    'No channel is configured. This model will not appear in the model square.'
  )
  await user.click(trigger)
  expect(
    await screen.findByRole('dialog', { name: 'Unavailable' })
  ).toHaveTextContent(
    'No channel is configured. This model will not appear in the model square.'
  )
  expect(trigger).toHaveAttribute('aria-expanded', 'true')
  await user.keyboard('{Escape}')
  await waitFor(() =>
    expect(
      screen.queryByRole('dialog', { name: 'Unavailable' })
    ).not.toBeInTheDocument()
  )
  expect(trigger).toHaveFocus()
  await user.click(screen.getByRole('button', { name: 'catalog-only' }))
  await user.click(screen.getByRole('tab', { name: 'Channels and groups' }))
  expect(
    screen.getByText(
      'No channel is configured. This model will not appear in the model square.'
    )
  ).toBeVisible()
})

it('keeps channel rows individually selectable and disables metadata mutations for mixed selection', async () => {
  await renderList()
  const user = userEvent.setup()
  await user.click(
    screen.getByRole('checkbox', { name: 'Select channel-only' })
  )
  expect(
    screen.getByRole('checkbox', { name: 'Select channel-only' })
  ).toBeChecked()
  expect(
    screen.getByRole('checkbox', { name: 'Select other-channel' })
  ).not.toBeChecked()
  await user.click(
    screen.getByRole('checkbox', { name: 'Select catalog-only' })
  )
  expect(
    screen.getByRole('checkbox', { name: 'Select channel-only' })
  ).toBeChecked()
  const toolbar = screen.getByRole('toolbar', { name: /Bulk actions/ })
  for (const name of [
    'Change vendor',
    'Clear vendor',
    'Show selected models in model square',
    'Hide selected models from model square',
    'Delete selected models',
  ]) {
    expect(within(toolbar).getByRole('button', { name })).toBeDisabled()
  }
  expect(
    within(toolbar).getByRole('button', { name: 'Copy model names' })
  ).toBeEnabled()
  await user.click(
    screen.getByRole('checkbox', { name: 'Select channel-only' })
  )
  expect(
    within(toolbar).getByRole('button', { name: 'Delete selected models' })
  ).toBeEnabled()
})

it('keeps the original metadata and removal options if the list refreshes during confirmation', async () => {
  const { get, client } = await renderList([metadata])
  const user = userEvent.setup()
  const remove = vi.spyOn(api, 'delete').mockResolvedValue({
    data: { success: true, data: { deleted_count: 1, updated_channels: 1 } },
  })
  await user.click(
    screen.getByRole('checkbox', { name: 'Select catalog-only' })
  )
  await user.click(
    screen.getByRole('button', { name: 'Delete selected models' })
  )
  const dialog = await screen.findByRole('alertdialog')
  await user.click(
    within(dialog).getByRole('checkbox', {
      name: 'Also remove from all channels',
    })
  )
  get.mockResolvedValueOnce({
    data: { success: true, data: { items: [channel], total: 1 } },
  })
  await act(() => client.refetchQueries({ queryKey: modelsQueryKeys.lists() }))
  await screen.findByText('channel-only')
  expect(dialog).toHaveTextContent(metadata.model_name)
  await user.click(within(dialog).getByRole('button', { name: 'Delete' }))
  await waitFor(() =>
    expect(remove).toHaveBeenCalledWith('/api/models/7', {
      params: { remove_from_channels: true, remove_pricing: false },
    })
  )
})

it('waits for the other visibility change after a 409 and reports both outcomes', async () => {
  const { get } = await renderList([
    metadata,
    { ...metadata, id: 8, model_name: 'survivor' },
  ])
  const user = userEvent.setup()
  await user.click(
    screen.getByRole('checkbox', { name: 'Select catalog-only' })
  )
  const survivor = screen.getByRole('checkbox', { name: 'Select survivor' })
  await user.click(survivor)
  let finish!: () => void
  const pending = new Promise<void>((resolve) => {
    finish = resolve
  })
  const put = vi
    .spyOn(api, 'put')
    .mockRejectedValueOnce({
      response: {
        status: 409,
        data: { code: 'MODEL_CONFLICT', message: 'Model not found' },
      },
    })
    .mockImplementationOnce(async () => {
      await pending
      return { data: { success: true } }
    })
  const succeeded = vi.spyOn(toast, 'success')
  const failed = vi.spyOn(toast, 'error')
  const reads = () => get.mock.calls.filter(([url]) => url === '/api/models/')
  get.mockClear()
  await user.click(
    screen.getByRole('button', {
      name: 'Hide selected models from model square',
    })
  )
  expect(put).toHaveBeenCalledTimes(2)
  expect(reads()).toHaveLength(0)
  expect(survivor).toBeChecked()
  await act(async () => finish())
  await waitFor(() => expect(survivor).not.toBeChecked())
  expect(reads()).toHaveLength(1)
  expect(succeeded).toHaveBeenCalledWith('Hidden 1 models from model square')
  expect(failed).toHaveBeenCalledWith('Failed to disable 1 model(s)')
})

it('refreshes the list without calling success when every visibility change fails', async () => {
  const { get, client } = await renderList([metadata])
  const onSuccess = vi.fn()
  const failed = vi.spyOn(toast, 'error')
  const missing = {
    response: { status: 409, data: { message: 'Model not found' } },
  }
  vi.spyOn(api, 'put')
    .mockRejectedValueOnce(missing)
    .mockResolvedValueOnce({ data: { success: false } })
  get.mockClear()
  await act(async () => handleBatchEnableModels([7, 8], client, onSuccess))
  expect(failed).toHaveBeenCalledWith('Failed to enable 2 model(s)')
  expect(get).toHaveBeenCalledWith('/api/models/', expect.anything())
  expect(onSuccess).not.toHaveBeenCalled()
})

it('refreshes after a single rejected visibility change without reporting success', async () => {
  const { get, client } = await renderList([metadata])
  const onSuccess = vi.fn()
  const failed = vi.spyOn(toast, 'error')
  vi.spyOn(api, 'put').mockRejectedValueOnce({
    response: { status: 409, data: { message: 'Model not found' } },
  })
  get.mockClear()
  await act(async () => handleDisableModel(7, client, onSuccess))
  expect(failed).toHaveBeenCalledWith('Model not found', expect.anything())
  expect(get).toHaveBeenCalledWith('/api/models/', expect.anything())
  expect(onSuccess).not.toHaveBeenCalled()
})

it('keeps long model names and translated channel labels truncated inside their existing cells', async () => {
  const longName =
    'provider/very-long-channel-model-with-detailed-version-and-context-window'
  await renderList([
    { ...channel, model_name: longName },
    { ...metadata, status: 0, square_state: 'hidden' },
  ])
  expect(screen.getByText(longName)).toHaveClass('truncate')
  // Each logo starts at the same inset, even for the short model name.
  for (const name of [longName, metadata.model_name]) {
    const cell = screen.getByText(name).closest('td')
    expect(cell?.firstElementChild).toHaveClass('w-full')
  }
  expect(screen.getByText('Add metadata')).toHaveClass('truncate')
  await act(async () => {
    await i18n.changeLanguage('ru')
  })
  const label = screen.getAllByText(
    i18n.t('Channels {{channels}} · Groups {{groups}}', {
      channels: 0,
      groups: 0,
    })
  )[0]
  expect(label).toHaveClass('whitespace-normal', 'sm:truncate')
  expect(label).toHaveAttribute('tabindex', '0')
  await act(async () => {
    await i18n.changeLanguage('ru')
  })
  expect(screen.getByText('Нет метаданных')).toBeVisible()
  expect(screen.getByText('Скрыто')).toBeVisible()
  expect(screen.getAllByText('Каналы 0 · Группы 0')).toHaveLength(2)
})

it('prefills and creates metadata only when the user explicitly saves it', async () => {
  await renderList([channel])
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: { ...channel, id: 9, has_metadata: true } },
  })
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'Add metadata' }))
  expect(screen.getByRole('textbox', { name: 'Model Name *' })).toHaveValue(
    'channel-only'
  )
  expect(post).not.toHaveBeenCalled()
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Create' })).toBeEnabled()
  )
  await user.click(screen.getByRole('button', { name: 'Create' }))
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/api/models/',
      expect.objectContaining({ model_name: 'channel-only' }),
      expect.anything()
    )
  )
})

it('keeps prices and channel explanations readable in the mobile card and detail drawer', async () => {
  const originalMatchMedia = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...originalMatchMedia(query),
    matches: query === PHONE_LAYOUT_QUERY,
  }))
  await renderList([metadata], {
    pricing: [
      {
        model_name: metadata.model_name,
        version: 'v1',
        configured: {},
        effective: {
          'billing_setting.billing_mode': 'tiered_expr',
          'billing_setting.billing_expr':
            'tier("base", p * 1500.72102 + c * 36542.92288)',
        },
      },
    ],
  })
  const price = screen.getByRole('button', {
    name: pricingButtonName('catalog-only'),
  })
  // The name starts with the model and keeps the visible price (WCAG 2.5.3).
  expect(price).toHaveAccessibleName(
    /^View pricing for catalog-only,.*1,500\.721.*36,542\.9229.*USD \/ 1M tokens/
  )
  const output = within(price).getByText('36,542.9229')
  expect(output).toHaveClass('whitespace-normal')
  expect(output.closest('.grid')).toHaveClass(
    'grid-cols-[repeat(auto-fit,minmax(min(7rem,100%),1fr))]'
  )
  expect(within(price).getByText('USD / 1M tokens')).toHaveClass(
    'whitespace-normal'
  )
  expect(screen.getByText('Channels 0 · Groups 0')).toHaveClass(
    'whitespace-normal'
  )
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'catalog-only' }))
  await user.click(screen.getByRole('tab', { name: 'Channels and groups' }))
  expect(
    screen.getByText(
      'No channel is configured. This model will not appear in the model square.'
    )
  ).toBeVisible()
})

it('uses backend square states for success, warning, hidden, and partial rows including models without metadata', async () => {
  const activeChannels = [{ name: 'Active', type: 1 }]
  await renderList([
    { ...metadata, model_name: 'catalog-only' },
    {
      ...metadata,
      id: 8,
      model_name: 'enabled-model',
      square_state: 'visible',
      configured_channel_count: 1,
      bound_channels: activeChannels,
    },
    {
      ...metadata,
      id: 9,
      model_name: 'hidden-model',
      status: 0,
      square_state: 'hidden',
      configured_channel_count: 1,
      bound_channels: activeChannels,
    },
    {
      ...metadata,
      id: 10,
      model_name: 'partial-rule-',
      name_rule: 1,
      square_state: 'partial',
      configured_channel_count: 2,
      bound_channels: activeChannels,
    },
    {
      ...channel,
      model_name: 'bare-visible',
      square_state: 'visible',
      bound_channels: activeChannels,
    },
    {
      ...channel,
      model_name: 'bare-hidden-by-rule',
      square_state: 'hidden',
      bound_channels: activeChannels,
    },
  ])
  expect(screen.getByRole('button', { name: 'Display policy' })).toBeVisible()
  for (const label of ['Unavailable', 'Partly shown']) {
    const badge = screen.getByText(label).closest('[data-slot="status-badge"]')
    expect(badge).toHaveClass('text-warning-text')
    expect(badge?.querySelector('svg')).toBeInTheDocument()
    expect(badge).not.toHaveClass('text-success')
  }
  const displayed = screen.getAllByText('Displayed')
  expect(displayed).toHaveLength(2)
  for (const label of displayed) {
    expect(label.closest('[data-slot="status-badge"]')).toHaveClass(
      'text-success'
    )
  }
  const hidden = screen.getAllByText('Listing hidden')
  expect(hidden).toHaveLength(2)
  for (const label of hidden) {
    expect(label.closest('[data-slot="status-badge"]')).toHaveClass(
      'text-muted-foreground'
    )
  }
  await act(async () => {
    await i18n.changeLanguage('ru')
  })
  expect(screen.getByText('Недоступно')).toBeVisible()
  expect(screen.getByText('Частично')).toBeVisible()
  expect(screen.getAllByText('Отображается')).toHaveLength(2)
  expect(screen.getAllByText('Скрыто')).toHaveLength(2)
  for (const label of ['Недоступно', 'Частично']) {
    expect(screen.getByText(label)).toHaveClass('truncate')
  }
})

it.each(['{Enter}', ' '])(
  'opens the reason with %s and returns focus to the status after Escape',
  async (key) => {
    await renderList([metadata])
    const user = userEvent.setup()
    const trigger = screen.getByRole('button', {
      name: 'Unavailable',
    })
    act(() => trigger.focus())
    await user.keyboard(key)
    expect(
      await screen.findByRole('dialog', { name: 'Unavailable' })
    ).toHaveTextContent('No channel is configured.')
    await user.keyboard('{Escape}')
    await waitFor(() =>
      expect(trigger).toHaveAttribute('aria-expanded', 'false')
    )
    expect(trigger).toHaveFocus()
  }
)

it('opens the warning icon’s own model reason and closes it on an outside click without selecting the row', async () => {
  await renderList([metadata, channel])
  const user = userEvent.setup()
  const triggers = screen.getAllByRole('button', {
    name: 'Unavailable',
  })
  const icon = triggers[1].querySelector('svg')
  expect(icon).not.toBeNull()
  await user.click(icon as SVGElement)
  const popup = await screen.findByRole('dialog', { name: 'Unavailable' })
  expect(popup).toHaveTextContent('No channel is currently available.')
  expect(popup).not.toHaveTextContent('No channel is configured.')
  expect(
    screen.getByRole('checkbox', { name: 'Select channel-only' })
  ).not.toBeChecked()
  await user.click(screen.getByPlaceholderText('Search by model name'))
  await waitFor(() =>
    expect(
      screen.queryByRole('dialog', { name: 'Unavailable' })
    ).not.toBeInTheDocument()
  )
  expect(triggers[1]).toHaveAttribute('aria-expanded', 'false')
  await user.click(triggers[0])
  expect(
    await screen.findByRole('dialog', { name: 'Unavailable' })
  ).toHaveTextContent('No channel is configured.')
})

it('opens a long translated reason by touch in the mobile card without requiring the detail drawer', async () => {
  const originalMatchMedia = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...originalMatchMedia(query),
    matches: query === PHONE_LAYOUT_QUERY,
  }))
  await renderList([metadata])
  await act(async () => {
    await i18n.changeLanguage('ru')
  })
  const user = userEvent.setup()
  const trigger = screen.getByRole('button', {
    name: i18n.t('Unavailable'),
  })
  await user.pointer([
    { keys: '[TouchA>]', target: trigger },
    { keys: '[/TouchA]' },
  ])
  const popup = await screen.findByRole('dialog', {
    name: i18n.t('Unavailable'),
  })
  expect(popup).toHaveTextContent(
    i18n.t(
      'No channel is configured. This model will not appear in the model square.'
    )
  )
  expect(popup).toHaveClass('whitespace-normal', 'break-words')
  expect(popup).toHaveClass('max-w-[calc(100vw-2rem)]')
  expect(
    screen.queryByRole('dialog', { name: metadata.model_name })
  ).not.toBeInTheDocument()
})

it.each([
  {
    name: 'single-expression',
    effective: {
      'billing_setting.billing_mode': 'tiered_expr',
      'billing_setting.billing_expr': 'tier("base", p * 3 + c * 15 + cr * 0.3)',
    },
    catalog: {
      billing_mode: 'tiered_expr',
      billing_expr: 'tier("base", p * 3 + c * 15 + cr * 0.3)',
    },
    text: 'Input3Output15',
  },
  {
    name: 'tier-expression',
    effective: {
      'billing_setting.billing_mode': 'tiered_expr',
      'billing_setting.billing_expr':
        'len <= 200000 ? tier("standard", p * 3 + c * 15) : tier("long", p * 6 + c * 22.5)',
    },
    catalog: {
      billing_mode: 'tiered_expr',
      billing_expr:
        'len <= 200000 ? tier("standard", p * 3 + c * 15) : tier("long", p * 6 + c * 22.5)',
    },
    text: 'Input3Output15',
  },
  {
    name: 'free-request',
    effective: {
      'billing_setting.billing_mode': 'tiered_expr',
      'billing_setting.billing_expr': 'tier("free", fixed(0))',
    },
    catalog: {
      billing_mode: 'tiered_expr',
      billing_expr: 'tier("free", fixed(0))',
    },
    text: 'Per-call0/requestUSD',
  },
  {
    name: 'free-expression',
    effective: {
      'billing_setting.billing_mode': 'tiered_expr',
      'billing_setting.billing_expr': 'tier("free", p * 0 + c * 0)',
    },
    catalog: {
      billing_mode: 'tiered_expr',
      billing_expr: 'tier("free", p * 0 + c * 0)',
    },
    text: 'Input0Output0',
  },
])(
  'shows $name effective pricing like the catalog without requiring a listed model',
  async ({ name, effective, catalog, text }) => {
    const model = { ...channel, model_name: name }
    await renderList([model], {
      pricing: [{ model_name: name, version: 'v1', configured: {}, effective }],
    })
    const button = screen.getByRole('button', {
      name: pricingButtonName(name),
    })
    expect(button.textContent?.replaceAll(/\s/g, '')).toContain(text)
    expect(button).not.toHaveTextContent('Unset price')
    expect(button).not.toHaveTextContent('Cache')
    render(
      <CatalogPrice
        model={{
          id: 1,
          model_name: name,
          enable_groups: [],
          ...catalog,
        }}
      />
    )
    expect(visibleText(button)).toBe(
      screen.getByRole('group', { name: 'Catalog price' }).textContent
    )
  }
)

it('centers table prices on consistent axes across amounts and tier captions', async () => {
  const cases = [
    { name: 'short', expr: 'tier("base", p * 2 + c * 10)', count: 2 },
    {
      name: 'long',
      expr: 'len <= 1000 ? tier("base", p * 0.426026 + c * 2.1301) : tier("long", p * 4.2603 + c * 21.301)',
      count: 2,
    },
    { name: 'request', expr: 'tier("base", fixed(2))', count: 1 },
    {
      name: 'mixed',
      expr: 'len < 1000 ? tier("base", fixed(0)) : tier("tokens", p * 2 + c * 8)',
      count: 3,
    },
  ]
  await renderList(
    [...cases.map(({ name }) => ({ ...channel, model_name: name })), metadata],
    {
      pricing: cases.map(({ name, expr }) => ({
        model_name: name,
        version: 'v1',
        configured: {},
        effective: {
          'billing_setting.billing_mode': 'tiered_expr',
          'billing_setting.billing_expr': expr,
        },
      })),
    }
  )
  for (const { name, count } of cases) {
    const price = within(
      screen.getByRole('button', { name: pricingButtonName(name) })
    )
    const caption = price.getByText(/^USD/)
    expect(caption).toHaveClass('in-data-[slot=table-cell]:text-center')
    const grid = caption.previousElementSibling
    expect(grid?.children).toHaveLength(count)
    for (const pair of grid?.children ?? []) {
      expect(pair).toHaveClass('in-data-[slot=table-cell]:text-center')
    }
    if (count === 2) {
      expect(grid).toHaveClass(
        'in-data-column-id:grid-cols-2',
        'in-data-[slot=table-cell]:w-48',
        'max-w-full'
      )
    }
    if (count === 3) {
      expect(grid).toHaveClass('in-data-column-id:grid-cols-3')
    }
    if (name === 'long') {
      expect(price.getByText('0.426026')).toBeVisible()
      expect(price.getByText('2.1301')).toBeVisible()
      expect(caption).toHaveTextContent('2 tiers')
    }
  }
  expect(
    within(
      screen.getByRole('button', {
        name: pricingButtonName(metadata.model_name),
      })
    ).getByText('Unset price')
  ).toBeVisible()
})

it('shows task tier ranges in the schema unit and converts site currency only once', async () => {
  useSystemConfigStore.getState().setConfig({
    currency: {
      ...DEFAULT_CURRENCY_CONFIG,
      quotaDisplayType: 'CUSTOM',
      customCurrencySymbol: 'CNY',
      customCurrencyExchangeRate: 7,
    },
  })
  const expression =
    'u("mode") == "pro" ? tier("pro", u("seconds") * 0.8) : tier("std", u("seconds") * 0.4)'
  const schema = {
    seconds: { type: 'number' as const, unit: 'second' as const },
    mode: { enum: ['std', 'pro'] },
  }
  await renderList([channel], {
    pricing: [
      {
        model_name: channel.model_name,
        version: 'v1',
        configured: {},
        effective: {
          'billing_setting.billing_mode': 'tiered_expr',
          'billing_setting.billing_expr': expression,
        },
        usage_schema: schema,
      },
    ],
  })
  const button = screen.getByRole('button', {
    name: pricingButtonName('channel-only'),
  })
  expect(button).toHaveTextContent(/2.8.*5.6/)
  expect(button).toHaveTextContent('/s')
  expect(button).toHaveTextContent('CNY')
  expect(button).not.toHaveTextContent('¥')
  expect(button).not.toHaveTextContent('1M tokens')
})

it('opens the effective expression breakdown from the price without creating metadata', async () => {
  const expression =
    '(len <= 200000 ? tier("standard", p * 3 + c * 15 + cr * 0.3) : tier("long", p * 6 + c * 22.5 + cr * 0.6)) * (header("x-priority") == "high" ? 2 : 1)'
  await renderList([channel], {
    pricing: [
      {
        model_name: channel.model_name,
        version: 'v1',
        configured: {},
        effective: {
          'billing_setting.billing_mode': 'tiered_expr',
          'billing_setting.billing_expr': expression,
        },
      },
    ],
  })
  const write = vi.spyOn(api, 'post')
  await userEvent.click(
    screen.getByRole('button', { name: pricingButtonName('channel-only') })
  )
  const preview = await screen.findByRole('region', {
    name: 'Current Billing',
  })
  expect(preview).toHaveTextContent('standard')
  expect(preview).toHaveTextContent('long')
  expect(preview).toHaveTextContent('0.3')
  expect(preview).toHaveTextContent('0.6')
  expect(preview).toHaveTextContent('x-priority')
  expect(write).not.toHaveBeenCalled()
})

it('shows an unrecognized expression as special and retains its full source in pricing details', async () => {
  const expression = 'tier("custom", max(p * 2 + c * 8, 100))'
  await renderList([channel], {
    pricing: [
      {
        model_name: channel.model_name,
        version: 'v1',
        configured: {},
        effective: {
          'billing_setting.billing_mode': 'tiered_expr',
          'billing_setting.billing_expr': expression,
        },
      },
    ],
  })
  const button = screen.getByRole('button', {
    name: pricingButtonName('channel-only'),
  })
  expect(button).toHaveTextContent('Special billing expression')
  expect(button).not.toHaveTextContent('$2')
  expect(button).not.toHaveTextContent(expression)
  await userEvent.click(button)
  const preview = await screen.findByRole('region', {
    name: 'Current Billing',
  })
  expect(preview).toHaveTextContent(expression)
})

it('distinguishes pending and failed pricing requests from an unset price', async () => {
  let rejectPricing: (reason: Error) => void = () => {}
  const pricing = new Promise<ModelPricingConfig>((_resolve, reject) => {
    rejectPricing = reject
  })
  await renderList([channel], { pricing, waitForPricing: false })
  expect(screen.getByText('Loading...')).toBeVisible()
  expect(screen.queryByText('Unset price')).not.toBeInTheDocument()
  await act(async () => rejectPricing(new Error('pricing unavailable')))
  expect(await screen.findByText('Failed to load model pricing')).toBeVisible()
  expect(screen.queryByText('Unset price')).not.toBeInTheDocument()
})

it.each(['auto', 'none', '19'])(
  'keeps the %s filter separate from a named vendor search',
  async (value) => {
    const { get } = await renderList([metadata], {
      initialUrl: `/models/metadata?vendor=${encodeURIComponent(JSON.stringify([value]))}`,
    })
    const params = get.mock.calls.find(
      ([url]) => url === '/api/models/search'
    )?.[1]?.params
    if (value === '19') {
      expect(params).toMatchObject({ vendor: '19' })
      expect(params).not.toHaveProperty('vendor_mode')
    } else {
      expect(params).toMatchObject({ vendor_mode: value })
      expect(params).not.toHaveProperty('vendor')
    }
  }
)

it('filters actual visibility independently of policy and restores filters through browser history', async () => {
  const { get, router } = await renderList([channel], {
    initialUrl: '/models/metadata?page=3&status=%5B%22enabled%22%5D',
    total: 100,
  })
  const user = userEvent.setup()
  await user.click(
    screen.getByRole('button', { name: 'Model square visibility' })
  )
  await user.click(screen.getByRole('option', { name: 'Partly shown' }))
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith('/api/models/search', {
      params: expect.objectContaining({
        status: 'enabled',
        square_state: 'partial',
        p: 1,
      }),
    })
  )
  expect(router.state.location.search).toMatchObject({
    status: ['enabled'],
    square_state: ['partial'],
  })
  await user.keyboard('{Escape}')
  await act(async () => {
    router.history.back()
  })
  await waitFor(() =>
    expect(router.state.location.search).not.toHaveProperty('square_state')
  )
  await act(async () => {
    router.history.forward()
  })
  await waitFor(() =>
    expect(router.state.location.search).toMatchObject({
      square_state: ['partial'],
    })
  )
  await user.click(
    screen.getByRole('button', { name: /Model square visibility/ })
  )
  await user.click(screen.getByRole('option', { name: 'Clear filters' }))
  await waitFor(() =>
    expect(router.state.location.search).not.toHaveProperty('square_state')
  )
  expect(router.state.location.search).toMatchObject({ status: ['enabled'] })
})

it('omits unused metadata columns without hiding the catalog policy or editing actions', async () => {
  await renderList([channel])
  expect(screen.queryByRole('columnheader', { name: 'Tags' })).toBeNull()
  expect(screen.queryByRole('columnheader', { name: 'Sync policy' })).toBeNull()
  expect(screen.getByText('channel-only')).toBeVisible()
  expect(screen.getByRole('columnheader', { name: 'Actions' })).toBeVisible()
})

it('keeps populated columns while collapsing tags and connection counts', async () => {
  await renderList([
    metadata,
    {
      ...channel,
      tags: 'Tools,Files,Vision',
      bound_channels: [{ name: 'Main', type: 1 }],
      enable_groups: ['default', 'premium'],
    },
  ])
  expect(screen.getByText('Channels 1 · Groups 2')).toBeVisible()
  expect(
    screen.getByRole('columnheader', { name: 'Sync policy' })
  ).toBeVisible()
  expect(screen.getByRole('columnheader', { name: 'Tags' })).toBeVisible()
  expect(screen.getByText('Tools')).toBeVisible()
  expect(screen.queryByText('Files')).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Show all tags' }))
  expect(await screen.findByText('Files')).toBeVisible()
  expect(screen.getByText('Vision')).toBeVisible()
})

it('keeps an active visibility filter when its server result is empty', async () => {
  const { get } = await renderList([], {
    initialUrl: '/models/metadata?square_state=%5B%22unavailable%22%5D',
  })
  expect(screen.getByText('No Models Found')).toBeVisible()
  expect(screen.getByText('Try adjusting your search')).toBeVisible()
  expect(
    screen.getByRole('button', {
      name: /Model square visibility.*Unavailable/,
    })
  ).toBeVisible()
  expect(get).toHaveBeenCalledWith('/api/models/search', {
    params: expect.objectContaining({ square_state: 'unavailable', p: 1 }),
  })
})

it.each([
  { type: 'CUSTOM' as const, caption: '🐱 / 1M tokens' },
  { type: 'TOKENS' as const, caption: 'USD / 1M tokens' },
])(
  'uses one currency caption in $type mode without replacing prices with quota counts',
  async ({ type, caption }) => {
    useSystemConfigStore.getState().setConfig({
      currency: {
        ...DEFAULT_CURRENCY_CONFIG,
        quotaDisplayType: type,
        customCurrencySymbol: '🐱',
        customCurrencyExchangeRate: 1,
      },
    })
    await renderList([channel], {
      pricing: [
        {
          model_name: channel.model_name,
          version: 'v1',
          configured: {},
          effective: {
            'billing_setting.billing_mode': 'tiered_expr',
            'billing_setting.billing_expr': 'tier("base", p * 0.5 + c * 1)',
          },
        },
      ],
    })
    const button = screen.getByRole('button', {
      name: pricingButtonName('channel-only'),
    })
    expect(button.textContent?.replaceAll(/\s/g, '')).toContain(
      'Input0.5Output1'
    )
    expect(within(button).getByText(caption)).toBeVisible()
    if (type === 'CUSTOM') {
      expect(button.textContent?.match(/🐱/g)).toHaveLength(1)
    }
  }
)
