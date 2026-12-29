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
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect } from 'react'
import { toast } from 'sonner'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'
import { useSystemConfigStore } from '@/stores/system-config-store'

import type { TaskPluginOption } from '../../api'
import { channelSchema, type ChannelBalanceDetail } from '../../types'
import { BalanceCell } from '../channels-columns'
import { ChannelsProvider, useChannels } from '../channels-provider'
import { BalanceQueryDialog } from '../dialogs/balance-query-dialog'

const originalAuth = useAuthStore.getState().auth
const originalConfig = useSystemConfigStore.getState().config
let client: QueryClient
const pluginOptions: TaskPluginOption[] = [
  { key: 'with-balance', name: 'With balance', models: [], balance: true },
  { key: 'no-balance', name: 'No balance', models: [], balance: false },
]

function pluginChannel(
  pluginKey: string,
  balanceDetail?: ChannelBalanceDetail | null
) {
  return channelSchema.parse({
    id: 5,
    name: 'Plugin channel',
    type: 61,
    key: '',
    status: 1,
    created_time: 1,
    test_time: 0,
    response_time: 0,
    balance: 3,
    balance_updated_time: 1_762_000_000,
    setting: JSON.stringify({ task_plugin_key: pluginKey }),
    balance_detail: balanceDetail,
  })
}

function renderCell(channel: ReturnType<typeof pluginChannel>) {
  return render(
    <QueryClientProvider client={client}>
      <ChannelsProvider>
        <BalanceCell channel={channel} />
      </ChannelsProvider>
    </QueryClientProvider>
  )
}

beforeEach(() => {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  useAuthStore.setState({
    auth: {
      ...originalAuth,
      user: { id: 1, username: 'root', role: ROLE.SUPER_ADMIN },
    },
  })
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/task_plugin_options') {
      return { data: { success: true, data: pluginOptions } }
    }
    if (url === '/api/channel/update_balance/5') {
      return {
        data: {
          success: true,
          message: '',
          balance: 12,
          balance_detail: {
            amount: 88,
            currency: 'CNY',
            unlimited: false,
            windows: [],
          },
        },
      }
    }
    throw new Error(`Unexpected GET ${url}`)
  })
})

afterEach(() => {
  cleanup()
  client.clear()
  useAuthStore.setState({ auth: originalAuth })
  useSystemConfigStore.getState().setConfig(originalConfig)
  vi.restoreAllMocks()
})

test('one used unit and two remaining units are distinct in the row and its tooltip', async () => {
  useSystemConfigStore.getState().setConfig({
    currency: {
      ...originalConfig.currency,
      quotaPerUnit: 500_000,
      quotaDisplayType: 'USD',
    },
  })
  const user = userEvent.setup()
  renderCell({
    ...pluginChannel('with-balance'),
    used_quota: 1,
    balance: 0.000004,
  })
  expect(screen.getByText('$0.000002')).toBeVisible()
  await user.hover(await screen.findByText('$0.000004'))
  expect(
    await screen.findByText(/\$0\.000004$/, { selector: 'p' })
  ).toBeVisible()
})

test('small balances keep their own currency even when the wallet shows tokens', async () => {
  useSystemConfigStore.getState().setConfig({
    currency: { ...originalConfig.currency, quotaDisplayType: 'TOKENS' },
  })
  renderCell({
    ...pluginChannel('with-balance', {
      amount: 0.000004,
      currency: 'CNY',
      unlimited: false,
      windows: [],
    }),
    used_quota: 12,
  })
  expect(screen.getByText('12 Tokens')).toBeVisible()
  expect(await screen.findByText('CN¥0.000004')).toBeVisible()
})

test('a balance in another currency is shown in that currency, and a query reports it the same way', async () => {
  const success = vi.spyOn(toast, 'success')
  const user = userEvent.setup()
  renderCell(
    pluginChannel('with-balance', {
      amount: 42,
      currency: 'CNY',
      unlimited: false,
      windows: [],
    })
  )

  const badge = await screen.findByText('CN¥42')
  await user.click(badge)
  await waitFor(() =>
    expect(success).toHaveBeenCalledWith('Balance updated: CN¥88')
  )
})

test('an unlimited balance says so', async () => {
  renderCell(
    pluginChannel('with-balance', {
      amount: null,
      currency: 'USD',
      unlimited: true,
      windows: [],
    })
  )

  expect(await screen.findByText('Unlimited')).toBeInTheDocument()
})

test('a keyboard user can open the account dialog from the inline balance action', async () => {
  const user = userEvent.setup()
  vi.mocked(api.get).mockResolvedValueOnce({
    data: { success: true, upstream_status: 200, data: { plan_type: 'plus' } },
  })
  renderCell({ ...pluginChannel('with-balance'), type: 57 })

  const account = screen.getByRole('button', { name: 'Account Info' })
  expect(account).toHaveAttribute('aria-haspopup', 'dialog')
  expect(account).toHaveTextContent(/^Account$/)
  await user.tab()
  expect(account).toHaveFocus()
  await user.keyboard('{Enter}')
  expect(
    await screen.findByRole('dialog', { name: 'Codex Account & Usage' })
  ).toBeVisible()
  expect(api.get).toHaveBeenCalledExactlyOnceWith(
    '/api/channel/5/codex/usage',
    expect.anything()
  )
})

test('space refreshes a supported balance without opening an account dialog', async () => {
  const user = userEvent.setup()
  renderCell({ ...pluginChannel('with-balance'), type: 1 })

  const update = screen.getByRole('button')
  expect(update).not.toHaveAttribute('aria-haspopup')
  await user.tab()
  expect(update).toHaveFocus()
  await user.keyboard(' ')
  expect(api.get).toHaveBeenCalledExactlyOnceWith(
    '/api/channel/update_balance/5',
    expect.anything()
  )
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

test('a balance of limits only shows its fullest limit, and the hover lists every limit, the update time and the last error', async () => {
  const user = userEvent.setup()
  renderCell(
    pluginChannel('with-balance', {
      amount: null,
      currency: 'USD',
      unlimited: false,
      windows: [
        { name: '5-hour', used: 45, limit: 50, unit: 'requests' },
        { name: { en: 'Weekly', ru: 'Еженедельно' }, used: 10, limit: 100 },
      ],
      error: 'Upstream answered 429',
    })
  )

  const badge = (await screen.findByText('90% used')).parentElement
  expect(badge).toHaveClass('text-destructive')
  expect(badge?.querySelector('svg')).not.toBeNull()

  await user.hover(screen.getByText('90% used'))
  expect(await screen.findByText(/^5-hour: 45 \/ 50 requests$/)).toBeVisible()
  expect(screen.getByText(/^Weekly: 10 \/ 100$/)).toBeVisible()
  expect(screen.getByText(/^Last updated:/)).toBeVisible()
  expect(screen.getByText('Last error: Upstream answered 429')).toBeVisible()
  expect(screen.getByText('Click to update balance')).toBeVisible()
})

test('a plugin channel whose plugin cannot query a balance shows none and offers no query', async () => {
  const user = userEvent.setup()
  renderCell(pluginChannel('no-balance'))

  await waitFor(() =>
    expect(api.get).toHaveBeenCalledWith('/api/task_plugin_options')
  )
  const badge = await screen.findByText('-')
  await user.hover(badge)
  const tooltip = await waitFor(() => {
    const content = document.querySelector('[data-slot="tooltip-content"]')
    expect(content).not.toBeNull()
    return content
  })
  expect(tooltip).toHaveTextContent(/-$/)
  expect(tooltip).not.toHaveTextContent('Click to update balance')
  await user.click(badge)
  expect(api.get).not.toHaveBeenCalledWith('/api/channel/update_balance/5')
})

function BalanceProbe({ id }: { id: number }) {
  const { currentRow, setCurrentRow } = useChannels()
  useEffect(() => {
    setCurrentRow({
      ...pluginChannel('with-balance'),
      type: 1,
      id,
      name: `Channel ${id}`,
    })
  }, [id, setCurrentRow])
  return (
    <>
      <output>{currentRow?.name}</output>
      <BalanceQueryDialog open={id === 1} onOpenChange={vi.fn()} />
    </>
  )
}

test('a late balance response cannot switch the channel being edited', async () => {
  const user = userEvent.setup()
  let release!: () => void
  const pause = new Promise<void>((done) => {
    release = done
  })
  vi.mocked(api.get).mockImplementationOnce(async () => {
    await pause
    return { data: { success: true, balance: 17 } }
  })
  const view = (id: number) => (
    <QueryClientProvider client={client}>
      <ChannelsProvider>
        <BalanceProbe id={id} />
      </ChannelsProvider>
    </QueryClientProvider>
  )
  const { rerender } = render(view(1))
  await user.click(
    await screen.findByRole('button', { name: 'Update Balance' })
  )
  expect(api.get).toHaveBeenCalledWith(
    '/api/channel/update_balance/1',
    expect.anything()
  )
  rerender(view(2))
  expect(
    screen.getByText('Channel 2', { selector: 'output' })
  ).toBeInTheDocument()
  await act(async () => release())
  expect(
    screen.getByText('Channel 2', { selector: 'output' })
  ).toBeInTheDocument()
})

test.each([1, 57])(
  'does not offer an unsupported balance request on multi-key channel type %i',
  async (type) => {
    const user = userEvent.setup()
    const channel = pluginChannel('with-balance')
    renderCell({
      ...channel,
      type,
      channel_info: { ...channel.channel_info, is_multi_key: true },
    })
    const badge = await screen.findByText('-')
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    await user.hover(badge)
    expect(
      await screen.findByText(
        'Multi-key channels do not support balance queries'
      )
    ).toBeVisible()
    await user.click(badge)
    expect(api.get).not.toHaveBeenCalled()
  }
)
