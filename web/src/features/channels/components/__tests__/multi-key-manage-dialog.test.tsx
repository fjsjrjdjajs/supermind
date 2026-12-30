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
import i18next from 'i18next'
import { useEffect, useState } from 'react'
import { afterEach, expect, test, vi } from 'vitest'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { channelsQueryKeys } from '../../lib'
import { channelSchema, type Channel, type KeyStatus } from '../../types'
import { ChannelsProvider, useChannels } from '../channels-provider'
import { MultiKeyManageDialog } from '../dialogs/multi-key-manage-dialog'

afterEach(async () => {
  vi.restoreAllMocks()
  useAuthStore.getState().auth.reset()
  await i18next.changeLanguage('en')
})

const multiKeyChannel = {
  id: 7,
  type: 61,
  key: '',
  name: 'Account Live',
  status: 1,
  created_time: 1,
  test_time: 0,
  response_time: 0,
  balance_updated_time: 0,
  channel_info: {
    is_multi_key: true,
    multi_key_size: 2,
    multi_key_polling_index: 0,
    multi_key_mode: 'random',
  },
}

function keyStatusResponse(keys: KeyStatus[]) {
  const enabled = keys.filter((key) => key.status === 1).length
  return {
    data: {
      success: true,
      data: {
        keys,
        total: keys.length,
        page: 1,
        page_size: 10,
        total_pages: 1,
        enabled_count: enabled,
        manual_disabled_count: 0,
        auto_disabled_count: keys.length - enabled,
      },
    },
  }
}

function OpenDialog(props: { channel: Channel }) {
  const { setCurrentRow } = useChannels()
  useEffect(() => {
    setCurrentRow(props.channel)
  }, [props.channel, setCurrentRow])
  return <MultiKeyManageDialog open onOpenChange={() => {}} />
}

test('translates the disabled reasons the server writes and shows upstream text as written', async () => {
  i18next.addResourceBundle('ru', 'translation', {
    'Plugin credential needs a new login':
      'Учетные данные плагина требуют повторного входа',
  })
  await i18next.changeLanguage('ru')
  const upstream = 'upstream said {{bad}}'
  vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: {
        keys: [
          {
            index: 0,
            status: 3,
            disabled_time: 1,
            reason: 'Plugin credential needs a new login',
          },
          { index: 1, status: 3, disabled_time: 1, reason: upstream },
        ],
        total: 2,
        page: 1,
        page_size: 10,
        total_pages: 1,
        enabled_count: 0,
        manual_disabled_count: 0,
        auto_disabled_count: 2,
      },
    },
  })
  const channel = channelSchema.parse(multiKeyChannel)

  render(
    <QueryClientProvider client={new QueryClient()}>
      <ChannelsProvider>
        <OpenDialog channel={channel} />
      </ChannelsProvider>
    </QueryClientProvider>
  )

  expect(
    await screen.findByText('Учетные данные плагина требуют повторного входа')
  ).toBeInTheDocument()
  expect(screen.getByText(upstream)).toBeInTheDocument()
})

/** Opens Manage Keys from inside another dialog, as the channel drawer does. */
function ManageKeysInsideDialog(props: { channel: Channel }) {
  const { setCurrentRow } = useChannels()
  const [editOpen, setEditOpen] = useState(true)
  const [manageOpen, setManageOpen] = useState(false)
  useEffect(() => {
    setCurrentRow(props.channel)
  }, [props.channel, setCurrentRow])
  return (
    <Dialog open={editOpen} onOpenChange={setEditOpen} title='Edit Channel'>
      <Button onClick={() => setManageOpen(true)}>Manage Keys</Button>
      <MultiKeyManageDialog open={manageOpen} onOpenChange={setManageOpen} />
    </Dialog>
  )
}

test('after a key is deleted, Escape closes Manage Keys and not the dialog that opened it', async () => {
  useAuthStore
    .getState()
    .auth.setUser({ id: 1, username: 'root', role: ROLE.SUPER_ADMIN })
  const post = vi.spyOn(api, 'post')
  post
    .mockResolvedValueOnce(
      keyStatusResponse([
        { index: 0, status: 1 },
        { index: 1, status: 1 },
      ])
    )
    .mockResolvedValueOnce({ data: { success: true, message: '' } })
    .mockResolvedValueOnce(keyStatusResponse([{ index: 0, status: 1 }]))
  const queryClient = new QueryClient()
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
  const user = userEvent.setup()

  render(
    <QueryClientProvider client={queryClient}>
      <ChannelsProvider>
        <ManageKeysInsideDialog
          channel={channelSchema.parse(multiKeyChannel)}
        />
      </ChannelsProvider>
    </QueryClientProvider>
  )

  await user.click(screen.getByRole('button', { name: 'Manage Keys' }))
  const manage = await screen.findByRole('dialog', {
    name: /Multi-Key Management/,
  })
  const row = await within(manage).findByRole('row', { name: /^#2\s/ })
  await user.click(within(row).getByRole('button', { name: 'Delete' }))
  await user.click(await screen.findByRole('button', { name: 'Continue' }))

  await waitFor(() =>
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  )
  expect(within(manage).queryByText('#2')).not.toBeInTheDocument()
  const lastDelete = within(manage).getByRole('button', { name: 'Delete' })
  expect(lastDelete).toBeDisabled()
  expect(lastDelete).toHaveAccessibleDescription('Cannot delete the last key')
  expect(within(manage).getByRole('button', { name: 'Disable' })).toBeEnabled()
  expect(post).toHaveBeenNthCalledWith(
    2,
    '/api/channel/multi_key/manage',
    { channel_id: 7, action: 'delete_key', key_index: 1 },
    expect.anything()
  )
  // The credential panel in the edit drawer shows the lines that are left.
  expect(invalidate).toHaveBeenCalledWith({
    queryKey: channelsQueryKeys.pluginCredentials(7),
  })
  await waitFor(() =>
    expect(manage.contains(document.activeElement)).toBe(true)
  )

  await user.keyboard('{Escape}')
  await waitFor(() =>
    expect(
      screen.queryByRole('dialog', { name: /Multi-Key Management/ })
    ).not.toBeInTheDocument()
  )
  expect(screen.getByRole('dialog', { name: 'Edit Channel' })).toBeVisible()
})

test('omits the balance column when none of the filtered keys has a balance record', async () => {
  vi.spyOn(api, 'post').mockResolvedValue(
    keyStatusResponse([{ index: 0, status: 1 }])
  )
  const channel = channelSchema.parse({
    ...multiKeyChannel,
    balance_detail: {
      amount: null,
      currency: 'USD',
      unlimited: false,
      windows: [],
      keys: {
        '1': { amount: 0, currency: 'USD', unlimited: false, windows: [] },
      },
    },
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ChannelsProvider>
        <OpenDialog channel={channel} />
      </ChannelsProvider>
    </QueryClientProvider>
  )
  expect(await screen.findByText('#1')).toBeVisible()
  expect(screen.queryByRole('columnheader', { name: 'Balance' })).toBeNull()
})

test('a plugin channel shows each key its own balance', async () => {
  vi.spyOn(api, 'post').mockResolvedValue(
    keyStatusResponse([
      { index: 0, status: 1 },
      { index: 1, status: 1 },
      { index: 2, status: 1 },
    ])
  )
  const channel = channelSchema.parse({
    ...multiKeyChannel,
    channel_info: { ...multiKeyChannel.channel_info, multi_key_size: 3 },
    balance_detail: {
      amount: null,
      currency: 'USD',
      unlimited: false,
      windows: [],
      keys: {
        '0': { amount: 42, currency: 'CNY', unlimited: false, windows: [] },
        '1': {
          amount: null,
          currency: 'USD',
          unlimited: false,
          windows: [{ name: 'Daily', used: 30, limit: 40 }],
          error: 'Key rejected by upstream',
        },
      },
    },
  })

  render(
    <QueryClientProvider client={new QueryClient()}>
      <ChannelsProvider>
        <OpenDialog channel={channel} />
      </ChannelsProvider>
    </QueryClientProvider>
  )

  const first = await screen.findByRole('row', { name: /^#1\s/ })
  expect(within(first).getByText('CN¥42')).toBeInTheDocument()
  const second = screen.getByRole('row', { name: /^#2\s/ })
  expect(within(second).getByText('75% used')).toBeInTheDocument()
  expect(within(second).getByText('Daily: 30 / 40')).toBeInTheDocument()
  expect(
    within(second).getByText('Last error: Key rejected by upstream')
  ).toBeInTheDocument()
  expect(
    screen.queryByRole('columnheader', { name: 'Disabled Reason' })
  ).toBeNull()
  expect(
    screen.queryByRole('columnheader', { name: 'Disabled Time' })
  ).toBeNull()
  const balanceColumn = screen
    .getAllByRole('columnheader')
    .findIndex((header) => header.textContent === 'Balance')
  const third = screen.getByRole('row', { name: /^#3\s/ })
  expect(within(third).getAllByRole('cell')[balanceColumn]).toHaveTextContent(
    /^-$/
  )
})

test('a failed or late status lookup never exposes key actions from a different channel', async () => {
  const user = userEvent.setup()
  const client = new QueryClient()
  let release!: () => void
  const pause = new Promise<void>((done) => {
    release = done
  })
  const status = (reason: string) =>
    keyStatusResponse([{ index: 0, status: 3, reason }])
  const request = vi
    .spyOn(api, 'post')
    .mockResolvedValueOnce(status('First channel'))
    .mockResolvedValueOnce({
      data: { success: false, message: 'Temporary failure' },
    })
    .mockImplementationOnce(async () => {
      await pause
      return status('Late second channel')
    })
    .mockResolvedValueOnce(status('Third channel'))
  const view = (id: number) => (
    <QueryClientProvider client={client}>
      <ChannelsProvider>
        <OpenDialog
          channel={channelSchema.parse({
            ...multiKeyChannel,
            id,
            name: `Channel ${id}`,
          })}
        />
      </ChannelsProvider>
    </QueryClientProvider>
  )
  const { rerender } = render(view(1))
  expect(await screen.findByText('First channel')).toBeVisible()
  rerender(view(2))
  expect(await screen.findByText('Failed to load key status')).toBeVisible()
  expect(screen.queryByText('First channel')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Enable All' })).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Retry' }))
  expect(request).toHaveBeenCalledTimes(3)
  rerender(view(3))
  expect(await screen.findByText('Third channel')).toBeVisible()
  await act(async () => release())
  expect(screen.queryByText('Late second channel')).toBeNull()
  expect(screen.getByText('Third channel')).toBeVisible()
})

test.each([true, false])(
  'reopening a channel waits for its pending deletion before showing key indices (success: %s)',
  async (success) => {
    useAuthStore
      .getState()
      .auth.setUser({ id: 1, username: 'root', role: ROLE.SUPER_ADMIN })
    const user = userEvent.setup()
    const client = new QueryClient()
    const view = (id: number) => (
      <QueryClientProvider client={client}>
        <ChannelsProvider key={id}>
          <OpenDialog
            channel={channelSchema.parse({ ...multiKeyChannel, id })}
          />
        </ChannelsProvider>
      </QueryClientProvider>
    )
    let finish!: () => void
    const pending = new Promise<void>((resolve) => {
      finish = resolve
    })
    const original = [
      { index: 0, status: 3, reason: 'First key' },
      { index: 1, status: 3, reason: 'Second key' },
      { index: 2, status: 1 },
    ]
    const post = vi
      .spyOn(api, 'post')
      .mockResolvedValueOnce(keyStatusResponse(original))
      .mockImplementationOnce(async () => {
        await pending
        return { data: { success } }
      })
      .mockResolvedValueOnce(
        keyStatusResponse([
          { index: 0, status: 3, reason: 'Other channel' },
          { index: 1, status: 1 },
        ])
      )
      .mockResolvedValueOnce(
        keyStatusResponse(
          success
            ? [
                { ...original[1], index: 0 },
                { index: 1, status: 1 },
              ]
            : original
        )
      )
    const { rerender } = render(view(7))
    const row = await screen.findByRole('row', { name: /First key/ })
    await user.click(within(row).getByRole('button', { name: 'Delete' }))
    await user.click(await screen.findByRole('button', { name: 'Continue' }))
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2))
    rerender(view(8))
    const other = await screen.findByRole('row', { name: /Other channel/ })
    expect(within(other).getByRole('button', { name: 'Delete' })).toBeEnabled()
    rerender(view(7))
    expect(
      await screen.findByRole('button', { name: 'Refresh' })
    ).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull()
    expect(post).toHaveBeenCalledTimes(3)

    await act(async () => finish())
    const remaining = await screen.findByRole('row', { name: /Second key/ })
    expect(remaining).toHaveTextContent(success ? '#1' : '#2')
    expect(
      within(remaining).getByRole('button', { name: 'Delete' })
    ).toBeEnabled()
    expect(post).toHaveBeenLastCalledWith(
      '/api/channel/multi_key/manage',
      expect.objectContaining({ action: 'get_key_status', channel_id: 7 }),
      expect.anything()
    )
  }
)

test('finishing a key update refreshes the current filter and page after Escape', async () => {
  useAuthStore
    .getState()
    .auth.setUser({ id: 1, username: 'root', role: ROLE.SUPER_ADMIN })
  const user = userEvent.setup()
  let finishUpdate!: () => void
  const updating = new Promise<void>((resolve) => {
    finishUpdate = resolve
  })
  let finishRefresh!: () => void
  const refreshing = new Promise<void>((resolve) => {
    finishRefresh = resolve
  })
  const post = vi.spyOn(api, 'post')
  const page = (index: number, reason: string, pageNumber: number) => {
    const response = keyStatusResponse([{ index, status: 3, reason }])
    Object.assign(response.data.data, {
      page: pageNumber,
      total_pages: 2,
      total: 11,
      auto_disabled_count: 11,
    })
    return response
  }
  post
    .mockResolvedValueOnce(page(0, 'Initial', 1))
    .mockImplementationOnce(async () => {
      await updating
      return { data: { success: true } }
    })
    .mockResolvedValueOnce(page(1, 'Filtered first page', 1))
    .mockResolvedValueOnce(page(10, 'Filtered second page', 2))
    .mockImplementationOnce(async () => {
      await refreshing
      return page(10, 'Refreshed second page', 2)
    })
    .mockResolvedValueOnce(page(1, 'Refreshed first page', 1))
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ChannelsProvider>
        <OpenDialog channel={channelSchema.parse(multiKeyChannel)} />
      </ChannelsProvider>
    </QueryClientProvider>
  )
  const row = await screen.findByRole('row', { name: /Initial/ })
  await user.click(within(row).getByRole('button', { name: 'Enable' }))
  await user.click(await screen.findByRole('button', { name: 'Continue' }))
  await user.keyboard('{Escape}')
  await user.click(screen.getByRole('combobox', { name: 'Status' }))
  await user.click(await screen.findByRole('option', { name: 'Auto-disabled' }))
  await screen.findByText('Filtered first page')
  expect(
    screen.getByRole('columnheader', { name: 'Disabled Time' })
  ).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Go to next page' }))
  const second = await screen.findByRole('row', {
    name: /Filtered second page/,
  })
  expect(within(second).getByRole('button', { name: 'Enable' })).toBeDisabled()
  await act(async () => finishUpdate())
  await waitFor(() => expect(post).toHaveBeenCalledTimes(5))
  expect(post).toHaveBeenLastCalledWith(
    '/api/channel/multi_key/manage',
    expect.objectContaining({ action: 'get_key_status', page: 2, status: 3 }),
    expect.anything()
  )
  expect(screen.getByText('Filtered second page')).toBeVisible()
  expect(within(second).getByRole('button', { name: 'Enable' })).toBeDisabled()
  expect(
    screen.getByRole('button', { name: 'Go to previous page' })
  ).toBeDisabled()
  await act(async () => finishRefresh())
  expect(await screen.findByText('Refreshed second page')).toBeVisible()
  // There is just one result on this page, but eleven keys in the channel.
  expect(screen.getByRole('button', { name: 'Delete' })).toBeEnabled()
  expect(screen.getByRole('button', { name: 'Refresh' })).toBeEnabled()
  expect(screen.getByRole('button', { name: 'Go to next page' })).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'Go to previous page' }))
  expect(await screen.findByText('Refreshed first page')).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Go to previous page' })
  ).toBeDisabled()
  expect(post).toHaveBeenLastCalledWith(
    '/api/channel/multi_key/manage',
    expect.objectContaining({ action: 'get_key_status', page: 1, status: 3 }),
    expect.anything()
  )
})
