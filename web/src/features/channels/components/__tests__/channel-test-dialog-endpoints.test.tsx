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
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect } from 'react'
import { toast } from 'sonner'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { PHONE_LAYOUT_QUERY } from '@/hooks/use-mobile'
import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import type { TaskPluginOption } from '../../api'
import { handleTestChannel } from '../../lib/channel-actions'
import { channelSchema, type Channel } from '../../types'
import { ChannelsProvider, useChannels } from '../channels-provider'
import { ChannelTestDialog } from '../dialogs/channel-test-dialog'

const originalAuth = useAuthStore.getState().auth
const pluginOptions: TaskPluginOption[] = [
  {
    key: 'relay-x',
    name: 'Relay X',
    models: ['model-a'],
    provider: true,
    relayPaths: ['/v1/responses', '/v1/messages'],
  },
]

function OpenDialog(props: { channel: Channel }) {
  const { setCurrentRow } = useChannels()
  useEffect(() => {
    setCurrentRow(props.channel)
  }, [props.channel, setCurrentRow])
  return <ChannelTestDialog open onOpenChange={() => {}} />
}

function channel(type: number, setting = '') {
  return channelSchema.parse({
    id: 9,
    name: 'Test channel',
    type,
    key: '',
    status: 1,
    created_time: 1,
    test_time: 0,
    response_time: 0,
    balance_updated_time: 0,
    models: 'model-a',
    setting,
  })
}

beforeEach(() => {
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
    throw new Error(`Unexpected GET ${url}`)
  })
})

afterEach(() => {
  cleanup()
  useAuthStore.setState({ auth: originalAuth })
  vi.restoreAllMocks()
})

async function endpointOptions() {
  const user = userEvent.setup()
  await user.click(
    await screen.findByRole('combobox', { name: 'Endpoint Type' })
  )
  return within(await screen.findByRole('listbox'))
    .getAllByRole('option')
    .map((option) => option.textContent)
}

test('a plugin channel offers only the endpoints its plugin relays', async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ChannelsProvider>
        <OpenDialog channel={channel(61, '{"task_plugin_key":"relay-x"}')} />
      </ChannelsProvider>
    </QueryClientProvider>
  )

  await vi.waitFor(() =>
    expect(api.get).toHaveBeenCalledWith('/api/task_plugin_options')
  )
  expect(await endpointOptions()).toEqual([
    'Auto detect (default)',
    'OpenAI Responses (/v1/responses)',
    'Anthropic (/v1/messages)',
  ])
})

test('a built-in channel offers every endpoint', async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ChannelsProvider>
        <OpenDialog channel={channel(1)} />
      </ChannelsProvider>
    </QueryClientProvider>
  )

  const options = await endpointOptions()
  expect(options).toHaveLength(9)
  expect(options).toContain('OpenAI (/v1/chat/completions)')
  expect(api.get).not.toHaveBeenCalledWith('/api/task_plugin_options')
})

test('sorting the test table reorders the models without moving the selection to another model', async () => {
  const user = userEvent.setup()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ChannelsProvider>
        <OpenDialog channel={{ ...channel(1), models: 'zeta,alpha' }} />
      </ChannelsProvider>
    </QueryClientProvider>
  )

  const table = within(await screen.findByRole('table'))
  await user.click(table.getByRole('checkbox', { name: 'Select model zeta' }))
  await user.click(table.getByRole('button', { name: 'Model' }))
  await user.click(await screen.findByRole('menuitem', { name: 'Asc' }))
  expect(table.getAllByRole('row')[1]).toHaveTextContent('alpha')
  expect(
    table.getByRole('checkbox', { name: 'Select model zeta' })
  ).toBeChecked()
  expect(
    table.getByRole('checkbox', { name: 'Select model alpha' })
  ).not.toBeChecked()
})

test('a long model identifier can wrap alongside its status and test action', async () => {
  const model = 'provider/very-long-unbroken-model-identifier-2026-12-01'
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ChannelsProvider>
        <OpenDialog channel={{ ...channel(1), models: model }} />
      </ChannelsProvider>
    </QueryClientProvider>
  )

  const row = await screen.findByRole('row', { name: new RegExp(model) })
  expect(within(row).getByText(model)).toHaveClass('wrap-anywhere')
  expect(within(row).getByText('Not tested')).toBeVisible()
  expect(
    within(row).getByRole('button', { name: 'Test Connection' })
  ).toBeEnabled()
})

test('a completed manual batch refreshes cached measurements even when a model failed', async () => {
  const user = userEvent.setup()
  const client = new QueryClient()
  const keys = [
    ['pricing'],
    ['perf-metrics', 'model-a'],
    ['perf-metrics-summary', 24, ['model-a']],
    ['dashboard-perf-metrics-summary', 24],
  ]
  for (const key of keys) client.setQueryData(key, { success: true })
  vi.mocked(api.get).mockResolvedValue({
    data: { success: false, message: 'Unavailable' },
  })
  render(
    <QueryClientProvider client={client}>
      <ChannelsProvider>
        <OpenDialog channel={{ ...channel(1), models: 'model-a,model-b' }} />
      </ChannelsProvider>
    </QueryClientProvider>
  )
  await user.click(
    await screen.findByRole('button', { name: /Test all .*models/i })
  )
  await waitFor(() => {
    for (const key of keys) {
      expect(client.getQueryState(key)?.isInvalidated).toBe(true)
    }
  })
})

const overload =
  'The model service is overloaded (HTTP {{status}}). Try again shortly.'

test('a phone shows the test result in the model cell and keeps the action beside it', async () => {
  const matchMedia = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...matchMedia(query),
    matches: query === PHONE_LAYOUT_QUERY,
  }))
  const user = userEvent.setup()
  vi.mocked(api.get).mockResolvedValue({
    data: { success: true, time: 0.125 },
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ChannelsProvider>
        <OpenDialog channel={channel(1)} />
      </ChannelsProvider>
    </QueryClientProvider>
  )

  const table = within(await screen.findByRole('table'))
  expect(table.getAllByRole('columnheader')).toHaveLength(3)
  const model = table.getByRole('cell', { name: /^model-a/ })
  expect(within(model).getByText('Not tested')).toBeVisible()
  await user.click(table.getByRole('button', { name: 'Test Connection' }))
  expect(await within(model).findByText('Success')).toBeVisible()
  expect(within(model).getByText(/125/)).toBeVisible()
})

test.each([
  [503, 'server_is_overloaded', 'server_is_overloaded'],
  [529, 'unknown_error', 'overloaded_error'],
] as const)(
  'shows a short HTTP %i overload notice and copies only the diagnostic code',
  async (status, errorCode, marker) => {
    const user = userEvent.setup()
    const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    const alert = vi.spyOn(toast, 'error')
    const details = `HTTP ${status} · ${marker}`
    const summary = overload.replace('{{status}}', String(status))
    vi.mocked(api.get).mockResolvedValue({
      data: {
        success: false,
        message_key: overload,
        message_params: { status },
        error_code: errorCode,
        data: { error: details },
        time: 0,
      },
    })
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ChannelsProvider>
          <OpenDialog channel={channel(1)} />
        </ChannelsProvider>
      </QueryClientProvider>
    )
    const check = await screen.findByRole('button', { name: 'Test Connection' })
    expect(screen.queryByRole('columnheader', { name: 'Result' })).toBeNull()
    await user.click(check)
    expect(await screen.findByText(summary)).toBeVisible()
    expect(screen.getByRole('columnheader', { name: 'Result' })).toBeVisible()
    expect(alert).toHaveBeenCalledTimes(1)
    expect(alert).toHaveBeenCalledWith(
      'Channel Test channel model model-a test failed',
      expect.objectContaining({ description: summary })
    )
    await user.click(screen.getByRole('button', { name: 'Details' }))
    const sheet = await screen.findByRole('dialog', { name: 'Details' })
    expect(within(sheet).getByText(details)).toBeVisible()
    await user.click(within(sheet).getByRole('button', { name: 'Copy' }))
    expect(copy).toHaveBeenCalledWith(details)
  }
)

test('a silent model check reports a pricing error to the dialog without a toast', async () => {
  const alert = vi.spyOn(toast, 'error')
  const complete = vi.fn()
  vi.mocked(api.get).mockResolvedValueOnce({
    data: {
      success: false,
      message: 'Missing price',
      error_code: 'model_price_error',
    },
  })
  await handleTestChannel(9, { silent: true }, complete)
  expect(alert).not.toHaveBeenCalled()
  expect(complete.mock.calls[0].slice(0, 4)).toEqual([
    false,
    undefined,
    'Missing price',
    'model_price_error',
  ])
})

test('reports a lost connection to the gateway separately from a provider error', async () => {
  const alert = vi.spyOn(toast, 'error')
  const complete = vi.fn()
  vi.mocked(api.get).mockRejectedValueOnce({
    isAxiosError: true,
    code: 'ERR_NETWORK',
  })
  await handleTestChannel(9, {}, complete)
  const message =
    'Cannot reach the server. Check your connection and try again.'
  expect(alert).toHaveBeenCalledWith(
    'Channel test failed',
    expect.objectContaining({ description: message })
  )
  expect(complete).toHaveBeenCalledWith(false, undefined, message)
})
