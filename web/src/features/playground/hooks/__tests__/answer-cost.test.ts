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
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { DEFAULT_CONFIG, DEFAULT_PARAMETER_ENABLED } from '../../constants'
import { appendUserMessagePair } from '../../lib'
import type { Message, MessageUsage } from '../../types'
import { useChatHandler } from '../use-chat-handler'
import { usePlaygroundState } from '../use-playground-state'

type StreamCallbacks = {
  onUpdate: (type: 'reasoning' | 'content', chunk: string) => void
  onUsage?: (usage: MessageUsage) => void
  onRequestId?: (requestId: string) => void
  onComplete: () => void
  onError: (error: string) => void
}

const history = vi.hoisted(() => ({
  composerKey: 0,
  open: vi.fn<(messages: Message[]) => void>(),
  scheduleSave: vi.fn(),
}))

vi.mock('../use-saved-conversations', () => ({
  useSavedConversations: ({
    replaceMessages,
  }: {
    replaceMessages: (messages: Message[]) => void
  }) => {
    history.open.mockImplementation((messages) => {
      history.composerKey++
      replaceMessages(messages)
    })
    return {
      composerKey: history.composerKey,
      scheduleSave: history.scheduleSave,
    }
  },
}))

const stream = vi.hoisted(() => ({
  callbacks: null as StreamCallbacks | null,
}))
const api = vi.hoisted(() => ({
  getRequestQuota: vi.fn<(requestId: string) => Promise<number | undefined>>(),
}))

vi.mock('../use-stream-request', () => ({
  useStreamRequest: () => ({
    sendStreamRequest: (_payload: unknown, callbacks: StreamCallbacks) => {
      stream.callbacks = callbacks
    },
    stopStream: () => undefined,
    isStreaming: false,
  }),
}))

vi.mock('../../api', () => ({
  getRequestQuota: api.getRequestQuota,
  sendChatCompletion: vi.fn(),
}))

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
  history.composerKey = 0
  history.scheduleSave.mockClear()
  api.getRequestQuota.mockReset()
  stream.callbacks = null
})

function renderChat() {
  let messages: Message[] = appendUserMessagePair([], 'Hello')
  const { result } = renderHook(() =>
    useChatHandler({
      config: { ...DEFAULT_CONFIG, model: 'gpt-5-mini', stream: true },
      parameterEnabled: DEFAULT_PARAMETER_ENABLED,
      onMessageUpdate: (updater) => {
        messages = updater(messages)
      },
    })
  )
  act(() => result.current.sendChat(messages))
  const answerKey = messages.at(-1)?.key
  return {
    answer: () => messages.find((message) => message.key === answerKey),
    callbacks: () => stream.callbacks as StreamCallbacks,
  }
}

test('writes the model, the tokens and the charged amount into the answer', async () => {
  // The usage log is written just after the last chunk, so the first
  // lookup finds nothing and the retry finds it.
  api.getRequestQuota
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce(6390)
  const chat = renderChat()

  act(() => {
    chat.callbacks().onRequestId?.('req-1')
    chat.callbacks().onUpdate('content', 'Hi')
    chat.callbacks().onUsage?.({
      model: 'gpt-5-mini',
      promptTokens: 478,
      completionTokens: 160,
    })
    chat.callbacks().onComplete()
  })
  await act(async () => {
    await vi.runAllTimersAsync()
  })

  expect(api.getRequestQuota).toHaveBeenCalledTimes(2)
  expect(api.getRequestQuota).toHaveBeenCalledWith('req-1')
  expect(chat.answer()).toMatchObject({
    requestId: 'req-1',
    usage: { model: 'gpt-5-mini', promptTokens: 478, completionTokens: 160 },
    quota: 6390,
  })
})

test('stops looking up after three attempts and shows no amount', async () => {
  api.getRequestQuota.mockResolvedValue(undefined)
  const chat = renderChat()

  act(() => {
    chat.callbacks().onRequestId?.('req-2')
    chat.callbacks().onComplete()
  })
  await act(async () => {
    await vi.runAllTimersAsync()
  })

  expect(api.getRequestQuota).toHaveBeenCalledTimes(3)
  expect(chat.answer()?.quota).toBeUndefined()
})

test('does not look up an answer that failed', async () => {
  const chat = renderChat()

  act(() => {
    chat.callbacks().onRequestId?.('req-3')
    chat.callbacks().onError('Upstream error')
  })
  await act(async () => {
    await vi.runAllTimersAsync()
  })

  expect(api.getRequestQuota).not.toHaveBeenCalled()
})

const saved: Message = {
  from: 'assistant',
  key: 'reply',
  status: 'complete',
  requestId: 'req-4',
  versions: [{ id: 'v1', content: 'Answer' }],
}

test('reopens the answer after a reload interrupted the cost lookup, without saving over a newer revision', async () => {
  const { result } = renderHook(usePlaygroundState)
  api.getRequestQuota.mockResolvedValue(0)
  await act(async () => history.open([saved]))
  expect(api.getRequestQuota).toHaveBeenCalledWith(saved.requestId)
  expect(result.current.messages).toEqual([{ ...saved, quota: 0 }])
  expect(history.scheduleSave).not.toHaveBeenCalled()
})

test('keeps stored costs and ignores missing, failed and unavailable charges', async () => {
  const { result } = renderHook(usePlaygroundState)
  const existing: Message[] = [
    { ...saved, quota: 0 },
    { ...saved, key: 'untracked', requestId: undefined },
    { ...saved, key: 'error', status: 'error' },
    { ...saved, key: 'user', from: 'user' },
  ]
  await act(async () => history.open(existing))
  expect(api.getRequestQuota).not.toHaveBeenCalled()
  api.getRequestQuota.mockRejectedValue(new Error('unavailable'))
  await act(async () => history.open([saved]))
  expect(result.current.messages).toEqual([saved])
  expect(api.getRequestQuota).toHaveBeenCalledTimes(1)
  expect(history.scheduleSave).not.toHaveBeenCalled()
})

test('a late cost from one chat cannot change another chat even with the same message key', async () => {
  const { result } = renderHook(usePlaygroundState)
  let resolve!: (quota: number) => void
  api.getRequestQuota.mockReturnValue(
    new Promise((done) => {
      resolve = done
    })
  )
  act(() => history.open([saved]))
  expect(api.getRequestQuota).toHaveBeenCalledTimes(1)
  const other = { ...saved, requestId: 'other', quota: 37 }
  act(() => history.open([other]))
  await act(async () => resolve(123))
  expect(result.current.messages).toEqual([other])
  expect(history.scheduleSave).not.toHaveBeenCalled()
})

test('limits a long history to one lookup for the latest missing charge', async () => {
  const { result } = renderHook(usePlaygroundState)
  const previous = { ...saved, key: 'first', requestId: 'old' }
  const last: Message = { ...saved, key: 'new', from: 'user' }
  api.getRequestQuota.mockResolvedValue(24)
  await act(async () => history.open([previous, saved, last]))
  expect(api.getRequestQuota).toHaveBeenCalledTimes(1)
  expect(api.getRequestQuota).toHaveBeenCalledWith(saved.requestId)
  expect(result.current.messages).toEqual([
    previous,
    { ...saved, quota: 24 },
    last,
  ])
  expect(history.scheduleSave).not.toHaveBeenCalled()
})

function renderPendingAnswer() {
  let resolve!: (quota: number) => void
  api.getRequestQuota.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done
    })
  )
  const { result } = renderHook(() => {
    const state = usePlaygroundState()
    const chat = useChatHandler({
      config: { ...DEFAULT_CONFIG, model: 'gpt-5-mini', stream: true },
      parameterEnabled: DEFAULT_PARAMETER_ENABLED,
      onMessageUpdate: state.updateMessages,
    })
    return { messages: state.messages, send: chat.sendChat }
  })
  const messages = appendUserMessagePair([], 'Question')
  act(() => history.open(messages))
  act(() => result.current.send(messages))
  const callbacks = stream.callbacks as StreamCallbacks
  act(() => {
    callbacks.onRequestId?.('live-answer')
    callbacks.onUpdate('content', 'Answer')
    callbacks.onComplete()
  })
  expect(api.getRequestQuota).toHaveBeenCalledWith('live-answer')
  history.scheduleSave.mockClear()
  return { result, resolve, key: messages[1].key }
}

test('the live charge still saves while the original conversation stays open', async () => {
  const { result, resolve } = renderPendingAnswer()
  await act(async () => resolve(42))
  expect(result.current.messages[1].quota).toBe(42)
  expect(history.scheduleSave).toHaveBeenCalledWith(result.current.messages)
})

test.each(['different', 'same'])(
  'late live cost does not save another conversation with %s keys',
  async (kind) => {
    const { result, resolve, key } = renderPendingAnswer()
    const other = { ...saved, key: kind === 'same' ? key : 'other', quota: 78 }
    act(() => history.open([other]))
    await act(async () => resolve(42))
    expect(result.current.messages).toEqual([other])
    expect(history.scheduleSave).not.toHaveBeenCalled()
  }
)

test.each(['before', 'after'])(
  'returning to the same conversation ignores the live charge arriving %s the reopened lookup',
  async (order) => {
    const { result, resolve } = renderPendingAnswer()
    const reopened = result.current.messages.map((message) => ({ ...message }))
    act(() => history.open([{ ...saved, quota: 78 }]))
    let lookup!: (quota: number) => void
    api.getRequestQuota.mockReturnValueOnce(
      new Promise((done) => {
        lookup = done
      })
    )
    act(() => history.open(reopened))
    expect(api.getRequestQuota).toHaveBeenCalledTimes(2)
    expect(api.getRequestQuota).toHaveBeenLastCalledWith('live-answer')

    if (order === 'before') {
      await act(async () => resolve(42))
      expect(result.current.messages[1].quota).toBeUndefined()
    }
    await act(async () => lookup(42))
    expect(result.current.messages[1].quota).toBe(42)
    if (order === 'after') await act(async () => resolve(42))
    expect(history.scheduleSave).not.toHaveBeenCalled()
  }
)

test('a late charge cannot save when the same chat reopens before React commits', async () => {
  const { result, resolve } = renderPendingAnswer()
  const reopened = result.current.messages.map((message) => ({ ...message }))
  api.getRequestQuota.mockResolvedValue(42)
  await act(async () => {
    history.open([{ ...saved, quota: 78 }])
    history.open(reopened)
    resolve(42)
  })
  expect(result.current.messages[1].quota).toBe(42)
  expect(history.scheduleSave).not.toHaveBeenCalled()
})
