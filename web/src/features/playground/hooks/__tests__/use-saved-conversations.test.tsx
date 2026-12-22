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
import { act, renderHook, waitFor } from '@testing-library/react'
import { AxiosError, type AxiosResponse } from 'axios'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { handleServerError } from '@/lib/handle-server-error'
import { useAuthStore } from '@/stores/auth-store'

import {
  createSavedConversation,
  deleteSavedConversation,
  getSavedConversation,
  listSavedConversations,
  updateSavedConversation,
} from '../../api'
import { STORAGE_KEYS } from '../../constants'
import {
  ARRIVING_ANSWER_SAVE_INTERVAL_MS,
  CONVERSATION_SAVE_DELAY_MS,
} from '../../lib'
import { STORAGE_VERSION } from '../../lib/storage/storage-schema'
import type {
  Message,
  SavedConversation,
  SavedConversationDetail,
} from '../../types'
import {
  savedConversationsQueryKey,
  useSavedConversations,
} from '../use-saved-conversations'

vi.mock('../../api', () => ({
  createSavedConversation: vi.fn(),
  deleteSavedConversation: vi.fn(),
  getSavedConversation: vi.fn(),
  listSavedConversations: vi.fn(),
  updateSavedConversation: vi.fn(),
}))
vi.mock('@/lib/handle-server-error', () => ({ handleServerError: vi.fn() }))

const USER = { id: 7, username: 'alice', role: 1 }
// The conversation the chat showed last, kept in this browser.
const LAST_SHOWN_ID = 42
const OTHER_ID = 40
const HTTP_NOT_FOUND = 404
const HTTP_CONFLICT = 409
const MESSAGES_KEY = `${STORAGE_KEYS.MESSAGES}:${USER.id}`
const ACTIVE_KEY = `${STORAGE_KEYS.ACTIVE_CONVERSATION}:${USER.id}`

function messages(...contents: string[]): Message[] {
  return contents.map((content, index) => ({
    key: `m${index}`,
    from: index % 2 === 0 ? 'user' : 'assistant',
    versions: [{ id: `v${index}`, content }],
    status: 'complete',
  }))
}

/** A question with its answer still arriving, as far as `content`. */
function arriving(content: string): Message[] {
  const list = messages('Question', content)
  list[1] = { ...list[1], status: content ? 'streaming' : 'loading' }
  return list
}

function summary(fields: {
  id: number
  title: string
  revision: number
}): SavedConversation {
  return { ...fields, created_at: 1, updated_at: fields.revision }
}

function notFound() {
  return new AxiosError(
    'Request failed with status code 404',
    'ERR_BAD_REQUEST',
    undefined,
    undefined,
    {
      status: HTTP_NOT_FOUND,
      data: { success: false, code: 'PLAYGROUND_CONVERSATION_NOT_FOUND' },
    } as AxiosResponse
  )
}

function conflict(code: string) {
  return new AxiosError(
    'Request failed with status code 409',
    'ERR_BAD_REQUEST',
    undefined,
    undefined,
    {
      status: HTTP_CONFLICT,
      data: { success: false, code, message: `${code} text` },
    } as AxiosResponse
  )
}

function store(key: string, data: unknown) {
  localStorage.setItem(key, JSON.stringify({ version: STORAGE_VERSION, data }))
}

function renderSavedConversations() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const replaceMessages = vi.fn<(messages: Message[]) => void>()
  const view = renderHook(() => useSavedConversations({ replaceMessages }), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  })
  return { ...view, client, replaceMessages }
}

/** The hook with the conversation shown last open, at revision 3. */
async function renderWithOpenConversation() {
  store(ACTIVE_KEY, LAST_SHOWN_ID)
  vi.mocked(getSavedConversation).mockResolvedValue({
    ...summary({ id: LAST_SHOWN_ID, title: 'Question', revision: 3 }),
    messages: messages('Question'),
  })
  const view = renderSavedConversations()
  await waitFor(() => expect(view.result.current.activeId).toBe(LAST_SHOWN_ID))
  await waitFor(() =>
    expect(view.result.current.isLoadingConversation).toBe(false)
  )
  return view
}

beforeEach(() => {
  localStorage.clear()
  useAuthStore.getState().auth.setUser(USER)
  vi.mocked(listSavedConversations).mockResolvedValue([])
})

afterEach(() => {
  vi.useRealTimers()
  useAuthStore.getState().auth.setUser(null)
  vi.resetAllMocks()
})

describe('useSavedConversations', () => {
  test('moves a history kept in this browser to the server once', async () => {
    const legacy = messages('Hello', 'Hi there')
    store(MESSAGES_KEY, legacy)
    const created = summary({ id: 41, title: 'Hello', revision: 1 })
    vi.mocked(createSavedConversation).mockResolvedValue(created)

    const { result, replaceMessages } = renderSavedConversations()

    await waitFor(() => expect(result.current.activeId).toBe(created.id))
    expect(createSavedConversation).toHaveBeenCalledTimes(1)
    expect(createSavedConversation).toHaveBeenCalledWith({
      title: 'Hello',
      messages: legacy,
    })
    expect(replaceMessages).toHaveBeenCalledWith(legacy)
    // A second tab finds nothing left to move.
    expect(localStorage.getItem(MESSAGES_KEY)).toBeNull()
    expect(JSON.parse(localStorage.getItem(ACTIVE_KEY) ?? 'null')).toEqual({
      version: STORAGE_VERSION,
      data: created.id,
    })
  })

  test('keeps the history in this browser when the move fails', async () => {
    const legacy = messages('Hello', 'Hi there')
    store(MESSAGES_KEY, legacy)
    vi.mocked(createSavedConversation).mockRejectedValue(
      new Error('Network Error')
    )

    const { result } = renderSavedConversations()

    await waitFor(() => expect(result.current.issue?.kind).toBe('failed'))
    await waitFor(() =>
      expect(localStorage.getItem(MESSAGES_KEY)).not.toBeNull()
    )
    expect(result.current.activeId).toBeNull()
  })

  test('opens the conversation shown last', async () => {
    store(ACTIVE_KEY, LAST_SHOWN_ID)
    const saved = messages('Question', 'Answer')
    vi.mocked(getSavedConversation).mockResolvedValue({
      ...summary({ id: LAST_SHOWN_ID, title: 'Question', revision: 3 }),
      messages: saved,
    })

    const { result, replaceMessages } = renderSavedConversations()

    await waitFor(() =>
      expect(result.current.isLoadingConversation).toBe(false)
    )
    expect(getSavedConversation).toHaveBeenCalledWith(LAST_SHOWN_ID)
    expect(result.current.activeId).toBe(LAST_SHOWN_ID)
    expect(replaceMessages).toHaveBeenLastCalledWith(saved)
  })

  test('starts a new chat when the last conversation is gone', async () => {
    store(ACTIVE_KEY, LAST_SHOWN_ID)
    vi.mocked(getSavedConversation).mockRejectedValue(notFound())

    const { result, replaceMessages } = renderSavedConversations()

    await waitFor(() =>
      expect(result.current.isLoadingConversation).toBe(false)
    )
    expect(result.current.activeId).toBeNull()
    expect(replaceMessages).toHaveBeenLastCalledWith([])
    expect(localStorage.getItem(ACTIVE_KEY)).toBeNull()
    // Deleted in another tab: nothing to report.
    expect(handleServerError).not.toHaveBeenCalled()
  })

  test('reports a conversation the user picked that is gone', async () => {
    const { result } = renderSavedConversations()
    await waitFor(() =>
      expect(result.current.isLoadingConversation).toBe(false)
    )
    vi.mocked(getSavedConversation).mockRejectedValue(notFound())

    await act(() => result.current.openConversation(LAST_SHOWN_ID))

    expect(handleServerError).toHaveBeenCalledTimes(1)
    expect(result.current.activeId).toBeNull()
  })

  // Closing the tab runs no cleanup: the server must already hold the
  // question and the answer as far as it came.
  test('saves the question when its answer starts and the answer as it arrives', async () => {
    const created = summary({ id: 43, title: 'Question', revision: 1 })
    vi.mocked(createSavedConversation).mockResolvedValue(created)
    vi.mocked(updateSavedConversation).mockImplementation(
      async (id, revision, input) => ({
        ...summary({ id, title: input.title, revision: revision + 1 }),
      })
    )
    const { result, client } = renderSavedConversations()
    await waitFor(() =>
      expect(result.current.isLoadingConversation).toBe(false)
    )
    await waitFor(() =>
      expect(client.getQueryData(savedConversationsQueryKey(USER.id))).toEqual(
        []
      )
    )

    vi.useFakeTimers()
    act(() => result.current.scheduleSave(arriving('')))
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(createSavedConversation).toHaveBeenCalledTimes(1)
    const question = vi.mocked(createSavedConversation).mock.calls[0][0]
    expect(question.title).toBe('Question')
    expect(question.messages[0].versions[0].content).toBe('Question')
    // Nothing arrived yet: a reload shows the answer as interrupted, with no
    // response time since it had not ended.
    expect(question.messages[1]).toMatchObject({
      status: 'complete',
      interrupted: true,
    })
    expect(question.messages[1].versions[0].content).toBe('')
    expect(question.messages[1].durationMs).toBeUndefined()

    // A quick reload should already have the first visible part of the answer.
    act(() => result.current.scheduleSave(arriving('Par')))
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(updateSavedConversation).toHaveBeenCalledTimes(1)
    const [id, revision, first] = vi.mocked(updateSavedConversation).mock
      .calls[0]
    expect([id, revision]).toEqual([created.id, created.revision])
    expect(first.messages[1].versions[0].content).toBe('Par')
    expect(first.messages[1].interrupted).toBe(true)

    // Subsequent chunks within the interval go out together at its end.
    await act(() => vi.advanceTimersByTimeAsync(1000))
    act(() => result.current.scheduleSave(arriving('Partial')))
    await act(() =>
      vi.advanceTimersByTimeAsync(ARRIVING_ANSWER_SAVE_INTERVAL_MS - 1001)
    )
    expect(updateSavedConversation).toHaveBeenCalledTimes(1)
    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(updateSavedConversation).toHaveBeenCalledTimes(2)
    const [, nextRevision, partial] = vi.mocked(updateSavedConversation).mock
      .calls[1]
    expect(nextRevision).toBe(created.revision + 1)
    expect(partial.messages[1].interrupted).toBe(true)
    expect(partial.messages[1].versions[0].content).toBe('Partial')
    expect(partial.messages[1].status).toBe('complete')
    expect(partial.messages[1].durationMs).toBeUndefined()

    // The whole answer is saved as soon as it ends.
    const complete = messages('Question', 'Answer')
    act(() => result.current.scheduleSave(complete))
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(updateSavedConversation).toHaveBeenCalledTimes(3)
    expect(vi.mocked(updateSavedConversation).mock.calls[2]).toEqual([
      created.id,
      created.revision + 2,
      { title: 'Question', messages: complete },
    ])
    // Nothing more goes out for it.
    await act(() =>
      vi.advanceTimersByTimeAsync(ARRIVING_ANSWER_SAVE_INTERVAL_MS * 2)
    )
    expect(updateSavedConversation).toHaveBeenCalledTimes(3)
    vi.useRealTimers()

    await waitFor(() => expect(result.current.activeId).toBe(created.id))
    // Reopened after a reload, the chat shows this conversation.
    expect(
      JSON.parse(localStorage.getItem(ACTIVE_KEY) ?? 'null')
    ).toMatchObject({ data: created.id })
  })

  test('saves an answer that stalls as far as it came', async () => {
    vi.mocked(createSavedConversation).mockResolvedValue(
      summary({ id: 45, title: 'Question', revision: 1 })
    )
    vi.mocked(updateSavedConversation).mockImplementation(
      async (id, revision, input) => ({
        ...summary({ id, title: input.title, revision: revision + 1 }),
      })
    )
    const { result } = renderSavedConversations()
    await waitFor(() =>
      expect(result.current.isLoadingConversation).toBe(false)
    )

    vi.useFakeTimers()
    act(() => result.current.scheduleSave(arriving('')))
    act(() => result.current.scheduleSave(arriving('Long')))
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(createSavedConversation).toHaveBeenCalledTimes(1)
    const first = vi.mocked(createSavedConversation).mock.calls[0][0]
    expect(first.messages[1].versions[0].content).toBe('Long')
    expect(first.messages[1].interrupted).toBe(true)
    act(() => result.current.scheduleSave(arriving('Long part')))
    // The answer then waits, with no new chunk to trigger a save.
    await act(() =>
      vi.advanceTimersByTimeAsync(ARRIVING_ANSWER_SAVE_INTERVAL_MS)
    )

    expect(updateSavedConversation).toHaveBeenCalledTimes(1)
    const sent = vi.mocked(updateSavedConversation).mock.calls[0][2]
    expect(sent.messages[1].versions[0].content).toBe('Long part')
  })

  test('stops saving the arriving answer while the server has no room', async () => {
    vi.mocked(createSavedConversation)
      .mockRejectedValueOnce(conflict('PLAYGROUND_CONVERSATION_LIMIT'))
      .mockResolvedValueOnce(
        summary({ id: 46, title: 'Question', revision: 1 })
      )
    const { result } = renderSavedConversations()
    await waitFor(() =>
      expect(result.current.isLoadingConversation).toBe(false)
    )

    vi.useFakeTimers()
    act(() => result.current.scheduleSave(arriving('')))
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(result.current.issue?.kind).toBe('full')
    for (const text of ['Part', 'Part two', 'Part three']) {
      act(() => result.current.scheduleSave(arriving(text)))
      await act(() =>
        vi.advanceTimersByTimeAsync(ARRIVING_ANSWER_SAVE_INTERVAL_MS)
      )
    }
    expect(createSavedConversation).toHaveBeenCalledTimes(1)

    // Tried again once the answer ends.
    act(() => result.current.scheduleSave(messages('Question', 'Answer')))
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(createSavedConversation).toHaveBeenCalledTimes(2)
  })

  test('lists a save that lands before the first list', async () => {
    // The list request leaves first but answers after the save, without it.
    let answerList: (list: SavedConversation[]) => void = () => {}
    vi.mocked(listSavedConversations).mockImplementation(
      () =>
        new Promise((resolve) => {
          answerList = resolve
        })
    )
    store(MESSAGES_KEY, messages('Hello', 'Hi there'))
    const created = summary({ id: 41, title: 'Hello', revision: 1 })
    vi.mocked(createSavedConversation).mockResolvedValue(created)

    const { result, client } = renderSavedConversations()
    await waitFor(() => expect(result.current.activeId).toBe(created.id))
    act(() => answerList([]))

    await waitFor(() =>
      expect(client.getQueryData(savedConversationsQueryKey(USER.id))).toEqual([
        created,
      ])
    )
    expect(listSavedConversations).toHaveBeenCalledTimes(1)
  })

  test.each(['read', 'delete'])(
    'after a failed %s the original conversation can still save',
    async (operation) => {
      const { result, replaceMessages } = await renderWithOpenConversation()
      const failure = new AxiosError('Network Error', 'ERR_NETWORK')
      if (operation === 'read') {
        vi.mocked(getSavedConversation).mockRejectedValueOnce(failure)
        await act(() => result.current.openConversation(OTHER_ID))
      } else {
        vi.mocked(deleteSavedConversation).mockRejectedValueOnce(failure)
        await act(() => result.current.deleteConversation(LAST_SHOWN_ID))
      }
      expect(handleServerError).toHaveBeenCalledWith(failure)
      expect(result.current.activeId).toBe(LAST_SHOWN_ID)
      expect(result.current.isLoadingConversation).toBe(false)
      expect(replaceMessages).toHaveBeenCalledTimes(1)
      vi.mocked(updateSavedConversation).mockResolvedValueOnce(
        summary({ id: LAST_SHOWN_ID, title: 'Updated', revision: 4 })
      )
      act(() => result.current.scheduleSave(messages('Updated')))
      await act(() => result.current.startNewConversation())
      expect(updateSavedConversation).toHaveBeenCalledWith(
        LAST_SHOWN_ID,
        3,
        expect.objectContaining({ title: 'Updated' })
      )
    }
  )

  test('deleting the open conversation starts a new chat', async () => {
    store(ACTIVE_KEY, LAST_SHOWN_ID)
    const open = summary({ id: LAST_SHOWN_ID, title: 'Question', revision: 3 })
    const other = summary({ id: 40, title: 'Older', revision: 2 })
    vi.mocked(listSavedConversations).mockResolvedValue([open, other])
    vi.mocked(getSavedConversation).mockResolvedValue({
      ...open,
      messages: messages('Question', 'Answer'),
    })
    vi.mocked(deleteSavedConversation).mockResolvedValue()

    const { result, client, replaceMessages } = renderSavedConversations()
    await waitFor(() => expect(result.current.activeId).toBe(open.id))
    await waitFor(() =>
      expect(result.current.conversationsQuery.isSuccess).toBe(true)
    )

    await act(() => result.current.deleteConversation(open.id))

    expect(deleteSavedConversation).toHaveBeenCalledWith(open.id)
    expect(result.current.activeId).toBeNull()
    expect(replaceMessages).toHaveBeenLastCalledWith([])
    expect(client.getQueryData(savedConversationsQueryKey(USER.id))).toEqual([
      other,
    ])
  })
  test('keeps the browser copy until the history reaches the server', async () => {
    const legacy = messages('Hello', 'Hi there')
    store(MESSAGES_KEY, legacy)
    const created = summary({ id: 41, title: 'Hello', revision: 1 })
    vi.mocked(createSavedConversation)
      .mockRejectedValueOnce(new AxiosError('Network Error', 'ERR_NETWORK'))
      .mockResolvedValueOnce(created)

    const { result } = renderSavedConversations()
    await waitFor(() =>
      expect(localStorage.getItem(MESSAGES_KEY)).not.toBeNull()
    )

    act(() => result.current.retrySave())

    await waitFor(() => expect(result.current.activeId).toBe(created.id))
    // Otherwise the next visit would move it to the server a second time.
    expect(localStorage.getItem(MESSAGES_KEY)).toBeNull()
    expect(createSavedConversation).toHaveBeenCalledTimes(2)
  })

  test('saves the open conversation before opening another', async () => {
    const { result } = await renderWithOpenConversation()
    vi.mocked(updateSavedConversation).mockResolvedValue(
      summary({ id: LAST_SHOWN_ID, title: 'Question', revision: 4 })
    )
    let answerOther: (conversation: SavedConversationDetail) => void = () => {}
    vi.mocked(getSavedConversation).mockImplementation(
      () =>
        new Promise((resolve) => {
          answerOther = resolve
        })
    )

    act(() => result.current.scheduleSave(messages('Question', 'Answer')))
    act(() => void result.current.openConversation(OTHER_ID))

    await waitFor(() =>
      expect(getSavedConversation).toHaveBeenCalledWith(OTHER_ID)
    )
    expect(updateSavedConversation).toHaveBeenCalledTimes(1)
    // The input stays closed until the other conversation is shown.
    expect(result.current.isLoadingConversation).toBe(true)
    act(() =>
      answerOther({
        ...summary({ id: OTHER_ID, title: 'Older', revision: 2 }),
        messages: messages('Older'),
      })
    )
    await waitFor(() => expect(result.current.activeId).toBe(OTHER_ID))
    expect(result.current.isLoadingConversation).toBe(false)
  })

  test.each([200, HTTP_CONFLICT])(
    'waits for an in-flight save before starting a new chat (HTTP %i)',
    async (status) => {
      const { result, replaceMessages } = await renderWithOpenConversation()
      let finishSave!: () => void
      const pending = new Promise<void>((resolve) => {
        finishSave = resolve
      })
      vi.mocked(updateSavedConversation).mockImplementationOnce(async () => {
        await pending
        if (status === HTTP_CONFLICT) {
          throw conflict('PLAYGROUND_CONVERSATION_STALE')
        }
        return summary({ id: LAST_SHOWN_ID, title: 'Mine', revision: 4 })
      })

      vi.useFakeTimers()
      act(() => result.current.scheduleSave(messages('Mine')))
      await act(() => vi.advanceTimersByTimeAsync(CONVERSATION_SAVE_DELAY_MS))
      expect(updateSavedConversation).toHaveBeenCalledTimes(1)

      let leaving!: Promise<void>
      await act(async () => {
        leaving = result.current.startNewConversation()
      })
      const activeWhileSaving = result.current.activeId
      await act(async () => {
        finishSave()
        await leaving
      })

      expect(activeWhileSaving).toBe(LAST_SHOWN_ID)
      expect(updateSavedConversation).toHaveBeenCalledTimes(1)
      expect(result.current.isLoadingConversation).toBe(false)
      if (status === HTTP_CONFLICT) {
        expect(result.current.activeId).toBe(LAST_SHOWN_ID)
        expect(result.current.issue?.kind).toBe('stale')
        expect(replaceMessages).not.toHaveBeenCalledWith([])
      } else {
        expect(result.current.activeId).toBeNull()
        expect(result.current.issue).toBeNull()
        expect(replaceMessages).toHaveBeenLastCalledWith([])
      }
    }
  )

  test('stays on a conversation whose last changes were refused', async () => {
    const { result } = await renderWithOpenConversation()
    vi.mocked(updateSavedConversation).mockRejectedValue(
      conflict('PLAYGROUND_CONVERSATION_STALE')
    )
    vi.mocked(getSavedConversation).mockClear()

    act(() => result.current.scheduleSave(messages('Question', 'Answer')))
    await act(() => result.current.openConversation(OTHER_ID))

    expect(getSavedConversation).not.toHaveBeenCalled()
    expect(result.current.activeId).toBe(LAST_SHOWN_ID)
    expect(result.current.issue?.kind).toBe('stale')
    expect(result.current.isLoadingConversation).toBe(false)
  })

  test('discarding stale changes shows the saved copy', async () => {
    const { result, replaceMessages } = await renderWithOpenConversation()
    vi.mocked(updateSavedConversation).mockRejectedValue(
      conflict('PLAYGROUND_CONVERSATION_STALE')
    )
    act(() => result.current.scheduleSave(messages('Question', 'Mine')))
    await waitFor(() => expect(result.current.issue?.kind).toBe('stale'))
    const theirs = messages('Question', 'Theirs')
    vi.mocked(getSavedConversation).mockResolvedValue({
      ...summary({ id: LAST_SHOWN_ID, title: 'Question', revision: 4 }),
      messages: theirs,
    })

    act(() => result.current.discardChanges())

    await waitFor(() => expect(result.current.issue).toBeNull())
    await waitFor(() =>
      expect(replaceMessages).toHaveBeenLastCalledWith(theirs)
    )
    expect(result.current.activeId).toBe(LAST_SHOWN_ID)
  })

  test('a failed load keeps the conversation for the next visit', async () => {
    store(ACTIVE_KEY, LAST_SHOWN_ID)
    vi.mocked(getSavedConversation).mockRejectedValue(
      new AxiosError('Network Error', 'ERR_NETWORK')
    )

    const { result } = renderSavedConversations()

    await waitFor(() =>
      expect(result.current.isLoadingConversation).toBe(false)
    )
    expect(handleServerError).toHaveBeenCalledTimes(1)
    expect(result.current.activeId).toBeNull()
    expect(JSON.parse(localStorage.getItem(ACTIVE_KEY) ?? 'null')).toEqual({
      version: STORAGE_VERSION,
      data: LAST_SHOWN_ID,
    })
  })

  test('leaving the chat mid-answer keeps the answer as far as it came', async () => {
    const created = summary({ id: 44, title: 'Question', revision: 1 })
    vi.mocked(createSavedConversation).mockResolvedValue(created)
    vi.mocked(updateSavedConversation).mockImplementation(
      async (id, revision, input) => ({
        ...summary({ id, title: input.title, revision: revision + 1 }),
      })
    )
    const { result, unmount } = renderSavedConversations()
    await waitFor(() =>
      expect(result.current.isLoadingConversation).toBe(false)
    )
    vi.useFakeTimers()
    act(() => result.current.scheduleSave(arriving('')))
    await act(() => vi.advanceTimersByTimeAsync(0))
    act(() => result.current.scheduleSave(arriving('Par')))
    await act(() => vi.advanceTimersByTimeAsync(0))
    // Within the interval: the next save is planned, not sent.
    act(() => result.current.scheduleSave(arriving('Partial')))

    unmount()
    await act(() =>
      vi.advanceTimersByTimeAsync(ARRIVING_ANSWER_SAVE_INTERVAL_MS * 2)
    )

    expect(updateSavedConversation).toHaveBeenCalledTimes(2)
    const sent = vi.mocked(updateSavedConversation).mock.calls[1][2]
    expect(sent.messages[1].interrupted).toBe(true)
    expect(sent.messages.map((message) => message.versions[0].content)).toEqual(
      ['Question', 'Partial']
    )
    expect(sent.messages[1].status).toBe('complete')
    // Leaving is when the answer stopped.
    expect(sent.messages[1].durationMs).toEqual(expect.any(Number))
  })

  test('signing out drops changes not sent yet', async () => {
    const { result } = renderSavedConversations()
    await waitFor(() =>
      expect(result.current.isLoadingConversation).toBe(false)
    )
    vi.useFakeTimers()
    act(() => result.current.scheduleSave(messages('Question', 'Answer')))

    act(() => useAuthStore.getState().auth.setUser(null))
    await act(() => vi.advanceTimersByTimeAsync(CONVERSATION_SAVE_DELAY_MS * 2))

    // Its requests would no longer be this user's.
    expect(createSavedConversation).not.toHaveBeenCalled()
  })
})
