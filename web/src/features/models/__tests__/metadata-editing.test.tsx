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
import type { Row } from '@tanstack/react-table'
import {
  render,
  screen,
  waitFor,
  within,
  cleanup,
  act,
  fireEvent,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AxiosError } from 'axios'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { pricingOptions } from '@/features/model-pricing/pricing'
import { api, type ApiRequestConfig } from '@/lib/api'
import { createAppQueryClient } from '@/lib/query-client'
import { useAuthStore } from '@/stores/auth-store'

import { DataTableRowActions } from '../components/data-table-row-actions'
import { ModelMutateDrawer } from '../components/drawers/model-mutate-drawer'
import { PrefillGroupFormDrawer } from '../components/drawers/prefill-group-form-drawer'
import { ModelsDialogs } from '../components/models-dialogs'
import { ModelsProvider } from '../components/models-provider'
import { modelsQueryKeys } from '../lib/query-keys'
import type { Model } from '../types'

const model = {
  id: 7,
  model_name: 'example-model',
  description: 'Original',
  status: 1,
  sync_official: 1,
  name_rule: 0,
  vendor_id: 3,
  endpoints: '',
  supported_endpoints: ['openai'],
  created_time: 1,
  updated_time: 1,
}

afterEach(() => {
  cleanup()
  useAuthStore.getState().auth.reset()
})

const fixedPricing = (price: number) => ({
  'billing_setting.billing_mode': 'tiered_expr',
  'billing_setting.billing_expr': `tier("request", fixed(${price}))`,
})

function renderModelActions(
  currentModel: Model = model,
  role = 100,
  redirect?: () => void
) {
  useAuthStore.getState().auth.setUser({ id: 1, username: 'admin', role })
  const client = createAppQueryClient(redirect)
  client.setDefaultOptions({
    queries: { retry: false },
    mutations: { retry: false },
  })
  render(
    <QueryClientProvider client={client}>
      <ModelsProvider>
        <DataTableRowActions row={{ original: currentModel } as Row<Model>} />
        <ModelsDialogs />
      </ModelsProvider>
    </QueryClientProvider>
  )
  return client
}

describe('model pricing entry', () => {
  it('saves pricing and opens connections for a channel model without creating metadata', async () => {
    const channelModel = { ...model, id: 0, model_name: 'channel-only' }
    let storedPrice = 1.5
    const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/option/model_pricing') {
        return {
          data: {
            success: true,
            data: {
              entries: [
                {
                  model_name: 'channel-only',
                  version: 'v1',
                  configured: fixedPricing(storedPrice),
                  effective: fixedPricing(storedPrice),
                },
              ],
              options: pricingOptions({}),
              empty_version: 'empty',
            },
          },
        }
      }
      return { data: { success: true, data: { items: [] } } }
    })
    const post = vi.spyOn(api, 'post')
    const put = vi.spyOn(api, 'put')
    const patch = vi.spyOn(api, 'patch').mockImplementation(async () => {
      storedPrice = 0
      return { data: { success: true } }
    })
    const client = renderModelActions(channelModel)
    const user = userEvent.setup()
    expect(screen.getByRole('button', { name: 'Add metadata' })).toBeVisible()
    expect(
      screen.queryByRole('button', { name: 'Open menu' })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Pricing' }))
    expect(screen.getByRole('tab', { name: 'Pricing' })).not.toHaveAttribute(
      'aria-disabled',
      'true'
    )
    expect(await screen.findByRole('button', { name: 'Save' })).toBeVisible()
    const price = await screen.findByRole('textbox', {
      name: 'Price per request',
    })
    await user.clear(price)
    await user.type(price, '0')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith('/api/option/model_pricing', {
        changes: [
          {
            model_name: 'channel-only',
            expected_version: 'v1',
            pricing: fixedPricing(0),
            reset: false,
          },
        ],
      })
    )
    expect(put).not.toHaveBeenCalled()
    await user.click(screen.getByRole('tab', { name: 'Channels and groups' }))
    expect(
      screen.getByText(
        'Channel availability and group access are derived from enabled channels. Importing metadata does not create a callable channel.'
      )
    ).toBeVisible()
    expect(get).not.toHaveBeenCalledWith('/api/models/0')
    expect(post).not.toHaveBeenCalled()
    client.clear()
  })

  it('opens pricing directly, keeps it selected after metadata loads, and reopens Edit on metadata', async () => {
    const tokenPricing = {
      'billing_setting.billing_mode': 'tiered_expr',
      'billing_setting.billing_expr': 'tier("base", p * 6.5 + c * 27)',
    }
    let resolveDetail!: (value: Awaited<ReturnType<typeof api.get>>) => void
    const detail = new Promise<Awaited<ReturnType<typeof api.get>>>(
      (resolve) => {
        resolveDetail = resolve
      }
    )
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/models/7') return detail
      if (url === '/api/option/model_pricing') {
        return {
          data: {
            success: true,
            data: {
              entries: [
                {
                  model_name: model.model_name,
                  version: 'v1',
                  configured: tokenPricing,
                  effective: tokenPricing,
                },
              ],
              options: pricingOptions({}),
              empty_version: 'empty',
            },
          },
        }
      }
      return { data: { success: true, data: { items: [] } } }
    })
    const client = renderModelActions()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Pricing' }))
    expect(screen.getByRole('tab', { name: 'Pricing' })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    await act(async () =>
      resolveDetail({ data: { success: true, data: model } })
    )
    expect(screen.getByRole('tab', { name: 'Pricing' })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    expect(
      await screen.findByRole('textbox', { name: 'Input price' })
    ).toHaveValue('6.5')
    expect(
      screen.queryByRole('heading', { name: 'Edit model pricing' })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('textbox', { name: 'Model name' })
    ).not.toBeInTheDocument()
    expect(screen.getByRole('complementary', { name: 'Preview' })).toBeVisible()
    for (const tab of ['Model metadata', 'Channels and groups', 'Pricing']) {
      expect(screen.getByRole('tab', { name: tab })).toHaveClass(
        'min-w-0',
        'wrap-anywhere',
        'whitespace-normal'
      )
      await user.click(screen.getByRole('tab', { name: tab }))
      expect(
        screen.getByRole('dialog', { name: model.model_name })
      ).toHaveClass('sm:max-w-[1280px]')
    }
    await user.click(screen.getByRole('button', { name: 'Close' }))
    await user.click(screen.getByRole('button', { name: 'Edit' }))
    expect(await screen.findByLabelText('Description')).toHaveValue('Original')
    expect(screen.getByRole('tab', { name: 'Model metadata' })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    client.clear()
  })

  it('does not expose a pricing shortcut to an ordinary administrator', () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: { items: [] } },
    })
    const client = renderModelActions(model, 10)
    expect(screen.getByRole('button', { name: 'Edit' })).toBeVisible()
    expect(
      screen.queryByRole('button', { name: 'Pricing' })
    ).not.toBeInTheDocument()
    client.clear()
  })

  it('requires a concrete model for matching rules and protects an unsaved price on close', async () => {
    const matchedModel = {
      ...model,
      name_rule: 1,
      matched_models: ['example-concrete', 'example-other'],
    }
    const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/models/7') {
        return { data: { success: true, data: matchedModel } }
      }
      if (url === '/api/option/model_pricing') {
        return {
          data: {
            success: true,
            data: {
              entries: [
                {
                  model_name: 'example-concrete',
                  version: 'v1',
                  configured: fixedPricing(1.5),
                  effective: fixedPricing(1.5),
                },
              ],
              options: pricingOptions({}),
              empty_version: 'empty',
            },
          },
        }
      }
      return { data: { success: true, data: { items: [] } } }
    })
    const put = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true } })
    const client = renderModelActions(matchedModel)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Pricing' }))
    await user.click(
      await screen.findByRole('combobox', { name: 'Select model' })
    )
    expect(
      get.mock.calls.some(([url]) => url === '/api/option/model_pricing')
    ).toBe(false)
    await user.click(
      await screen.findByRole('option', { name: 'example-concrete' })
    )
    const price = await screen.findByRole('textbox', {
      name: 'Price per request',
    })
    await waitFor(() => expect(price).toHaveValue('1.5'))
    await user.clear(price)
    await user.type(price, '2')
    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(
      'Discard unsaved changes?'
    )
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(price).toHaveValue('2')

    await user.click(screen.getByRole('tab', { name: 'Model metadata' }))
    expect(
      screen.queryByRole('textbox', { name: 'Price per request' })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: 'Exact Match' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(
      await screen.findByText(
        'Save or discard pricing changes before changing the name rule.'
      )
    ).toBeVisible()
    expect(put).not.toHaveBeenCalled()
    await user.click(screen.getByRole('tab', { name: 'Pricing' }))
    await user.click(screen.getByRole('combobox', { name: 'Select model' }))
    await user.click(
      await screen.findByRole('option', { name: 'example-other' })
    )
    await user.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(price).toHaveValue('2')
    expect(screen.getByRole('combobox', { name: 'Select model' })).toHaveValue(
      'example-concrete'
    )
    await user.click(screen.getByRole('button', { name: 'Close' }))
    await user.click(
      await screen.findByRole('button', { name: 'Discard changes' })
    )
    expect(await screen.findByRole('button', { name: 'Edit' })).toBeVisible()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    client.clear()
  })
})

describe('metadata editing', () => {
  it('previews an eligible Unicode model and counts the draft tag before blur', async () => {
    const modelName = '🌸'.repeat(65)
    const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/vendors/') {
        return { data: { success: true, data: { items: [] } } }
      }
      return {
        data: {
          success: true,
          data: {
            inherited_version: 'preview-v1',
            auto_vendor: { name: 'Example', icon: 'OpenAI' },
          },
        },
      }
    })
    const client = renderModelActions({
      ...model,
      id: 0,
      model_name: modelName,
    })
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Add metadata' }))
    await waitFor(() =>
      expect(get).toHaveBeenCalledWith(
        '/api/models/vendor-preview',
        expect.objectContaining({ params: { model_name: modelName } })
      )
    )
    const tags = screen.getByRole('textbox', { name: 'Tags' })
    await user.click(tags)
    await user.type(tags, 'one{Enter}')
    fireEvent.change(tags, { target: { value: 'я'.repeat(252) } })
    expect(tags).toHaveFocus()
    expect(tags).toBeInvalid()
    expect(tags).toHaveAccessibleDescription(
      /Maximum 255 characters. Entered 256/
    )
    fireEvent.change(tags, { target: { value: 'я'.repeat(251) } })
    expect(tags).toBeValid()
    expect(screen.getByText('255 / 255')).toBeVisible()
    await user.keyboard('{Enter}')
    expect(screen.getByText('255 / 255')).toBeVisible()
    client.clear()
  })

  it('retains a new metadata tag when Escape is pressed before blur', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (url) => ({
      data: {
        success: true,
        data: url === '/api/models/7' ? model : { items: [] },
      },
    }))
    const client = renderModelActions()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Edit' }))
    const tags = await screen.findByRole('textbox', { name: 'Tags' })
    await user.type(tags, 'new-tag{Escape}')
    const warning = await screen.findByRole('alertdialog')
    await user.click(within(warning).getByRole('button', { name: 'Cancel' }))
    expect(screen.getByText('new-tag')).toBeVisible()
    await user.keyboard('{Escape}')
    await user.click(
      await screen.findByRole('button', { name: 'Discard changes' })
    )
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    client.clear()
  })

  it('previews the current exact name and ignores a late answer for a previous one', async () => {
    let finish!: () => void
    const pending = new Promise<void>((resolve) => {
      finish = resolve
    })
    const get = vi
      .spyOn(api, 'get')
      .mockImplementation(async (url, config?: ApiRequestConfig) => {
        if (url === '/api/vendors/') {
          return { data: { success: true, data: { items: [] } } }
        }
        if (config?.params?.model_name === 'previous') {
          await pending
          return {
            data: {
              success: true,
              data: {
                inherited_version: 'old',
                inherited_rule: { model_name: 'pre', vendor_id: 2, status: 0 },
              },
            },
          }
        }
        return {
          data: {
            success: true,
            data: {
              inherited_version: 'new',
              auto_vendor: { name: 'OpenAI', icon: 'OpenAI' },
            },
          },
        }
      })
    const post = vi
      .spyOn(api, 'post')
      .mockResolvedValue({ data: { success: true } })
    const client = renderModelActions({
      ...model,
      id: 0,
      model_name: 'previous',
    })
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Add metadata' }))
    await waitFor(() =>
      expect(get).toHaveBeenCalledWith(
        '/api/models/vendor-preview',
        expect.objectContaining({
          params: { model_name: 'previous' },
        })
      )
    )
    const name = screen.getByLabelText('Model Name *')
    await user.clear(name)
    await user.type(name, 'gpt-4o-mini')
    expect(await screen.findByText('Inherited from OpenAI')).toBeVisible()
    await act(async () => finish())
    expect(screen.getByRole('combobox', { name: 'Model vendor' })).toHaveValue(
      'Automatic · OpenAI'
    )
    await user.type(screen.getByLabelText('Description'), 'New description')
    await user.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        '/api/models/',
        expect.objectContaining({
          model_name: 'gpt-4o-mini',
          description: 'New description',
          vendor_auto: true,
          vendor_id: 0,
          status: 1,
          inherited_version: 'new',
        }),
        expect.anything()
      )
    )
    client.clear()
  })

  it('abandons an unfinished preview on close and starts a fresh request when reopening the same name', async () => {
    let finish!: () => void
    const previous = new Promise<void>((resolve) => {
      finish = resolve
    })
    let originalRequest: ApiRequestConfig | undefined
    vi.spyOn(api, 'get').mockImplementation(
      async (url, config?: ApiRequestConfig) => {
        if (url === '/api/vendors/') {
          return { data: { success: true, data: { items: [] } } }
        }
        if (!originalRequest) {
          originalRequest = config
          await previous
          return {
            data: {
              success: true,
              data: { inherited_version: 'old', auto_vendor: { name: 'Old' } },
            },
          }
        }
        return {
          data: {
            success: true,
            data: { inherited_version: 'fresh', auto_vendor: { name: 'New' } },
          },
        }
      }
    )
    const client = renderModelActions({ ...model, id: 0 })
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Add metadata' }))
    await waitFor(() => expect(originalRequest).toBeDefined())
    await user.keyboard('{Escape}')
    await waitFor(() => expect(originalRequest?.signal?.aborted).toBe(true))
    expect(originalRequest?.disableDuplicate).toBe(true)
    await user.click(
      await screen.findByRole('button', { name: 'Add metadata' })
    )
    const field = await screen.findByRole('combobox', { name: 'Model vendor' })
    await waitFor(() => expect(field).toHaveValue('Automatic · New'))
    await act(async () => finish())
    expect(field).toHaveValue('Automatic · New')
    client.clear()
  })

  it('refreshes automatic vendor details after creation while keeping the inherited draft version and visibility', async () => {
    let created = false
    const vendor = { id: 8, name: 'OPENAI', icon: 'OpenAI.Color' }
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/vendors/') {
        return {
          data: { success: true, data: { items: created ? [vendor] : [] } },
        }
      }
      return {
        data: {
          success: true,
          data: {
            auto_vendor: created ? vendor : { name: 'OpenAI', icon: 'OpenAI' },
            inherited_version: created ? 'new-rule' : 'draft-rule',
            inherited_rule: {
              name_rule: 1,
              model_name: 'gpt-',
              vendor_auto: true,
              status: created ? 1 : 0,
            },
          },
        },
      }
    })
    const post = vi.spyOn(api, 'post').mockImplementation(async (url) => {
      if (url === '/api/vendors/') {
        created = true
        return { data: { success: true, data: vendor } }
      }
      return { data: { success: true } }
    })
    const client = renderModelActions({
      ...model,
      id: 0,
      model_name: 'gpt-example',
    })
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Add metadata' }))
    expect(await screen.findByText('Inherited from OpenAI')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Create Vendor' }))
    const dialog = within(
      await screen.findByRole('dialog', { name: 'Create Vendor' })
    )
    await user.type(dialog.getByLabelText('Vendor Name *'), 'OPENAI')
    await user.click(dialog.getByRole('button', { name: 'Create' }))
    const field = await screen.findByRole('combobox', { name: 'Model vendor' })
    expect(field).toHaveValue('OPENAI')
    await user.click(field)
    await user.click(
      await screen.findByRole('option', { name: 'Automatic · OPENAI' })
    )
    expect(field).toHaveValue('Automatic · OPENAI')
    expect(screen.getByText('OpenAI.Color')).toBeVisible()
    expect(
      screen.getByRole('switch', { name: 'Model square visibility' })
    ).not.toBeChecked()
    await user.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() =>
      expect(post).toHaveBeenLastCalledWith(
        '/api/models/',
        expect.objectContaining({
          inherited_version: 'draft-rule',
          status: 0,
          vendor_id: 0,
          vendor_auto: true,
        }),
        expect.anything()
      )
    )
    client.clear()
  })

  it('retains the inherited assignment and visibility until a conflict is explicitly refreshed', async () => {
    let current = 'v1'
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/vendors/') {
        return {
          data: { success: true, data: { items: [{ id: 9, name: 'Acme' }] } },
        }
      }
      return {
        data: {
          success: true,
          data: {
            inherited_version: current,
            inherited_rule: {
              model_name: 'example-',
              name_rule: 1,
              status: 0,
              vendor_id: current === 'v1' ? 9 : 0,
              vendor_auto: false,
            },
          },
        },
      }
    })
    const post = vi
      .spyOn(api, 'post')
      .mockResolvedValueOnce({
        data: {
          success: false,
          code: 'MODEL_CONFLICT',
          message: 'Rule changed',
        },
      })
      .mockResolvedValueOnce({ data: { success: true } })
    const client = renderModelActions({ ...model, id: 0 })
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Add metadata' }))
    const vendor = await screen.findByRole('combobox', { name: 'Model vendor' })
    await waitFor(() => expect(vendor).toHaveValue('Acme'))
    expect(screen.getByText(/example-.*will no longer apply/)).toBeVisible()
    expect(
      screen.getByRole('switch', { name: 'Model square visibility' })
    ).not.toBeChecked()
    await user.type(screen.getByLabelText('Description'), 'Keep on refresh')
    current = 'v2'
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['models'] })
    })
    const save = screen.getByRole('button', { name: 'Create' })
    await user.click(save)
    expect(await screen.findByText(/The matching rule changed/)).toBeVisible()
    expect(save).toBeDisabled()
    expect(post.mock.calls[0][1]).toMatchObject({
      inherited_version: 'v1',
      vendor_id: 9,
      vendor_auto: false,
      status: 0,
    })
    await user.click(
      screen.getByRole('button', { name: 'Refresh vendor preview' })
    )
    await waitFor(() => expect(vendor).toHaveValue('No vendor'))
    expect(screen.getByLabelText('Description')).toHaveValue('Keep on refresh')
    await user.click(save)
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2))
    expect(post.mock.calls[1][1]).toMatchObject({
      inherited_version: 'v2',
      vendor_id: 0,
      vendor_auto: false,
      status: 0,
    })
    client.clear()
  })

  it('keeps the draft on preview failure and allows a manual choice across name changes or a return to automatic', async () => {
    let retry = false
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/vendors/') {
        return {
          data: { success: true, data: { items: [{ id: 9, name: 'Acme' }] } },
        }
      }
      if (!retry) {
        return { data: { success: false, message: 'Preview unavailable' } }
      }
      return { data: { success: true, data: { inherited_version: 'v1' } } }
    })
    const post = vi
      .spyOn(api, 'post')
      .mockResolvedValue({ data: { success: true } })
    const client = renderModelActions({ ...model, id: 0 })
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Add metadata' }))
    await user.type(screen.getByLabelText('Description'), 'Draft')
    expect(await screen.findByText('Preview unavailable')).toBeVisible()
    const save = screen.getByRole('button', { name: 'Create' })
    expect(save).toBeDisabled()
    retry = true
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('Vendor not identified')).toBeVisible()
    const vendor = screen.getByRole('combobox', { name: 'Model vendor' })
    await user.click(vendor)
    await user.click(screen.getByRole('option', { name: 'Acme' }))
    await user.type(screen.getByLabelText('Model Name *'), '-renamed')
    await waitFor(() => expect(save).toBeEnabled())
    expect(vendor).toHaveValue('Acme')
    await user.click(vendor)
    await user.click(screen.getByRole('option', { name: 'Automatic' }))
    expect(vendor).toHaveValue('Automatic')
    await user.click(save)
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
    expect(post.mock.calls[0][1]).toMatchObject({
      description: 'Draft',
      vendor_auto: true,
      vendor_id: 0,
    })
    client.clear()
  })

  it('creates a vendor once above a draft, keeping both forms after rejection and linking only on model save', async () => {
    const redirect = vi.fn()
    let refetchFailed = false
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/models/7' && refetchFailed) {
        throw Object.assign(new Error('Model unavailable'), {
          response: { status: 500 },
        })
      }
      return {
        data: {
          success: true,
          data: url === '/api/models/7' ? model : { items: [] },
        },
      }
    })
    let finish!: () => void
    const pending = new Promise<void>((resolve) => {
      finish = resolve
    })
    const post = vi
      .spyOn(api, 'post')
      .mockResolvedValueOnce({
        data: { success: false, message: 'Cannot create vendor' },
      })
      .mockImplementation(async () => {
        await pending
        refetchFailed = true
        return { data: { success: true, data: { id: 8, name: 'Acme' } } }
      })
    const put = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true } })
    const client = renderModelActions(model, 100, redirect)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Edit' }))
    await user.type(await screen.findByLabelText('Description'), ' draft')
    const create = screen.getByRole('button', { name: 'Create Vendor' })
    await user.click(create)
    await user.keyboard('{Escape}')
    expect(screen.getByLabelText('Description')).toHaveValue('Original draft')
    await user.click(create)
    const dialog = within(
      await screen.findByRole('dialog', { name: 'Create Vendor' })
    )
    expect(
      dialog.getByText(
        /added to the directory immediately\. Submit the model form/
      )
    ).toBeVisible()
    const name = dialog.getByLabelText('Vendor Name *')
    await user.type(name, 'Acme')
    const submit = dialog.getByRole('button', { name: 'Create' })
    await user.click(submit)
    expect(await dialog.findByText('Cannot create vendor')).toBeVisible()
    expect(name).toHaveValue('Acme')
    await user.dblClick(submit)
    expect(submit).toBeDisabled()
    expect(post).toHaveBeenCalledTimes(2)
    expect(put).not.toHaveBeenCalled()
    finish()
    const vendor = await screen.findByRole('combobox', { name: 'Model vendor' })
    expect(vendor).toHaveValue('Acme')
    expect(client.getQueryState(modelsQueryKeys.detail(7))?.status).toBe(
      'error'
    )
    expect(redirect).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Description')).toHaveValue('Original draft')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(put).toHaveBeenCalledTimes(1))
    expect(put.mock.calls[0][1]).toMatchObject({
      vendor_id: 8,
      vendor_auto: false,
    })
    client.clear()
  })

  it('offers the existing directory record for a duplicate name without creating another vendor', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (url) => ({
      data: {
        success: true,
        data:
          url === '/api/models/7'
            ? model
            : { items: [{ id: 9, name: 'Acme' }] },
      },
    }))
    const post = vi.spyOn(api, 'post').mockRejectedValue(
      new AxiosError('Duplicate', '400', undefined, undefined, {
        status: 400,
        data: {
          code: 'VENDOR_DUPLICATE',
          message: 'vendor name already exists',
          data: { existing_vendor_id: 9 },
        },
      } as never)
    )
    const client = renderModelActions()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Edit' }))
    await user.click(
      await screen.findByRole('button', { name: 'Create Vendor' })
    )
    const dialog = within(
      await screen.findByRole('dialog', { name: 'Create Vendor' })
    )
    await user.type(dialog.getByLabelText('Vendor Name *'), ' acme ')
    await user.click(dialog.getByRole('button', { name: 'Create' }))
    await user.click(
      await dialog.findByRole('button', { name: 'Use existing vendor' })
    )
    expect(
      await screen.findByRole('combobox', { name: 'Model vendor' })
    ).toHaveValue('Acme')
    expect(post).toHaveBeenCalledTimes(1)
    client.clear()
  })

  it('distinguishes a pending vendor list from an empty directory and does not claim icon inheritance', async () => {
    let finish!: () => void
    const pending = new Promise<void>((resolve) => {
      finish = resolve
    })
    vi.spyOn(api, 'get').mockImplementation(async () => {
      await pending
      return {
        data: {
          success: true,
          data: { items: [], total: 0, inherited_version: 'v1' },
        },
      }
    })
    const client = renderModelActions({ ...model, id: 0 })
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Add metadata' }))
    const field = await screen.findByRole('combobox', { name: 'Model vendor' })
    expect(screen.getByText('Loading vendors…')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Create' })).toBeDisabled()
    finish()
    expect(
      await screen.findByText('The vendor directory is empty.')
    ).toBeVisible()
    expect(field).toBeEnabled()
    expect(screen.getByText('Default placeholder')).toBeVisible()
    expect(screen.queryByText(/Inherited from/)).not.toBeInTheDocument()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Create' })).toBeEnabled()
    )
    client.clear()
  })

  it('retries an incomplete vendor list and resolves the assigned icon from a later page without losing the draft', async () => {
    let retry = false
    vi.spyOn(api, 'get').mockImplementation(
      async (url, config?: ApiRequestConfig) => {
        if (url === '/api/models/7') {
          return { data: { success: true, data: model } }
        }
        const page = config?.params?.p ?? 1
        if (page === 2 && !retry) {
          return {
            data: { success: false, message: 'Vendor list unavailable' },
          }
        }
        const vendor =
          page === 1
            ? { id: 4, name: 'No icon' }
            : { id: 3, name: 'Assigned', icon: 'Gemini.Color' }
        return {
          data: {
            success: true,
            data: { page, page_size: 1, total: 2, items: [vendor] },
          },
        }
      }
    )
    const client = renderModelActions()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Edit' }))
    const field = await screen.findByRole('combobox', { name: 'Model vendor' })
    expect(await screen.findByText('Vendor list unavailable')).toBeVisible()
    expect(field).toBeEnabled()
    const description = screen.getByLabelText('Description')
    await user.type(description, ' draft')
    retry = true
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('Inherited from Assigned')).toBeVisible()
    expect(field).toHaveValue('Assigned')
    expect(description).toHaveValue('Original draft')
    await user.click(field)
    await user.click(await screen.findByRole('option', { name: 'No icon' }))
    expect(screen.getByText('Default placeholder')).toBeVisible()
    expect(screen.queryByText(/Inherited from/)).not.toBeInTheDocument()
    await user.click(field)
    await user.click(await screen.findByRole('option', { name: 'No vendor' }))
    expect(field).toHaveValue('No vendor')
    expect(field).toBeEnabled()
    client.clear()
  })

  it('keeps an unresolved vendor until explicitly cleared even with an empty directory', async () => {
    vi.spyOn(api, 'get').mockImplementation(async (url) => ({
      data: {
        success: true,
        data: url === '/api/models/7' ? model : { items: [], total: 0 },
      },
    }))
    const put = vi
      .spyOn(api, 'put')
      .mockResolvedValueOnce({
        data: { success: false, message: 'vendor does not exist' },
      })
      .mockResolvedValueOnce({ data: { success: true } })
    const client = renderModelActions()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Edit' }))
    const field = await screen.findByRole('combobox', { name: 'Model vendor' })
    expect(field).toHaveValue('Vendor #3')
    const save = screen.getByRole('button', { name: 'Save' })
    await user.click(save)
    expect(await screen.findByText('vendor does not exist')).toBeVisible()
    expect(put.mock.calls[0][1]).toMatchObject({ vendor_id: 3 })
    expect(field).toBeEnabled()
    await user.click(field)
    await user.click(await screen.findByRole('option', { name: 'No vendor' }))
    expect(field).toHaveValue('No vendor')
    expect(field).toBeEnabled()
    await user.click(save)
    await waitFor(() => expect(put).toHaveBeenCalledTimes(2))
    expect(put.mock.calls[1][1]).toMatchObject({
      vendor_id: 0,
      vendor_auto: false,
    })
    client.clear()
  })

  it('waits for the latest model on reopen and keeps its version with the draft during a refresh', async () => {
    const current = {
      ...model,
      model_name: 'renamed-model',
      status: 0,
      record_version: 'hidden',
    }
    let resolveDetail!: (value: Awaited<ReturnType<typeof api.get>>) => void
    const detail = new Promise<Awaited<ReturnType<typeof api.get>>>(
      (resolve) => {
        resolveDetail = resolve
      }
    )
    vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/models/7') return detail
      return { data: { success: true, data: { items: [] } } }
    })
    const message =
      'This model was changed in another session. Reopen the form and try again.'
    const error = new AxiosError('Conflict')
    error.response = {
      data: { success: false, code: 'MODEL_CONFLICT', message },
      status: 409,
      statusText: 'Conflict',
      headers: {},
      config: { headers: {} },
    } as typeof error.response
    const put = vi.spyOn(api, 'put').mockRejectedValueOnce(error)
    const client = renderModelActions()
    const key = modelsQueryKeys.detail(model.id)
    client.setQueryDefaults(key, { staleTime: Infinity })
    client.setQueryData(key, { ...model, record_version: 'visible' })
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Edit' }))
    const save = screen.getByRole('button', { name: 'Save' })
    expect(save).toBeDisabled()
    expect(screen.queryByLabelText('Description')).not.toBeInTheDocument()
    await act(async () =>
      resolveDetail({ data: { success: true, data: current } })
    )
    const description = await screen.findByLabelText('Description')
    expect(screen.getByRole('dialog', { name: 'renamed-model' })).toBeVisible()
    expect(screen.queryByText(/Renaming metadata/)).not.toBeInTheDocument()
    expect(
      screen.getByRole('switch', { name: 'Model square visibility' })
    ).not.toBeChecked()
    await user.clear(description)
    await user.type(description, 'Keep this draft')
    await act(async () => {
      client.setQueryData(key, {
        ...model,
        description: 'Another edit',
        record_version: 'changed',
      })
    })
    await user.click(save)
    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    expect(description).toHaveValue('Keep this draft')
    expect(screen.getByRole('dialog', { name: 'renamed-model' })).toBeVisible()
    expect(put).toHaveBeenCalledWith(
      '/api/models/',
      expect.objectContaining({
        id: 7,
        description: 'Keep this draft',
        model_name: 'renamed-model',
        status: 0,
        record_version: 'hidden',
      }),
      { skipBusinessError: true, skipErrorHandler: true }
    )
    client.clear()
  })

  it.each([
    {
      name: 'business rejection',
      response: { success: false, message: 'Model name already exists' },
    },
    { name: 'HTTP rejection', response: null },
  ])(
    'shows the server reason for a $name and preserves the draft for retry',
    async ({ response }) => {
      useAuthStore
        .getState()
        .auth.setUser({ id: 2, username: 'admin', role: 10 })
      vi.spyOn(api, 'get').mockResolvedValue({
        data: { success: true, data: { items: [], inherited_version: 'v1' } },
      })
      const post = vi.spyOn(api, 'post')
      if (response) {
        post.mockResolvedValueOnce({ data: response })
      } else {
        const error = new AxiosError('Request failed with status code 409')
        error.response = {
          data: { message: 'Model name already exists' },
          status: 409,
          statusText: 'Conflict',
          headers: {},
          config: { headers: {} },
        } as typeof error.response
        post.mockRejectedValueOnce(error)
      }
      let finish!: () => void
      const pending = new Promise<void>((resolve) => {
        finish = resolve
      })
      post.mockImplementationOnce(async () => {
        await pending
        return { data: { success: true } }
      })
      const close = vi.fn()
      const fallbackError = vi.fn()
      const client = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false, onError: fallbackError },
        },
      })
      render(
        <QueryClientProvider client={client}>
          <ModelMutateDrawer open onOpenChange={close} />
        </QueryClientProvider>
      )
      const user = userEvent.setup()
      await user.type(screen.getByLabelText('Model Name *'), 'duplicate-model')
      await user.type(screen.getByLabelText('Description'), 'Keep this draft')
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Create' })).toBeEnabled()
      )
      await user.click(screen.getByRole('button', { name: 'Create' }))
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Model name already exists'
      )
      expect(fallbackError).not.toHaveBeenCalled()
      expect(close).not.toHaveBeenCalled()
      expect(screen.getByLabelText('Model Name *')).toHaveValue(
        'duplicate-model'
      )
      expect(screen.getByLabelText('Description')).toHaveValue(
        'Keep this draft'
      )
      await user.clear(screen.getByLabelText('Model Name *'))
      await user.type(screen.getByLabelText('Model Name *'), 'unique-model')
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Create' })).toBeEnabled()
      )
      await user.click(screen.getByRole('button', { name: 'Create' }))
      await waitFor(() =>
        expect(
          screen.getByLabelText('Description').closest('form')
        ).toHaveAttribute('inert')
      )
      finish()
      await waitFor(() => expect(close).toHaveBeenCalledWith(false))
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(post).toHaveBeenLastCalledWith(
        '/api/models/',
        expect.objectContaining({
          model_name: 'unique-model',
          description: 'Keep this draft',
        }),
        { skipBusinessError: true, skipErrorHandler: true }
      )
      client.clear()
    }
  )

  it.each([undefined, 0])(
    'does not copy a vendor to the next model when its vendor_id is %s',
    async (vendorId) => {
      const second = {
        ...model,
        id: 8,
        model_name: 'unassigned-model',
        vendor_id: vendorId,
      }
      let resolveDetail!: (value: Awaited<ReturnType<typeof api.get>>) => void
      const detail = new Promise<Awaited<ReturnType<typeof api.get>>>(
        (resolve) => {
          resolveDetail = resolve
        }
      )
      const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
        if (url === '/api/models/7') {
          return { data: { success: true, data: model } }
        }
        if (url === '/api/models/8') return detail
        if (url === '/api/vendors/') {
          return {
            data: {
              success: true,
              data: {
                items: [{ id: 3, name: 'Existing vendor' }],
              },
            },
          }
        }
        throw new Error(`Unexpected GET ${url}`)
      })
      const put = vi
        .spyOn(api, 'put')
        .mockResolvedValue({ data: { success: true } })
      const client = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      })
      const close = vi.fn()
      const tree = (currentRow: Model, open: boolean) => (
        <QueryClientProvider client={client}>
          <ModelMutateDrawer
            open={open}
            currentRow={currentRow}
            onOpenChange={close}
          />
        </QueryClientProvider>
      )
      const view = render(tree(model, true))
      await waitFor(() =>
        expect(
          screen.getByRole('combobox', { name: 'Model vendor' })
        ).toHaveValue('Existing vendor')
      )
      fireEvent.click(screen.getAllByRole('button', { name: 'Close' })[0])
      expect(close).toHaveBeenCalledWith(false)
      view.rerender(tree(model, false))
      await waitFor(() =>
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      )
      view.rerender(tree(second, true))
      await waitFor(() => expect(get).toHaveBeenCalledWith('/api/models/8'))
      expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
      await act(async () =>
        resolveDetail({ data: { success: true, data: second } })
      )
      await waitFor(() =>
        expect(screen.getByLabelText('Model Name *')).toHaveValue(
          'unassigned-model'
        )
      )
      expect(
        screen.getByRole('combobox', { name: 'Model vendor' })
      ).toHaveValue('No vendor')
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
      await waitFor(() =>
        expect(put).toHaveBeenCalledWith(
          '/api/models/',
          expect.objectContaining({ id: 8, vendor_id: 0, vendor_auto: false }),
          { skipBusinessError: true, skipErrorHandler: true }
        )
      )
      view.unmount()
      client.clear()
    }
  )

  it('allows an administrator to save metadata without loading or changing system pricing', async () => {
    useAuthStore.getState().auth.setUser({ id: 2, username: 'admin', role: 10 })
    const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/models/7') {
        return { data: { success: true, data: model } }
      }
      if (url === '/api/vendors/') {
        return {
          data: {
            success: true,
            data: {
              items: [
                { id: 3, name: 'Existing vendor', icon: 'Gemini.Color' },
                { id: 4, name: 'Another vendor', icon: 'Gemini.Color' },
              ],
            },
          },
        }
      }
      return { data: { success: false, message: 'Root only' } }
    })
    const put = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true, data: model } })
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    render(
      <QueryClientProvider client={client}>
        <ModelsProvider>
          <ModelMutateDrawer open onOpenChange={() => {}} currentRow={model} />
        </ModelsProvider>
      </QueryClientProvider>
    )
    const description = await screen.findByLabelText('Description')
    await waitFor(() => expect(description).toHaveValue('Original'))
    expect(screen.getByRole('combobox', { name: 'Model vendor' })).toHaveValue(
      'Existing vendor'
    )
    const user = userEvent.setup()
    expect(screen.getByText('Gemini.Color')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Custom model icon' }))
    const icon = screen.getByRole('combobox', { name: 'Icon' })
    await user.type(icon, 'Claude.Avatar')
    await user.keyboard('{Escape}')
    expect(screen.getByText('Claude.Avatar')).toBeVisible()
    await user.click(
      screen.getByRole('button', { name: 'Inherit vendor icon' })
    )
    expect(
      screen.queryByRole('combobox', { name: 'Icon' })
    ).not.toBeInTheDocument()
    expect(screen.getByText('Gemini.Color')).toBeVisible()
    const vendorInput = screen.getByRole('combobox', { name: 'Model vendor' })
    await user.click(vendorInput)
    await user.type(vendorInput, 'Another')
    await user.click(screen.getByRole('option', { name: 'Another vendor' }))
    expect(vendorInput).toHaveValue('Another vendor')
    await user.clear(description)
    await user.type(description, 'Updated metadata')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(put).toHaveBeenCalled())
    expect(
      get.mock.calls.some(([url]) => String(url).startsWith('/api/option'))
    ).toBe(false)
    expect(put.mock.calls.every(([url]) => url === '/api/models/')).toBe(true)
    expect(put.mock.calls[0][1]).toMatchObject({
      description: 'Updated metadata',
      icon: '',
      model_name: 'example-model',
      vendor_id: 4,
      vendor_auto: false,
      endpoints: '',
    })
  })
  it('keeps metadata drafts while saving pricing independently and preserves the price draft across tabs', async () => {
    useAuthStore.getState().auth.setUser({ id: 1, username: 'root', role: 100 })
    let version = 'v1'
    let storedPrice = 1.5
    const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
      if (url === '/api/models/7') {
        return { data: { success: true, data: model } }
      }
      if (url === '/api/vendors/') {
        return {
          data: {
            success: true,
            data: {
              items: [{ id: 3, name: 'Existing vendor', icon: 'Gemini.Color' }],
            },
          },
        }
      }
      if (url === '/api/option/model_pricing') {
        return {
          data: {
            success: true,
            data: {
              entries: [
                {
                  model_name: model.model_name,
                  version,
                  configured: fixedPricing(storedPrice),
                  effective: fixedPricing(storedPrice),
                },
              ],
              options: pricingOptions({
                BillingMode: '{"example-model":"tiered_expr"}',
                BillingExpr: JSON.stringify({
                  'example-model': 'tier("request", fixed(1.5))',
                }),
              }),
              empty_version: 'empty',
            },
          },
        }
      }
      return { data: { success: true, data: [], vendors: [] } }
    })
    const put = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true, data: model } })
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
    render(
      <QueryClientProvider client={client}>
        <ModelsProvider>
          <ModelMutateDrawer open onOpenChange={() => {}} currentRow={model} />
        </ModelsProvider>
      </QueryClientProvider>
    )
    const description = await screen.findByLabelText('Description')
    await waitFor(() => expect(description).toHaveValue('Original'))
    const user = userEvent.setup()
    await user.clear(description)
    await user.type(description, 'Unsaved metadata draft')
    await user.click(screen.getByRole('tab', { name: 'Pricing' }))
    const price = await screen.findByRole('textbox', {
      name: 'Price per request',
    })
    await waitFor(() => expect(price).toHaveValue('1.5'))
    await user.clear(price)
    await user.type(price, '0')
    await user.click(screen.getByRole('tab', { name: 'Model metadata' }))
    expect(screen.getByLabelText('Description')).toHaveValue(
      'Unsaved metadata draft'
    )
    await user.click(screen.getByRole('tab', { name: 'Pricing' }))
    expect(
      screen.getByRole('textbox', { name: 'Price per request' })
    ).toHaveValue('0')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith('/api/option/model_pricing', {
        changes: [
          {
            model_name: 'example-model',
            expected_version: 'v1',
            pricing: fixedPricing(0),
            reset: false,
          },
        ],
      })
    )
    version = 'v2'
    storedPrice = 2
    await user.click(
      await screen.findByRole('button', { name: 'Reload pricing' })
    )
    await waitFor(() =>
      expect(
        screen.getByRole('textbox', { name: 'Price per request' })
      ).toHaveValue('2')
    )
    await user.clear(screen.getByRole('textbox', { name: 'Price per request' }))
    await user.type(
      screen.getByRole('textbox', { name: 'Price per request' }),
      '0'
    )
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(patch).toHaveBeenLastCalledWith('/api/option/model_pricing', {
        changes: [
          {
            model_name: 'example-model',
            expected_version: 'v2',
            pricing: fixedPricing(0),
            reset: false,
          },
        ],
      })
    )
    expect(put).not.toHaveBeenCalled()
    expect(
      get.mock.calls.some(([url]) => url === '/api/option/model_pricing')
    ).toBe(true)
    await user.click(screen.getByRole('tab', { name: 'Model metadata' }))
    expect(screen.getByLabelText('Description')).toHaveValue(
      'Unsaved metadata draft'
    )
    client.clear()
  })
})

it('rejects blank and overlong model names before saving, as the server does', async () => {
  const { modelFormSchema } = await import('../lib/model-form')
  const base = modelFormSchema.parse({ model_name: 'gpt', vendor_id: 0 })

  expect(
    modelFormSchema.safeParse({ ...base, model_name: '   ' }).success
  ).toBe(false)
  expect(
    modelFormSchema.safeParse({ ...base, model_name: 'm'.repeat(129) }).success
  ).toBe(false)
  expect(
    modelFormSchema.parse({ ...base, model_name: '  gpt  ' }).model_name
  ).toBe('gpt')
})

it('rejects a model icon or tags longer than the server stores', async () => {
  const { modelFormSchema } = await import('../lib/model-form')
  const base = modelFormSchema.parse({ model_name: 'gpt', vendor_id: 0 })

  expect(
    modelFormSchema.safeParse({ ...base, icon: 'ж'.repeat(128) }).success
  ).toBe(true)
  expect(
    modelFormSchema.safeParse({ ...base, icon: 'i'.repeat(129) }).success
  ).toBe(false)
  // Tags are stored joined by commas, so the separators count too.
  const tags = Array.from({ length: 128 }, () => 'ж')
  expect(modelFormSchema.safeParse({ ...base, tags }).success).toBe(true)
  expect(
    modelFormSchema.safeParse({ ...base, tags: [...tags, 'x'] }).success
  ).toBe(false)
})

it('rejects a blank or overlong vendor name and icon, as the server does', async () => {
  const { vendorFormSchema } = await import('../lib/model-form')

  expect(vendorFormSchema.safeParse({ name: '   ' }).success).toBe(false)
  expect(vendorFormSchema.safeParse({ name: 'v'.repeat(129) }).success).toBe(
    false
  )
  expect(
    vendorFormSchema.safeParse({ name: 'Acme', icon: 'i'.repeat(129) }).success
  ).toBe(false)
  expect(vendorFormSchema.parse({ name: '  Acme  ' }).name).toBe('Acme')
})

it('accepts 128 Unicode characters for a model and rejects the 129th', async () => {
  const { modelFormSchema } = await import('../lib/model-form')
  const name = '🚀'.repeat(128)
  expect(
    modelFormSchema.safeParse({ model_name: name, vendor_id: 0 }).success
  ).toBe(true)
  expect(
    modelFormSchema.safeParse({ model_name: `${name}x`, vendor_id: 0 }).success
  ).toBe(false)
})

it('preserves a prefill group draft on Escape until discard is confirmed', async () => {
  const onClose = vi.fn()
  const user = userEvent.setup()
  const client = new QueryClient()
  render(
    <QueryClientProvider client={client}>
      <PrefillGroupFormDrawer open onClose={onClose} currentGroup={null} />
    </QueryClientProvider>
  )
  const name = await screen.findByRole('textbox', { name: 'Group Name' })
  const items = screen.getByRole('textbox', { name: 'Items' })
  await user.click(items)
  await user.paste('model-draft')
  await user.keyboard('{Escape}')
  expect(onClose).not.toHaveBeenCalled()
  await user.click(await screen.findByRole('button', { name: 'Stay' }))
  expect(screen.getByText('model-draft')).toBeVisible()
  await user.type(name, 'Local draft')
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  await user.click(
    await screen.findByRole('button', { name: 'Discard changes' })
  )
  expect(onClose).toHaveBeenCalledTimes(1)
  client.clear()
})

it('locks the prefill draft while saving and unlocks it after a failed request', async () => {
  let finish!: () => void
  const put = vi.spyOn(api, 'put').mockImplementationOnce(async () => {
    await new Promise<void>((resolve) => {
      finish = resolve
    })
    return { data: { success: false } }
  })
  const onClose = vi.fn()
  const user = userEvent.setup()
  const client = new QueryClient()
  render(
    <QueryClientProvider client={client}>
      <PrefillGroupFormDrawer
        open
        currentGroup={{ id: 1, name: 'Saved', type: 'tag', items: ['one'] }}
        onClose={onClose}
      />
    </QueryClientProvider>
  )
  const name = await screen.findByRole('textbox', { name: 'Group Name' })
  await user.clear(name)
  await user.type(name, 'Draft')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(put).toHaveBeenCalledTimes(1))
  expect(name.closest('form')).toHaveAttribute('inert')
  await user.keyboard('{Escape}')
  expect(onClose).not.toHaveBeenCalled()
  await act(async () => finish())
  expect(name.closest('form')).not.toHaveAttribute('inert')
  expect(name).toHaveValue('Draft')
  await user.type(name, ' retry')
  put.mockResolvedValueOnce({ data: { success: true } })
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  expect(put).toHaveBeenLastCalledWith(
    '/api/prefill_group',
    expect.objectContaining({ name: 'Draft retry' })
  )
  client.clear()
})

it('preserves legacy spaces in an unchanged prefill name and removes them on an intentional rename', async () => {
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const client = new QueryClient()
  const user = userEvent.setup()
  render(
    <QueryClientProvider client={client}>
      <PrefillGroupFormDrawer
        open
        currentGroup={{
          id: 2,
          name: ' Main',
          description: ' old ',
          type: 'tag',
          items: ['one'],
        }}
        onClose={vi.fn()}
      />
    </QueryClientProvider>
  )
  const name = await screen.findByRole('textbox', { name: 'Group Name' })
  expect(name).toHaveValue(' Main')
  const description = screen.getByRole('textbox', { name: 'Description' })
  await user.clear(description)
  await user.type(description, 'old')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(put).toHaveBeenLastCalledWith(
      '/api/prefill_group',
      expect.objectContaining({ name: ' Main', description: 'old' })
    )
  )
  await user.clear(name)
  await user.type(name, 'Main')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(put).toHaveBeenLastCalledWith(
      '/api/prefill_group',
      expect.objectContaining({ name: 'Main', description: 'old' })
    )
  )
  client.clear()
})

it('validates prefill group names and descriptions after trimming', async () => {
  const { getPrefillGroupFormSchema } = await import('../types')
  const prefillGroupFormSchema = getPrefillGroupFormSchema()
  const group = {
    name: '😃'.repeat(64),
    type: 'model',
    description: 'я'.repeat(255),
    items: ['model'],
  }
  expect(
    prefillGroupFormSchema.parse({ ...group, name: ` ${group.name} ` })
  ).toEqual(group)
  for (const patch of [
    { name: '   ' },
    { name: `${group.name}a` },
    { description: `${group.description}b` },
  ]) {
    expect(
      prefillGroupFormSchema.safeParse({ ...group, ...patch }).success
    ).toBe(false)
  }
  const legacy = {
    ...group,
    name: `${group.name}a`,
    description: `${group.description}b`,
  }
  const edit = getPrefillGroupFormSchema(legacy)
  expect(edit.safeParse({ ...legacy, items: ['changed'] }).success).toBe(true)
  const blank = { ...group, name: ' ' }
  const editBlank = getPrefillGroupFormSchema(blank)
  expect(editBlank.parse({ ...blank, items: ['new'] }).name).toBe(' ')
  expect(editBlank.safeParse({ ...blank, name: '  ' }).success).toBe(false)
  expect(
    prefillGroupFormSchema.safeParse({ ...group, name: '\u0085' }).success
  ).toBe(false)
  expect(edit.safeParse({ ...legacy, name: `${group.name}c` }).success).toBe(
    false
  )
  const spaced = { ...group, name: ' Main', description: ' legacy ' }
  const editSpaced = getPrefillGroupFormSchema(spaced)
  expect(editSpaced.parse(spaced)).toEqual(spaced)
  const trimmed = { ...spaced, name: 'Main', description: 'legacy' }
  expect(editSpaced.parse(trimmed)).toEqual(trimmed)
})
