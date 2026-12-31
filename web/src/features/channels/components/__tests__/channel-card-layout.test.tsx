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
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { toast } from 'sonner'
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest'

import { PHONE_LAYOUT_QUERY } from '@/hooks/use-mobile'
import { api } from '@/lib/api'

import { channelsQueryKeys } from '../../lib'
import type { Channel } from '../../types'
import { ChannelsProvider } from '../channels-provider'
import { ChannelsTable } from '../channels-table'

// jsdom does not lay out, so these cases pin the structure that keeps long
// labels (the Russian ones in particular) from running into each other.
const i18n = createInstance()
await i18n.init({
  lng: 'en',
  resources: { en: { translation: {} } },
  nsSeparator: false,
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

function mockPhoneLayout() {
  const media = window.matchMedia(PHONE_LAYOUT_QUERY)
  const changes = new EventTarget()
  const original = window.matchMedia
  let phone = false
  vi.spyOn(window, 'matchMedia').mockImplementation((query) =>
    query === PHONE_LAYOUT_QUERY
      ? {
          ...media,
          matches: phone,
          addEventListener: changes.addEventListener.bind(changes),
          removeEventListener: changes.removeEventListener.bind(changes),
        }
      : original(query)
  )
  return (matches: boolean) => {
    phone = matches
    act(() => {
      changes.dispatchEvent(new Event('change'))
    })
  }
}

async function renderChannels(
  overrides: Partial<Channel> = {},
  others: Channel[] = [],
  entry = '/channels/',
  total = 1 + others.length
) {
  served = { ...channel, ...overrides }
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/channel' || url === '/api/channel/search') {
      return {
        data: {
          success: true,
          data: {
            items: [served, ...others],
            total,
            type_counts: {},
          },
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
    history: createMemoryHistory({ initialEntries: [entry] }),
  })
  await router.load()
  render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </I18nextProvider>
  )
  return screen.findByText(
    others.length && served.tag ? served.tag : channel.name
  )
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
    const card = await renderChannelCard({ priority: 10000, weight: 1 })
    const name = within(card).getByText(channel.name)
    const priority = within(card).getByText('Priority')
    const weight = within(card).getByText('Weight')

    const spinners = priority.parentElement?.parentElement
    expect(weight.parentElement?.parentElement).toBe(spinners)
    expect(spinners).toHaveClass('@max-[23.75rem]/channel:w-full')
    for (const name of ['10000', '1']) {
      expect(within(card).getByRole('button', { name })).toHaveClass(
        '@min-[23.75rem]/channel:min-w-16',
        '@max-[23.75rem]/channel:flex-1'
      )
    }
    const identityRow = spinners?.parentElement
    expect(identityRow).toHaveClass(
      'flex',
      'flex-wrap',
      '@max-[23.75rem]/channel:content-end'
    )
    const identity = [...(identityRow?.children ?? [])].find((child) =>
      child.contains(name)
    )
    expect(identity).toHaveClass(
      'min-w-32',
      'flex-1',
      '@max-[23.75rem]/channel:flex-row'
    )
    expect(identity?.contains(priority)).toBe(false)
    expect(card.contains(identityRow as Node)).toBe(true)
  })

  it('keeps the name readable when a long ID, flags and both upstream actions share a card', async () => {
    const card = within(
      await renderChannelCard({
        id: 2147483647,
        setting: JSON.stringify({ pass_through_body_enabled: true }),
        param_override: '{"temperature":0.5}',
        settings: JSON.stringify({
          upstream_model_update_check_enabled: true,
          upstream_model_update_last_detected_models: ['a', 'b'],
          upstream_model_update_last_removed_models: ['c'],
        }),
      })
    )
    expect(card.queryByText(/2147483647/)).toBeNull()
    const user = userEvent.setup()
    const number = card.getByRole('button', { name: 'Show ID for row 1' })
    expect(number).toHaveTextContent('#1')
    number.focus()
    await user.keyboard('{Enter}')
    const popover = within(await screen.findByRole('dialog', { name: 'ID' }))
    expect(popover.getByText('2147483647')).toBeVisible()
    await user.click(popover.getByRole('button', { name: 'Copy ID' }))
    expect(await navigator.clipboard.readText()).toBe('2147483647')
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: 'Hide' }))
    expect(card.getByText('#1')).toBeVisible()
    expect(card.queryByRole('button', { name: /Show ID/ })).toBeNull()
    expect(screen.queryByText('2147483647')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Show' }))
    const title = card.getByText(channel.name).parentElement
    expect(title).toHaveClass('in-data-[slot=data-table-card]:basis-32')
    expect(title?.parentElement).toHaveClass(
      'in-data-[slot=data-table-card]:flex-wrap'
    )
    for (const name of ['New Models (2)', 'Removed Models (1)']) {
      expect(card.getByRole('button', { name })).toHaveAttribute(
        'aria-haspopup',
        'dialog'
      )
    }
  })

  it('shares the card width between balance and response when no channel has been tested', async () => {
    const card = await renderChannelCard()
    expect(within(card).queryByText('Last Tested')).toBeNull()
    expect(within(card).getByText('Not tested')).toBeVisible()
    expect(within(card).getByText('Response').closest('dl')).toHaveClass(
      'grid-cols-2'
    )
  })

  it('puts the balance, response time and last test in one list of three equal columns, apart from priority and weight', async () => {
    const card = await renderChannelCard({ test_time: 1788840000 })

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

  it('keeps keyboard navigation on the edited field when cancelling or saving', async () => {
    const user = userEvent.setup()
    const card = within(await renderChannelCard({ priority: 8, weight: 10 }))
    const update = vi.spyOn(api, 'put').mockImplementation(async () => {
      served = { ...served, weight: 13 }
      return { data: { success: true } }
    })

    await user.click(card.getByRole('button', { name: '8' }))
    const priority = card.getByRole('textbox')
    await user.clear(priority)
    await user.keyboard('9{Escape}')
    expect(card.getByRole('button', { name: '8' })).toHaveFocus()
    expect(update).not.toHaveBeenCalled()

    await user.tab()
    expect(card.getByRole('button', { name: '10' })).toHaveFocus()
    await user.keyboard('{Enter}')
    await user.clear(card.getByRole('textbox'))
    await user.keyboard('13{Enter}')
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1))
    expect(update.mock.calls[0][1]).toEqual({ id: CHANNEL_ID, weight: 13 })
    await waitFor(() => expect(clients[0].isMutating()).toBe(0))
    expect(card.getByRole('button', { name: '13' })).toHaveFocus()
    expect(
      card.getByRole('button', { name: '13' })
    ).toHaveAccessibleDescription('Weight updated to 13')
    expect(screen.getByText('Weight updated to 13')).toHaveAttribute(
      'aria-live',
      'polite'
    )
  })

  it.each(['card', 'table'])(
    'keeps the draft on the same channel when switching phone layout in %s view',
    async (mode) => {
      const setPhone = mockPhoneLayout()
      localStorage.setItem('channels:view-mode', mode)
      const user = userEvent.setup()
      const update = vi.spyOn(api, 'put')
      await renderChannels({ priority: 8, weight: 10 })
      await user.click(screen.getByRole('button', { name: '8' }))
      const input = screen.getByDisplayValue('8')
      await user.clear(input)
      await user.keyboard('777{ArrowLeft}')
      for (const mobile of [true, false]) {
        setPhone(mobile)
        const draft = screen.getByDisplayValue('777') as HTMLInputElement
        expect(draft).toHaveFocus()
        expect(draft.selectionStart).toBe(2)
        expect(screen.getByRole('button', { name: '10' })).toBeVisible()
      }
      await user.keyboard('{Escape}')
      expect(screen.getByRole('button', { name: '8' })).toHaveFocus()
      expect(update).not.toHaveBeenCalled()
    }
  )

  it('does not resubmit an untouched priority when the previous change was refused', async () => {
    const user = userEvent.setup()
    const card = within(await renderChannelCard({ priority: 11, weight: 20 }))
    const update = vi.spyOn(api, 'put')
    await user.click(card.getByRole('button', { name: '11' }))
    served = { ...served, priority: 10, weight: 21 }
    await clients[0].invalidateQueries({ queryKey: channelsQueryKeys.lists() })
    await card.findByRole('button', { name: '21' })
    await user.tab()
    expect(update).not.toHaveBeenCalled()
    expect(card.getByRole('button', { name: '10' })).toBeVisible()
  })

  it('discards the edit if the channel leaves the list and later comes back', async () => {
    const user = userEvent.setup()
    await renderChannels({ priority: 8, weight: 10 })
    const update = vi.spyOn(api, 'put')
    await user.click(screen.getByRole('button', { name: '8' }))
    await user.clear(screen.getByDisplayValue('8'))
    await user.keyboard('17')
    served = { ...served, id: 21, priority: 11 }
    await clients[0].invalidateQueries({ queryKey: channelsQueryKeys.lists() })
    await screen.findByRole('button', { name: '11' })
    served = { ...served, id: CHANNEL_ID, priority: 12, weight: 18 }
    await clients[0].invalidateQueries({ queryKey: channelsQueryKeys.lists() })
    await screen.findByRole('button', { name: '18' })
    expect(screen.queryByDisplayValue('17')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '12' })).toBeVisible()
    expect(update).not.toHaveBeenCalled()
  })

  it('never sends rounded or infinite numbers when editing a channel', async () => {
    const user = userEvent.setup()
    const card = within(
      await renderChannelCard({ priority: 8, weight: Number.MAX_SAFE_INTEGER })
    )
    const update = vi.spyOn(api, 'put')
    for (const text of ['9007199254740993', '9'.repeat(310)]) {
      await user.click(card.getByRole('button', { name: '8' }))
      fireEvent.change(card.getByRole('textbox'), { target: { value: text } })
      await user.tab()
      expect(update).not.toHaveBeenCalled()
      expect(card.getByRole('button', { name: '8' })).toBeVisible()
    }
    const weight = within(card.getByRole('group', { name: 'Weight' }))
    expect(weight.getByRole('button', { name: 'Increase' })).toBeDisabled()
  })

  it('labels the enabled subset and shows the spent amount once for a tag', async () => {
    localStorage.setItem('enable-tag-mode', 'true')
    const tag = 'West'
    const name = await renderChannels({ tag, status: 1, used_quota: 500_000 }, [
      { ...channel, id: 42, tag, status: 2, used_quota: 1_000_000 },
    ])
    const region = name.closest<HTMLElement>('[data-slot=data-table-card]')
    if (!region) throw new Error('Expected the channel group to be a card')
    const card = within(region)
    expect(card.getByText('1 of 2 enabled')).toBeVisible()
    expect(card.getByText('Used', { selector: 'dt' })).toBeVisible()
    expect(
      card.getByText('Used', { selector: 'dt' }).nextElementSibling
    ).toHaveTextContent(/^\$3$/)
  })

  it('shows a tag as a group name, without inventing a channel ID, in the phone table', async () => {
    const setPhone = mockPhoneLayout()
    setPhone(true)
    localStorage.setItem('enable-tag-mode', 'true')
    localStorage.setItem('channels:view-mode', 'table')
    const tag = 'A long group label with two channels'
    const name = await renderChannels(
      { tag, used_quota: 500_000 },
      [{ ...channel, id: 42, tag, used_quota: 1_000_000 }],
      '/channels/?page=2&pageSize=10',
      11
    )
    const row = name.closest('tr')
    if (!row) throw new Error('Expected the channel group to be a table row')
    expect(row.querySelector('[data-record-field=id]')).toBeEmptyDOMElement()
    expect(within(row).getByText(tag)).toBeVisible()
    expect(within(row).getByText('Used: $3')).toBeVisible()
    const user = userEvent.setup()
    await user.click(within(row).getByRole('button', { name: tag }))
    const number = await screen.findByRole('button', {
      name: 'Show ID for row 11.2',
    })
    await user.click(number)
    expect(
      within(await screen.findByRole('dialog', { name: 'ID' })).getByText('42')
    ).toBeVisible()
  })

  it('numbers channel search results across tags on the second page', async () => {
    localStorage.setItem('enable-tag-mode', 'true')
    await renderChannels(
      { tag: 'West' },
      [
        { ...channel, id: 41, tag: 'West' },
        { ...channel, id: 72, tag: 'East' },
      ],
      '/channels/?page=2&pageSize=10&filter=EU',
      13
    )
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'East' }))
    const number = screen.getByRole('button', { name: 'Show ID for row 13' })
    await user.click(number)
    expect(
      within(await screen.findByRole('dialog', { name: 'ID' })).getByText('72')
    ).toBeVisible()
  })

  it('confirms an explicit zero for a mixed tag once, even after rotation', async () => {
    const setPhone = mockPhoneLayout()
    localStorage.setItem('enable-tag-mode', 'true')
    const user = userEvent.setup()
    const tag = 'West'
    await renderChannels({ tag, priority: -1, weight: 8 }, [
      { ...channel, id: 42, tag, priority: 4, weight: 8 },
    ])
    const update = vi.spyOn(api, 'put')
    let finish!: () => void
    update.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ data: { success: true } })
        })
    )
    const priority = within(screen.getByRole('group', { name: 'Priority' }))
    await user.click(priority.getByRole('button', { name: '—' }))
    await user.keyboard('0{Enter}')
    expect(screen.getByRole('alertdialog')).toHaveTextContent(
      /priority to 0.*West/
    )
    setPhone(true)
    const confirm = screen.getByRole('button', { name: 'Update' })
    await user.click(confirm)
    expect(update).toHaveBeenCalledTimes(1)
    expect(update.mock.calls[0].slice(0, 2)).toEqual([
      '/api/channel/tag',
      { tag, priority: 0 },
    ])
    expect(confirm).toBeDisabled()
    await user.click(confirm)
    expect(update).toHaveBeenCalledTimes(1)
    finish()
    await waitFor(() =>
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    )
  })

  it('clears the previous success when repeating a tag edit, even if the value is identical', async () => {
    localStorage.setItem('enable-tag-mode', 'true')
    const user = userEvent.setup()
    const tag = 'West'
    await renderChannels({ tag, weight: 22 }, [
      { ...channel, id: 42, tag, weight: 22 },
    ])
    const update = vi
      .spyOn(api, 'put')
      .mockResolvedValueOnce({ data: { success: true } })
      .mockResolvedValueOnce({ data: { success: false, message: 'Rejected' } })
    const error = vi.spyOn(toast, 'error').mockImplementation(() => 0)
    const message = 'Weight updated to 22 for tag West'
    for (const attempt of [1, 2]) {
      await user.click(screen.getByRole('button', { name: '22' }))
      const weight = screen.getByRole('textbox', { name: 'Weight' })
      await user.clear(weight)
      await user.keyboard('22{Enter}')
      expect(screen.queryByText(message)).not.toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Update' }))
      await waitFor(() => expect(update).toHaveBeenCalledTimes(attempt))
      if (attempt === 1) {
        expect(await screen.findByText(message)).toHaveAttribute(
          'aria-live',
          'polite'
        )
        await waitFor(() =>
          expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
        )
      }
    }
    await waitFor(() => expect(error).toHaveBeenCalledOnce())
    expect(screen.queryByText(message)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Update' })).toBeEnabled()
  })

  it('increments an existing negative priority by exactly one', async () => {
    const user = userEvent.setup()
    const card = within(await renderChannelCard({ priority: -1500, weight: 8 }))
    const update = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true } })
    const priority = within(card.getByRole('group', { name: 'Priority' }))
    await user.click(priority.getByRole('button', { name: 'Increase' }))
    await user.tab()
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1))
    expect(update.mock.calls[0][1]).toEqual({ id: CHANNEL_ID, priority: -1499 })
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

  it('keeps a long ID behind the row number and puts changes below the name in a phone table', async () => {
    const setPhone = mockPhoneLayout()
    setPhone(true)
    localStorage.setItem('channels:view-mode', 'table')
    const name = await renderChannels({
      id: 9007199254700041,
      settings: JSON.stringify({
        upstream_model_update_check_enabled: true,
        upstream_model_update_last_detected_models: ['a'],
      }),
    })
    expect(screen.queryByText('9007199254700041')).toBeNull()
    const id = screen.getByRole('button', { name: 'Show ID for row 1' })
    expect(id.closest('.channel-table .table-records')).not.toBeNull()
    expect(id.closest('td')).toHaveAttribute('data-record-field', 'id')
    expect(name.closest('td')).toHaveAttribute('data-record-field', 'name')
    expect(name.parentElement).toHaveClass(
      'in-data-[record-field=name]:basis-full'
    )
    expect(screen.getByRole('button', { name: 'New Models (1)' })).toBeVisible()
  })

  it('fits saved widths and routing controls to the pane without interrupting resizing or tag expansion', async () => {
    localStorage.setItem('channels:view-mode', 'table')
    localStorage.setItem('enable-tag-mode', 'true')
    localStorage.setItem(
      'channels:column-sizing',
      JSON.stringify({ name: 220 })
    )
    let width = 780
    let resize = () => {}
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private readonly callback: () => void) {}
        observe(target: Element) {
          if (target.matches('[data-slot=data-table-scroll]')) {
            resize = this.callback
            Object.defineProperty(target, 'clientWidth', {
              configurable: true,
              get: () => width,
            })
            resize()
          }
        }
        disconnect() {}
        unobserve() {}
      }
    )
    try {
      const tag = 'West'
      const name = await renderChannels(
        { tag, priority: 12, weight: 7 },
        [{ ...channel, id: 42, tag, priority: 12, weight: 7 }],
        '/channels/?page=2&pageSize=10',
        11
      )
      const table = screen.getByRole('table')
      const row = name.closest('tr')
      assert.isNotNull(row)
      const header = (id: string) =>
        table.querySelector<HTMLElement>(`th[data-column-id="${id}"]`)
      expect(header('name')?.style.width).toBe('220px')
      expect(header('priority')).toBeVisible()
      expect(header('weight')).toBeVisible()
      expect(header('balance')).toBeNull()
      const nameHeader = header('name')
      assert.isNotNull(nameHeader)
      const resizer = within(nameHeader).getByRole('separator')
      fireEvent.mouseDown(resizer, { clientX: 100 })
      fireEvent.mouseMove(document, { clientX: 160 })
      fireEvent.mouseMove(document, { clientX: 180 })
      expect(resizer).toBeInTheDocument()
      const priorityHeader = header('priority')
      assert.isNotNull(priorityHeader)
      const headerRow = priorityHeader.closest('tr')
      within(priorityHeader).getByRole('separator').focus()
      fireEvent.mouseUp(document, { clientX: 180 })
      expect(header('priority')).toBeNull()
      expect(header('weight')).toBeNull()
      expect(headerRow).toHaveFocus()
      const user = userEvent.setup()
      const disclosure = within(row).getByRole('button', {
        name: 'Details · West',
      })
      await user.click(disclosure)
      const details = row.nextElementSibling
      assert.isNotNull(details)
      expect(disclosure).toHaveAttribute('aria-controls', details.id)
      expect(
        details.querySelector('[data-column-id=priority]')
      ).toHaveTextContent('12')
      expect(
        details.querySelector('[data-column-id=weight]')
      ).toHaveTextContent('7')
      const expandTag = within(row).getByRole('button', { name: tag })
      expect(expandTag).toHaveAttribute('aria-expanded', 'false')
      await user.click(expandTag)
      expect(
        await screen.findByRole('button', { name: 'Show ID for row 11.2' })
      ).toBeVisible()
      expect(expandTag).toHaveAttribute('aria-expanded', 'true')
      expect(
        screen.getByRole('button', { name: 'Details for row 11.2' })
      ).toBeVisible()
      expect(disclosure).toHaveAttribute('aria-expanded', 'true')
      await user.click(expandTag)
      expect(expandTag).toHaveAttribute('aria-expanded', 'false')
      expect(disclosure).toHaveAttribute('aria-expanded', 'true')
      await user.click(expandTag)
      await user.click(screen.getByRole('button', { name: 'Columns' }))
      await user.click(
        await screen.findByRole('menuitemcheckbox', { name: 'No.' })
      )
      await user.keyboard('{Escape}')
      expect(
        screen.queryByRole('button', { name: 'Show ID for row 11.2' })
      ).toBeNull()
      expect(
        screen.getByRole('button', { name: 'Details for row 11.2' })
      ).toBeVisible()
      width = 2000
      act(() => resize())
      expect(header('priority')).toBeVisible()
      expect(header('weight')).toBeVisible()
      expect(header('name')?.style.width).toBe('300px')
      expect(disclosure).not.toBeInTheDocument()
    } finally {
      vi.unstubAllGlobals()
    }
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
