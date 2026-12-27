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
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Toaster } from 'sonner'
import { afterEach, expect, test, vi } from 'vitest'

import { PageFooterProvider } from '@/components/layout/components/page-footer'
import {
  MODEL_PRICING_ISSUES_QUERY_KEY,
  type ModelPricingIssue,
} from '@/features/system-settings/models/pricing-issues'
import { PHONE_LAYOUT_QUERY } from '@/hooks/use-mobile'
import { api } from '@/lib/api'

import { PluginsTable } from '../components/plugins-table'
import { COMMUNITY_MARKETPLACE_INDEX_URL } from '../lib/marketplace'
import type { TaskPluginListItem } from '../types'

vi.mock('@/lib/lobe-icon', () => ({ getLobeIcon: () => null }))

const clients: QueryClient[] = []
afterEach(() => {
  for (const client of clients) client.clear()
  clients.length = 0
  localStorage.removeItem('task-plugins-view-mode')
})

function renderPlugins(
  enabled: boolean,
  view: 'card' | 'table' = 'card',
  source: TaskPluginListItem['source'] = 'override',
  overrides?: Partial<TaskPluginListItem>,
  searchFixture?: { footer: HTMLDivElement }
) {
  localStorage.setItem('task-plugins-view-mode', view)
  const item: TaskPluginListItem = {
    meta: {
      key: 'example',
      name: 'Example',
      version: '1.0.0',
      apiVersion: 1,
      author: { name: 'Example' },
      models: [],
      fetchMode: 'per_task',
    },
    source,
    enabled,
    active: true,
    source_hash: '',
    remark: '',
    runtime_status: enabled ? 'registered' : 'disabled',
    channel_count: 0,
    in_flight_count: 0,
    ...overrides,
  }
  if (source === 'override_over_factory') {
    item.factory_meta = { ...item.meta, version: '0.9.0' }
  }
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity },
      mutations: { retry: false },
    },
  })
  clients.push(client)
  const items = [item]
  if (searchFixture) {
    items.push({
      ...item,
      meta: { ...item.meta, key: 'other', name: 'Other' },
    })
  }
  client.setQueryData(['task-plugins'], items)
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: [{ ...item, enabled: !enabled }] },
  })
  render(
    <QueryClientProvider client={client}>
      <PageFooterProvider container={searchFixture?.footer ?? null}>
        <PluginsTable
          onKindChange={() => undefined}
          onDetails={() => undefined}
          onUpload={() => undefined}
        />
      </PageFooterProvider>
    </QueryClientProvider>
  )
  return screen.getAllByRole('switch', { name: 'Enable plugin example' })[0]
}

test('a saved table on a phone keeps plugin sorting and one active control per entry', () => {
  const matchMedia = window.matchMedia.bind(window)
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...matchMedia(query),
    matches: query === PHONE_LAYOUT_QUERY,
  }))
  const toggle = renderPlugins(true, 'table')
  const table = screen.getByRole('table')
  expect(table).toHaveClass('table-records')
  expect(toggle.closest('td')).toHaveAttribute('data-label', 'Enabled')
  expect(
    screen.getAllByRole('switch', { name: 'Enable plugin example' })
  ).toHaveLength(1)
  for (const name of ['Plugin', 'Active version']) {
    expect(
      within(table).getByRole('button', { name }).closest('th')
    ).toHaveAttribute('data-record-sortable')
  }
})

test.each(['card', 'table'] as const)(
  '%s search filters installed plugins and counts matching rows',
  async (view) => {
    const user = userEvent.setup()
    const footer = document.createElement('div')
    renderPlugins(true, view, 'override', undefined, { footer })
    const search = screen.getByPlaceholderText('Search plugins')
    const page = within(footer).getByRole('navigation', { name: 'Page' })
    const example = { name: 'Enable plugin example' }
    const other = { name: 'Enable plugin other' }
    expect(screen.getAllByRole('switch', other).length).toBeGreaterThan(0)
    await user.type(search, 'EXAM')
    await waitFor(() =>
      expect(screen.queryAllByRole('switch', other)).toHaveLength(0)
    )
    expect(screen.getAllByRole('switch', example).length).toBeGreaterThan(0)
    expect(page).toHaveTextContent(/^1Rows per page/)
    await user.type(search, 'NO-MATCH')
    await waitFor(() =>
      expect(screen.queryAllByRole('switch', example)).toHaveLength(0)
    )
    await user.click(screen.getByRole('button', { name: 'Reset' }))
    expect(search).toHaveValue('')
    expect(screen.getAllByRole('switch', example).length).toBeGreaterThan(0)
    expect(screen.getAllByRole('switch', other).length).toBeGreaterThan(0)
    expect(page).toHaveTextContent(/^2Rows per page/)
  }
)

test.each([
  ['card', true],
  ['card', false],
  ['table', true],
  ['table', false],
] as const)(
  '%s view: changing enabled=%s requires confirmation and cancellation preserves status',
  async (view, enabled) => {
    const user = userEvent.setup()
    const post = vi
      .spyOn(api, 'post')
      .mockResolvedValue({ data: { success: true, data: null } })
    const toggle = renderPlugins(enabled, view)
    await user.click(toggle)
    expect(post).not.toHaveBeenCalled()
    expect(toggle).toHaveAttribute('aria-checked', String(enabled))
    const title = enabled ? 'Disable plugin?' : 'Enable plugin?'
    const dialog = await screen.findByRole('alertdialog', { name: title })
    expect(dialog).toHaveTextContent('Example')
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() =>
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    )
    expect(post).not.toHaveBeenCalled()
    expect(toggle).toHaveAttribute('aria-checked', String(enabled))
    await user.click(
      screen.getAllByRole('switch', { name: 'Enable plugin example' })[0]
    )
    await user.click(
      within(await screen.findByRole('alertdialog', { name: title })).getByRole(
        'button',
        { name: enabled ? 'Disable' : 'Enable' }
      )
    )
    await waitFor(() =>
      expect(post).toHaveBeenCalledExactlyOnceWith(
        '/api/plugin/task/example/status',
        { enabled: !enabled },
        expect.any(Object)
      )
    )
    await waitFor(() =>
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    )
    expect(
      screen.getAllByRole('switch', { name: 'Enable plugin example' })[0]
    ).toHaveAttribute('aria-checked', String(!enabled))
  }
)

test('keyboard toggle opens confirmation and Escape cancels without a request', async () => {
  const user = userEvent.setup()
  const post = vi.spyOn(api, 'post')
  const toggle = renderPlugins(true)
  act(() => toggle.focus())
  await user.keyboard(' ')
  await screen.findByRole('alertdialog', { name: 'Disable plugin?' })
  await user.keyboard('{Escape}')
  await waitFor(() =>
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  )
  expect(post).not.toHaveBeenCalled()
  expect(toggle).toHaveAttribute('aria-checked', 'true')
})

test('failed status request leaves confirmation available to retry and preserves the switch', async () => {
  const user = userEvent.setup()
  let finish!: (value: { data: { success: boolean; message: string } }) => void
  const post = vi.spyOn(api, 'post').mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  const toggle = renderPlugins(true)
  await user.click(toggle)
  const dialog = await screen.findByRole('alertdialog', {
    name: 'Disable plugin?',
  })
  const confirm = within(dialog).getByRole('button', { name: 'Disable' })
  await user.click(confirm)
  expect(confirm).toBeDisabled()
  expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeDisabled()
  expect(screen.getAllByRole('switch', { hidden: true })[0]).toHaveAttribute(
    'aria-checked',
    'true'
  )
  await user.click(confirm)
  expect(post).toHaveBeenCalledTimes(1)
  await act(async () =>
    finish({ data: { success: false, message: 'Status update failed' } })
  )
  await waitFor(() => expect(confirm).toBeEnabled())
  expect(toggle).toHaveAttribute('aria-checked', 'true')
  expect(dialog).toBeInTheDocument()
})

test('confirmed disable blocked by usage opens the existing cascade confirmation', async () => {
  const user = userEvent.setup()
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValueOnce({
      data: {
        success: false,
        message: 'Plugin in use',
        data: {
          channels: [{ id: 7, name: 'Video channel' }],
          in_flight_count: 1,
        },
      },
    })
    .mockResolvedValueOnce({ data: { success: true, data: null } })
  await user.click(renderPlugins(true))
  await user.click(
    within(
      await screen.findByRole('alertdialog', { name: 'Disable plugin?' })
    ).getByRole('button', { name: 'Disable' })
  )
  const usage = await screen.findByRole('alertdialog', {
    name: 'Plugin is still in use',
  })
  expect(
    screen.queryByRole('alertdialog', { name: 'Disable plugin?' })
  ).not.toBeInTheDocument()
  expect(usage).toHaveTextContent('Video channel')
  await user.click(
    within(usage).getByRole('button', { name: 'Cascade disable channels' })
  )
  await waitFor(() =>
    expect(post).toHaveBeenLastCalledWith(
      '/api/plugin/task/example/status',
      { enabled: false },
      expect.objectContaining({ params: { cascade: true } })
    )
  )
  await waitFor(() =>
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  )
})

test('usage dialog offers one cancel button and force operation posts force params', async () => {
  const user = userEvent.setup()
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValueOnce({
      data: {
        success: false,
        message: 'Plugin in use',
        data: {
          channels: [{ id: 7, name: 'Video channel' }],
          in_flight_count: 0,
        },
      },
    })
    .mockResolvedValueOnce({ data: { success: true, data: null } })
  await user.click(renderPlugins(true))
  await user.click(
    within(
      await screen.findByRole('alertdialog', { name: 'Disable plugin?' })
    ).getByRole('button', { name: 'Disable' })
  )
  const usage = await screen.findByRole('alertdialog', {
    name: 'Plugin is still in use',
  })
  expect(within(usage).getAllByRole('button', { name: 'Cancel' })).toHaveLength(
    1
  )
  await user.click(
    within(usage).getByRole('button', { name: 'Force operation' })
  )
  await waitFor(() =>
    expect(post).toHaveBeenLastCalledWith(
      '/api/plugin/task/example/status',
      { enabled: false },
      expect.objectContaining({ params: { cascade: true, force: true } })
    )
  )
})

test.each(['factory', 'override_over_factory'] as const)(
  '%s deletion protects the factory plugin while allowing custom version removal',
  async (source) => {
    const user = userEvent.setup()
    renderPlugins(true, 'table', source)
    await user.click(screen.getAllByRole('button', { name: 'Open menu' })[0])
    const remove = screen.getByRole('menuitem', {
      name: 'Delete active custom version',
    })
    if (source === 'factory') {
      expect(remove).toHaveAttribute('aria-disabled', 'true')
    } else {
      expect(remove).not.toHaveAttribute('aria-disabled', 'true')
      await user.click(remove)
      expect(
        await screen.findByRole('alertdialog', {
          name: 'Delete plugin version?',
        })
      ).toBeVisible()
    }
  }
)

function pricingIssue(
  modelName: string,
  reason: ModelPricingIssue['reason'] = 'unconfigured'
): ModelPricingIssue {
  return {
    model_name: modelName,
    plugin_key: 'example',
    plugin_name: 'Example',
    reason,
  }
}

test('switching a plugin on lists the models it cannot charge and refreshes the pricing count', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: {
        plugin_enabled: true,
        pricing_issues: [pricingIssue('example-v3')],
      },
    },
  })
  const toggle = renderPlugins(false, 'table')
  render(<Toaster />)
  const [client] = clients
  client.setQueryData(MODEL_PRICING_ISSUES_QUERY_KEY, [])

  await user.click(toggle)
  await user.click(
    within(
      await screen.findByRole('alertdialog', { name: 'Enable plugin?' })
    ).getByRole('button', { name: 'Enable' })
  )

  expect(await screen.findByText('Plugin enabled')).toBeVisible()
  expect(screen.getByText('example-v3: No price set')).toBeVisible()
  expect(
    client.getQueryState(MODEL_PRICING_ISSUES_QUERY_KEY)?.isInvalidated
  ).toBe(true)
})

test('deleting the active custom version lists what the version taking over cannot charge', async () => {
  const user = userEvent.setup()
  const remove = vi.spyOn(api, 'delete').mockResolvedValue({
    data: {
      success: true,
      data: { pricing_issues: [pricingIssue('example-old', 'stale')] },
    },
  })
  renderPlugins(true, 'table', 'override_over_factory')
  render(<Toaster />)

  await user.click(screen.getAllByRole('button', { name: 'Open menu' })[0])
  await user.click(
    screen.getByRole('menuitem', { name: 'Delete active custom version' })
  )
  await user.click(
    within(
      await screen.findByRole('alertdialog', { name: 'Delete plugin version?' })
    ).getByRole('button', { name: 'Delete' })
  )

  expect(remove).toHaveBeenCalledWith(
    '/api/plugin/task/example/versions/1.0.0',
    expect.any(Object)
  )
  expect(await screen.findByText('Plugin version deleted')).toBeVisible()
  expect(
    screen.getByText('example-old: The plugin no longer offers this model')
  ).toBeVisible()
})

test('a long pricing notice names five models and counts the rest', async () => {
  const user = userEvent.setup()
  const issues = Array.from({ length: 7 }, (_, index) =>
    pricingIssue(`example-m${index + 1}`)
  )
  vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: { pricing_issues: issues } },
  })
  const toggle = renderPlugins(false, 'table')
  render(<Toaster />)

  await user.click(toggle)
  await user.click(
    within(
      await screen.findByRole('alertdialog', { name: 'Enable plugin?' })
    ).getByRole('button', { name: 'Enable' })
  )

  expect(await screen.findByText('And 2 more models')).toBeVisible()
  expect(screen.getByText('example-m5: No price set')).toBeVisible()
  expect(screen.queryByText('example-m6: No price set')).not.toBeInTheDocument()
})

test.each([
  [true, 'Plugin'],
  [false, 'Task Plugin'],
] as const)(
  'table view: a plugin without channel types and provider=%s shows the %s channel type',
  (provider, label) => {
    renderPlugins(true, 'table', 'override', { provider })

    const row = screen.getByText('Example').closest('tr')
    if (!row) throw new Error('no table row for the plugin')
    expect(within(row).getByText(label, { exact: true })).toBeInTheDocument()
  }
)

test('table view: a request processing only plugin shows its tag instead of a channel type', () => {
  renderPlugins(true, 'table', 'override', {
    task: false,
    provider: false,
    transform: true,
  })

  const row = screen.getByText('Example').closest('tr')
  if (!row) throw new Error('no table row for the plugin')
  expect(within(row).getByText('Request processing')).toBeInTheDocument()
  expect(within(row).queryByText('Task Plugin')).toBeNull()
  expect(within(row).queryByText('Plugin', { exact: true })).toBeNull()
})

test.each(['card', 'table'] as const)(
  '%s view: a plugin whose code was taken down from community plugins shows the reason',
  (view) => {
    localStorage.setItem('task-plugins-view-mode', view)
    const digest = 'e'.repeat(64)
    const item: TaskPluginListItem = {
      meta: {
        key: 'alice_foo',
        name: 'Foo',
        version: '1.0.0',
        apiVersion: 1,
        author: { name: 'alice' },
        models: [],
        fetchMode: 'per_task',
      },
      source: 'override',
      enabled: true,
      active: true,
      source_hash: digest,
      remark: '',
      runtime_status: 'registered',
      channel_count: 0,
      in_flight_count: 0,
    }
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    })
    clients.push(client)
    client.setQueryData(
      ['task-plugins'],
      [
        item,
        {
          ...item,
          meta: { ...item.meta, key: 'bob_bar' },
          source_hash: 'f'.repeat(64),
        },
      ]
    )
    client.setQueryData(
      ['task-plugin-marketplace-sources'],
      [{ name: 'Community', index_url: COMMUNITY_MARKETPLACE_INDEX_URL }]
    )
    client.setQueryData(
      ['task-plugin-marketplace', COMMUNITY_MARKETPLACE_INDEX_URL],
      {
        indexVersion: 1,
        name: '',
        plugins: [],
        revoked: [
          {
            sha256: digest,
            reason: {
              en: 'It sends channel keys away',
              ru: 'Передаёт ключи каналов третьим лицам',
            },
          },
        ],
      }
    )
    render(
      <QueryClientProvider client={client}>
        <PluginsTable
          onKindChange={() => undefined}
          onDetails={() => undefined}
          onUpload={() => undefined}
        />
      </QueryClientProvider>
    )
    const warnings = screen.getAllByRole('alert')
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toHaveTextContent(
      'This version was taken down from community plugins. Reason: It sends channel keys away'
    )
  }
)
