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
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import type { Channel } from '../../types'
import { ChannelsProvider } from '../channels-provider'
import { ChannelsTable } from '../channels-table'

// jsdom does not lay out, so these cases pin the structure that keeps long
// labels (the Russian ones in particular) from running into each other.
const i18n = createInstance()
await i18n.init({
  lng: 'en',
  resources: { en: { translation: {} } },
  initAsync: false,
})
const clients: QueryClient[] = []
const CHANNEL_ID = 7

const channel: Channel = {
  id: CHANNEL_ID,
  type: 1,
  key: '',
  status: 1,
  name: 'Primary OpenAI account for the EU region',
  created_time: 0,
  test_time: 0,
  response_time: 0,
  other: '',
  balance: 0,
  balance_updated_time: 0,
  models: 'gpt-4o',
  group: 'default',
  used_quota: 0,
  other_info: '',
  remark: '',
  max_input_tokens: 0,
  channel_info: {
    is_multi_key: false,
    multi_key_size: 0,
    multi_key_polling_index: 0,
    multi_key_mode: 'random',
  },
  settings: '{}',
}

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  localStorage.clear()
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  clients.splice(0).forEach((client) => client.clear())
  vi.restoreAllMocks()
})

// The channel the mocked list serves; a test may change it to stand for a
// change on the server.
let served: Channel = channel

async function renderChannels(overrides: Partial<Channel> = {}) {
  served = { ...channel, ...overrides }
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/channel') {
      return {
        data: {
          success: true,
          data: { items: [served], total: 1, type_counts: {} },
        },
      }
    }
    return { data: { success: true, data: ['default'] } }
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  clients.push(client)
  const root = createRootRoute()
  const auth = createRoute({ getParentRoute: () => root, id: '_authenticated' })
  const channelsRoute = createRoute({
    getParentRoute: () => auth,
    path: 'channels/',
    component: () => (
      <ChannelsProvider>
        <ChannelsTable />
      </ChannelsProvider>
    ),
  })
  const router = createRouter({
    routeTree: root.addChildren([auth.addChildren([channelsRoute])]),
    history: createMemoryHistory({ initialEntries: ['/channels/'] }),
  })
  await router.load()
  render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nextProvider>
  )
  return screen.findByText(channel.name)
}

async function renderChannelCard(
  overrides: Partial<Channel> = {}
): Promise<HTMLElement> {
  const name = await renderChannels(overrides)
  const card = name.closest<HTMLElement>('[data-slot=data-table-card]')
  expect(card).not.toBeNull()
  return card as HTMLElement
}

// jsdom computes no layout, so these tests pin the classes that produce it;
// the widths themselves were measured in a browser at 320 to 1920 px.
describe('channel card layout', () => {
  it('sets the number of card columns by the width of the content pane, not the window', async () => {
    const card = await renderChannelCard()

    const grid = card.parentElement
    expect(grid).toHaveClass(
      'grid-cols-1',
      '@3xl/content:grid-cols-2',
      '@6xl/content:grid-cols-3'
    )
    expect(grid).not.toHaveClass('lg:grid-cols-3')
  })

  it('gives the name a growing block with an 8rem minimum and keeps priority and weight in one group that wraps as a whole', async () => {
    const card = await renderChannelCard()
    const name = within(card).getByText(channel.name)
    const priority = within(card).getByText('Priority')
    const weight = within(card).getByText('Weight')

    const spinners = priority.parentElement?.parentElement
    expect(weight.parentElement?.parentElement).toBe(spinners)
    const identityRow = spinners?.parentElement
    expect(identityRow).toHaveClass('flex', 'flex-wrap')
    const identity = [...(identityRow?.children ?? [])].find((child) =>
      child.contains(name)
    )
    expect(identity).toHaveClass('min-w-32', 'flex-1')
    expect(identity?.contains(priority)).toBe(false)
    expect(card.contains(identityRow as Node)).toBe(true)
  })

  it('puts the balance, response time and last test in one list of three equal columns, apart from priority and weight', async () => {
    const card = await renderChannelCard()

    const terms = ['Used / Remaining', 'Response', 'Last Tested'].map((label) =>
      within(card).getByText(label, { selector: 'dt' })
    )
    const list = terms[0].closest('dl')
    expect(list).toHaveClass('grid', 'grid-cols-3')
    expect(terms.map((term) => term.closest('dl'))).toEqual([list, list, list])
    // On a narrow card the longest translated label may need two lines.
    // All three values still start on the same row.
    for (const term of terms) {
      expect(term).toHaveClass('wrap-anywhere')
      expect(term.parentElement).toHaveClass('grid-rows-subgrid', 'row-span-2')
    }
    const status = within(card).getByText('Not tested').closest('dd')
    expect(status).not.toHaveClass('font-mono')
    expect(status).toHaveClass(
      '[&_[data-slot=status-badge]>span]:whitespace-normal'
    )
    expect(list?.contains(within(card).getByText('Priority'))).toBe(false)
  })
})

describe('channel card state and actions', () => {
  it.each([
    [1, 'Enabled'],
    [2, 'Disabled'],
    [3, 'Auto Disabled'],
  ])(
    'names the state of a channel with status %i in a badge above its name',
    async (status, label) => {
      const card = await renderChannelCard({ status })

      const badge = within(card)
        .getByText(label)
        .closest('[data-slot=status-badge]')
      expect(badge).not.toBeNull()
      const name = within(card).getByText(channel.name)
      expect(badge?.compareDocumentPosition(name)).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING
      )
    }
  )

  it('moves the state and actions under the provider when they do not fit beside it', async () => {
    const card = await renderChannelCard({ status: 3 })

    const actions = within(card)
      .getByText('Auto Disabled')
      .closest('[data-slot=status-badge]')?.parentElement
    const header = actions?.parentElement
    expect(header).toHaveClass('flex-wrap', 'justify-between')
    // The provider keeps its own width instead of shrinking to nothing.
    expect(header?.firstElementChild).toHaveClass('flex-auto')
    expect(header?.firstElementChild).not.toHaveClass('flex-1')
    expect(actions).toHaveClass('ml-auto', 'flex-wrap', 'justify-end')
    expect(
      within(actions as HTMLElement).getByRole('button', { name: 'Open menu' })
    ).toBeInTheDocument()
  })

  it.each([
    [1, 'Disable', 2, 'Disabled'],
    [2, 'Enable', 1, 'Enabled'],
  ])(
    'switches a channel with status %i from the actions menu, not from an icon on the card',
    async (status, action, nextStatus, nextLabel) => {
      const user = userEvent.setup()
      const post = vi.spyOn(api, 'post').mockImplementation(async () => {
        served = { ...served, status: nextStatus }
        return { data: { success: true } }
      })
      const card = await renderChannelCard({ status })

      expect(
        within(card).queryByRole('button', { name: action })
      ).not.toBeInTheDocument()
      await user.click(within(card).getByRole('button', { name: 'Open menu' }))
      await user.click(screen.getByRole('menuitem', { name: action }))

      expect(post).toHaveBeenCalledWith(
        `/api/channel/${CHANNEL_ID}/status`,
        { status: nextStatus },
        expect.anything()
      )
      expect(await within(card).findByText(nextLabel)).toBeInTheDocument()
    }
  )

  it('keeps the switch from being sent twice while a change is pending', async () => {
    const user = userEvent.setup()
    let answer: (value: { data: { success: boolean } }) => void = () => {}
    const post = vi.spyOn(api, 'post').mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = resolve
        })
    )
    const card = await renderChannelCard({ status: 1 })
    const menu = within(card).getByRole('button', { name: 'Open menu' })

    await user.click(menu)
    await user.click(screen.getByRole('menuitem', { name: 'Disable' }))
    await user.click(menu)

    expect(screen.getByRole('menuitem', { name: 'Disable' })).toHaveAttribute(
      'aria-disabled',
      'true'
    )
    expect(post).toHaveBeenCalledTimes(1)

    answer({ data: { success: true } })
    await waitFor(() =>
      expect(
        screen.getByRole('menuitem', { name: 'Disable' })
      ).not.toHaveAttribute('aria-disabled', 'true')
    )
  })

  it('restores a rejected inline change before the next increase', async () => {
    const user = userEvent.setup()
    const card = await renderChannelCard({ weight: 10 })
    const update = vi
      .spyOn(api, 'put')
      .mockResolvedValueOnce({ data: { success: false, message: 'Rejected' } })
      .mockRejectedValueOnce(new Error('Unavailable'))
    const error = vi.spyOn(toast, 'error').mockImplementation(() => 0)
    for (const attempt of [1, 2]) {
      await user.click(
        within(card).getAllByRole('button', { name: 'Increase' })[1]
      )
      expect(within(card).getByRole('button', { name: '11' })).toBeVisible()
      await user.click(within(card).getByText('Weight'))
      await waitFor(() => expect(error).toHaveBeenCalledTimes(attempt))
      expect(
        await within(card).findByRole('button', { name: '10' })
      ).toBeVisible()
    }
    expect(update.mock.calls.map((call) => call[1])).toEqual([
      { id: CHANNEL_ID, weight: 11 },
      { id: CHANNEL_ID, weight: 11 },
    ])
  })

  it('keeps the most recent weight when a second edit starts before the first save returns', async () => {
    const user = userEvent.setup()
    const card = await renderChannelCard({ weight: 10 })
    let finish!: () => void
    const update = vi
      .spyOn(api, 'put')
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = () => {
              served = { ...served, weight: 11 }
              resolve({ data: { success: true } })
            }
          })
      )
      .mockImplementationOnce(async () => {
        served = { ...served, weight: 12 }
        return { data: { success: true } }
      })
    for (const next of [11, 12]) {
      await user.click(
        within(card).getAllByRole('button', { name: 'Increase' })[1]
      )
      await user.click(within(card).getByText('Weight'))
      expect(
        within(card).getByRole('button', { name: String(next) })
      ).toBeVisible()
      expect(update).toHaveBeenCalledTimes(1)
    }
    finish()
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(clients[0].isMutating()).toBe(0))
    expect(update.mock.calls[1][1]).toEqual({ id: CHANNEL_ID, weight: 12 })
    expect(within(card).getByRole('button', { name: '12' })).toBeVisible()
  })

  it('reports a refused switch and keeps the state it had', async () => {
    const user = userEvent.setup()
    const error = vi.spyOn(toast, 'error').mockImplementation(() => 0)
    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: false, message: 'Channel is locked' },
    })
    const card = await renderChannelCard({ status: 1 })

    await user.click(within(card).getByRole('button', { name: 'Open menu' }))
    await user.click(screen.getByRole('menuitem', { name: 'Disable' }))

    await waitFor(() => expect(error).toHaveBeenCalled())
    expect(within(card).getByText('Enabled')).toBeInTheDocument()
    expect(within(card).queryByText('Disabled')).not.toBeInTheDocument()
  })

  it('writes the used and remaining amounts with the currency symbol', async () => {
    const card = await renderChannelCard({
      used_quota: 8_390_000,
      balance: 42.17,
    })

    expect(within(card).getByText('$16.78')).toBeInTheDocument()
    expect(within(card).getByText('$42.17')).toBeInTheDocument()
  })

  // jsdom has no layout: this pins the classes, and the browser check
  // measured two lines in cards and one in the table.
  it('lets the name take a second line in a card', async () => {
    const name = within(await renderChannelCard()).getByText(channel.name)

    expect(name).toHaveClass(
      'in-data-[slot=data-table-card]:line-clamp-2',
      'in-data-[slot=data-table-card]:whitespace-normal'
    )
    expect(name).toHaveClass('truncate')
  })

  it('keeps the inline switch in the table view', async () => {
    localStorage.setItem('channels:view-mode', 'table')
    const name = await renderChannels({ status: 1 })
    const row = name.closest('tr')

    expect(row).not.toBeNull()
    expect(
      within(row as HTMLElement).getByRole('button', { name: 'Disable' })
    ).toBeInTheDocument()
  })
})
