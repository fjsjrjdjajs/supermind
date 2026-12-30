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
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import type { SavedConversation } from '../../../types'
import {
  ConversationList,
  type ConversationListProps,
} from '../conversation-list'

// Local times: the list groups by the viewer's calendar day.
const NOW = new Date('2026-12-10T12:00:00')

const MS_PER_SECOND = 1000

function conversation(fields: {
  id: number
  title: string
  updated: string
}): SavedConversation {
  const unix = Math.floor(new Date(fields.updated).getTime() / MS_PER_SECOND)
  return {
    id: fields.id,
    title: fields.title,
    revision: 1,
    created_at: unix,
    updated_at: unix,
  }
}

const TODAY = conversation({
  id: 30,
  title: 'Refund policy draft',
  updated: '2026-12-10T11:00:00',
})
const YESTERDAY = conversation({
  id: 20,
  title: 'SQL index question',
  updated: '2026-12-09T18:00:00',
})
const UNTITLED = conversation({
  id: 10,
  title: '',
  updated: '2026-11-30T09:00:00',
})
const CONVERSATIONS = [TODAY, YESTERDAY, UNTITLED]

function renderList(props: Partial<ConversationListProps> = {}) {
  const handlers = {
    onRetry: vi.fn(),
    onSelect: vi.fn(),
    onNew: vi.fn(),
    onDelete: vi.fn(),
  }
  const listProps = {
    conversations: CONVERSATIONS,
    isLoading: false,
    isError: false,
    activeId: TODAY.id,
    ...handlers,
    ...props,
  }
  const view = render(<ConversationList {...listProps} />)
  return {
    ...handlers,
    ...view,
    rerenderList: (next: Partial<ConversationListProps>) =>
      view.rerender(<ConversationList {...listProps} {...next} />),
  }
}

/** The button that opens the conversation with this title, in a list item. */
function openButton(title: string, container: HTMLElement = document.body) {
  const item = within(container)
    .getAllByRole('listitem')
    .find((listItem) => within(listItem).queryByText(title) !== null)
  if (!item) throw new Error(`No conversation titled "${title}"`)
  return within(item).getAllByRole('button')[0]
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('ConversationList', () => {
  test('groups conversations by day and marks the open one', () => {
    renderList()

    const today = screen.getByRole('group', { name: 'Today' })
    const yesterday = screen.getByRole('group', { name: 'Yesterday' })
    const earlier = screen.getByRole('group', { name: 'Earlier' })

    expect(openButton(TODAY.title, today)).toHaveAttribute(
      'aria-current',
      'true'
    )
    expect(openButton(YESTERDAY.title, yesterday)).not.toHaveAttribute(
      'aria-current'
    )
    // A conversation saved before it had a title still has a name.
    expect(openButton('New chat', earlier)).toBeInTheDocument()
  })

  test('distinguishes identical titles and times when opening or deleting branches', async () => {
    const user = userEvent.setup()
    const { onSelect, onDelete } = renderList({
      conversations: [{ ...TODAY, id: 31 }, TODAY],
    })
    await user.click(
      screen.getByRole('button', { name: /^Refund policy draft #31/ })
    )
    expect(onSelect).toHaveBeenCalledWith(31)
    await user.click(
      screen.getByRole('button', {
        name: 'Delete conversation: Refund policy draft #30',
      })
    )
    const dialog = screen.getByRole('alertdialog')
    expect(dialog).toHaveAccessibleName(
      'Delete conversation “Refund policy draft #30”?'
    )
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))
    expect(onDelete).toHaveBeenCalledWith(30)
  })

  test('opens a conversation and starts a new one', async () => {
    const user = userEvent.setup()
    const { onSelect, onNew } = renderList()

    await user.click(openButton(YESTERDAY.title))
    expect(onSelect).toHaveBeenCalledWith(YESTERDAY.id)

    await user.click(screen.getByRole('button', { name: 'New chat' }))
    expect(onNew).toHaveBeenCalledTimes(1)
  })

  test('filters by title and says when nothing matches', async () => {
    const user = userEvent.setup()
    renderList()
    const search = screen.getByRole('searchbox', {
      name: 'Search conversations',
    })

    await user.type(search, 'sql')
    expect(screen.getByText(YESTERDAY.title)).toBeInTheDocument()
    expect(screen.queryByText(TODAY.title)).not.toBeInTheDocument()

    await user.clear(search)
    await user.type(search, 'nothing like this')
    expect(
      screen.getByText('No conversations match your search.')
    ).toBeInTheDocument()
  })

  test('deletes only after the confirmation', async () => {
    const user = userEvent.setup()
    const { onDelete, rerenderList } = renderList()

    await user.click(
      screen.getByRole('button', {
        name: `Delete conversation: ${YESTERDAY.title}`,
      })
    )
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveAccessibleName(
      `Delete conversation “${YESTERDAY.title}”?`
    )
    expect(dialog).toHaveAccessibleDescription(
      'It is removed from your saved conversations for good.'
    )
    expect(onDelete).not.toHaveBeenCalled()

    // An answer in the active conversation doesn't block deleting another.
    rerenderList({ isGenerating: true })
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))
    expect(onDelete).toHaveBeenCalledWith(YESTERDAY.id)
    // The deleted row's button goes away; focus lands on the search.
    await waitFor(() =>
      expect(
        screen.getByRole('searchbox', { name: 'Search conversations' })
      ).toHaveFocus()
    )
  })

  test('an answer starting with the delete dialog open blocks only confirmation until it ends', async () => {
    const user = userEvent.setup()
    const { onDelete, rerenderList } = renderList()
    await user.click(
      screen.getByRole('button', {
        name: `Delete conversation: ${TODAY.title}`,
      })
    )
    const dialog = within(await screen.findByRole('alertdialog'))
    const confirm = dialog.getByRole('button', { name: 'Delete' })
    const cancel = dialog.getByRole('button', { name: 'Cancel' })
    expect(confirm).toBeEnabled()

    rerenderList({ isGenerating: true })
    expect(confirm).toBeDisabled()
    expect(cancel).toBeEnabled()
    await user.click(confirm)
    expect(onDelete).not.toHaveBeenCalled()

    const updated = { ...TODAY, title: 'Updated refund policy' }
    rerenderList({ disabled: false, conversations: [updated] })
    expect(screen.getByText(updated.title)).toBeVisible()
    expect(confirm).toBeEnabled()
    expect(cancel).toBeEnabled()
    await user.click(confirm)
    expect(onDelete).toHaveBeenCalledExactlyOnceWith(TODAY.id)
  })

  test('a reply blocks deletion of that chat while other chats and New chat remain available', () => {
    renderList({ isGenerating: true })

    expect(openButton(YESTERDAY.title)).toBeEnabled()
    expect(screen.getByRole('button', { name: 'New chat' })).toBeEnabled()
    expect(openButton(TODAY.title)).toHaveTextContent('Generating response…')
    // The open conversation stays reachable, but cannot be deleted mid-answer.
    expect(openButton(TODAY.title)).toBeEnabled()
    expect(
      screen.getByRole('button', {
        name: `Delete conversation: ${TODAY.title}`,
      })
    ).toBeDisabled()
    expect(
      screen.getByRole('button', {
        name: `Delete conversation: ${YESTERDAY.title}`,
      })
    ).toBeEnabled()
  })

  test('says when there is nothing saved yet', () => {
    renderList({ conversations: [], activeId: null })
    expect(screen.getByText('No saved conversations yet.')).toBeInTheDocument()
  })

  test('shows no conversations while the list loads', () => {
    renderList({ conversations: undefined, isLoading: true })
    expect(screen.queryByRole('listitem')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New chat' })).toBeEnabled()
  })

  test('offers a retry when the list cannot load', async () => {
    const user = userEvent.setup()
    const { onRetry } = renderList({ conversations: undefined, isError: true })

    expect(screen.getByText('Could not load conversations')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })
})
