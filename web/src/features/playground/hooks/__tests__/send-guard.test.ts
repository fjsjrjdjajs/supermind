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
import { act, renderHook } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, describe, expect, test, vi } from 'vitest'

import type { Message } from '../../types'
import { usePlaygroundConversation } from '../use-playground-conversation'

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))

// A finished exchange, as a saved conversation opens.
const HISTORY: Message[] = [
  {
    key: 'q1',
    from: 'user',
    versions: [{ id: 'q1v', content: 'Hello' }],
    status: 'complete',
  },
  {
    key: 'a1',
    from: 'assistant',
    versions: [{ id: 'a1v', content: 'Hi' }],
    status: 'complete',
  },
]

function renderConversation(canSend: boolean, messages = HISTORY) {
  const forkAndRegenerate = vi.fn().mockResolvedValue(true)
  const sendChat = vi.fn()
  const updateMessages = vi.fn()
  const { result } = renderHook(() =>
    usePlaygroundConversation({
      messages,
      updateMessages,
      sendChat,
      forkAndRegenerate,
      canSend,
    })
  )
  return { result, sendChat, updateMessages, forkAndRegenerate }
}

afterEach(() => {
  vi.mocked(toast.error).mockClear()
})

describe('without a model of the chosen group', () => {
  test('a new message is refused, and the history stays as it was', () => {
    const { result, sendChat, updateMessages } = renderConversation(false)

    act(() => result.current.handleSendMessage('Code'))

    expect(sendChat).not.toHaveBeenCalled()
    expect(updateMessages).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith('Choose a model to send a message')
  })

  test('regenerating an answer is refused', () => {
    const { result, sendChat, updateMessages } = renderConversation(false)

    act(() => result.current.handleRegenerateMessage(HISTORY[1]))

    expect(sendChat).not.toHaveBeenCalled()
    expect(updateMessages).not.toHaveBeenCalled()
  })

  test('an edit sent for an answer stays in the editor; saving it alone still works', () => {
    const { result, sendChat, updateMessages } = renderConversation(false)
    act(() => result.current.handleEditMessage(HISTORY[0]))

    act(() => result.current.applyEdit('Hello again', true))
    expect(result.current.editingMessageKey).toBe('q1')
    expect(updateMessages).not.toHaveBeenCalled()

    act(() => result.current.applyEdit('Hello again', false))
    expect(result.current.editingMessageKey).toBeNull()
    expect(updateMessages).toHaveBeenCalledTimes(1)
    expect(sendChat).not.toHaveBeenCalled()
  })
})

test('with a model, a new message is added and sent', () => {
  const { result, sendChat, updateMessages } = renderConversation(true)

  act(() => result.current.handleSendMessage('Code'))

  expect(updateMessages).toHaveBeenCalledTimes(1)
  expect(sendChat).toHaveBeenCalledTimes(1)
  expect(toast.error).not.toHaveBeenCalled()
})

test('retrying a long saved prompt keeps later replies and the open editor', () => {
  const saved = [
    { ...HISTORY[0], versions: [{ id: 'old', content: '😀'.repeat(20_001) }] },
    HISTORY[1],
    { ...HISTORY[0], key: 'q2' },
    { ...HISTORY[1], key: 'a2' },
  ]
  const { result, sendChat, updateMessages } = renderConversation(true, saved)
  act(() => result.current.handleEditMessage(saved[2]))
  const discard = vi.fn()
  act(() => result.current.handleRegenerateMessage(saved[0], discard))
  act(() => result.current.handleRegenerateMessage(saved[1]))
  expect(result.current.editingMessageKey).toBe('q2')
  expect(discard).not.toHaveBeenCalled()
  expect(updateMessages).not.toHaveBeenCalled()
  expect(sendChat).not.toHaveBeenCalled()
  expect(toast.error).toHaveBeenCalledTimes(2)

  act(() => result.current.handleRegenerateMessage(saved[3]))
  expect(sendChat).toHaveBeenCalledTimes(1)
  act(() => result.current.handleSendMessage('Another question'))
  expect(sendChat).toHaveBeenCalledTimes(2)
})

test('resubmitting the last unanswered question only branches when it has saved versions', async () => {
  for (const withHistory of [false, true]) {
    const versions = [...HISTORY[0].versions]
    if (withHistory) versions.push({ id: 'old', content: 'Old draft' })
    const prompt = { ...HISTORY[0], versions }
    const { result, sendChat, updateMessages, forkAndRegenerate } =
      renderConversation(true, [prompt])
    act(() => result.current.handleEditMessage(prompt))
    await act(async () => result.current.applyEdit('Updated', true))
    const expected = [
      expect.objectContaining({
        versions: [expect.objectContaining({ content: 'Updated' })],
      }),
      expect.objectContaining({ status: 'loading' }),
    ]
    if (withHistory) {
      expect(forkAndRegenerate).toHaveBeenCalledExactlyOnceWith(expected)
      expect(updateMessages).not.toHaveBeenCalled()
      expect(sendChat).not.toHaveBeenCalled()
    } else {
      expect(forkAndRegenerate).not.toHaveBeenCalled()
      expect(updateMessages).toHaveBeenCalledExactlyOnceWith(expected)
      expect(sendChat).toHaveBeenCalledExactlyOnceWith(expected)
    }
  }
})

test('retrying the last answer with saved versions leaves every version in the original conversation', async () => {
  const versions = [
    { id: 'first', content: 'First answer' },
    { id: 'older', content: 'Older answer' },
  ]
  const saved = [HISTORY[0], { ...HISTORY[1], versions }]
  const { result, sendChat, updateMessages, forkAndRegenerate } =
    renderConversation(true, saved)
  await act(async () => result.current.handleRegenerateMessage(saved[1]))
  expect(updateMessages).not.toHaveBeenCalled()
  expect(sendChat).not.toHaveBeenCalled()
  expect(forkAndRegenerate).toHaveBeenCalledExactlyOnceWith([
    HISTORY[0],
    expect.objectContaining({ status: 'loading' }),
  ])
  expect(saved[1].versions.map((v) => v.content)).toEqual([
    'First answer',
    'Older answer',
  ])
})
