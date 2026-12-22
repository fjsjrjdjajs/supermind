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
import { useState } from 'react'
import { afterEach, assert, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import { DEFAULT_CONFIG, DEFAULT_PARAMETER_ENABLED } from '../../constants'
import {
  appendUserMessagePair,
  buildChatCompletionPayload,
  createRegeneratedMessages,
  normalizeStoredMessages,
  prepareMessagesForStorage,
} from '../../lib'
import { useChatHandler } from '../use-chat-handler'

const requests = vi.hoisted(() => [] as EventTarget[])

vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getFreshAuthHeaders: async () => ({}),
}))

vi.mock('sse.js', () => ({
  SSE: class extends EventTarget {
    stream() {
      requests.push(this)
    }
    close() {
      this.dispatchEvent(
        Object.assign(new Event('readystatechange'), { readyState: 2 })
      )
    }
  },
}))

afterEach(() => {
  requests.length = 0
  vi.restoreAllMocks()
  vi.useRealTimers()
})

async function renderGeneration(stream = true) {
  const { result } = renderHook(() => {
    const [messages, setMessages] = useState(() =>
      appendUserMessagePair([], 'Question')
    )
    const chat = useChatHandler({
      config: { ...DEFAULT_CONFIG, stream },
      parameterEnabled: DEFAULT_PARAMETER_ENABLED,
      onMessageUpdate: setMessages,
    })
    return { ...chat, messages, setMessages }
  })
  await act(async () => result.current.sendChat(result.current.messages))
  return result
}

function sendData(source: EventTarget, data: string | Record<string, unknown>) {
  source.dispatchEvent(
    new MessageEvent('message', {
      data: typeof data === 'string' ? data : JSON.stringify(data),
    })
  )
}

test('stopping before any text survives reload and sends no local marker to the model', async () => {
  const result = await renderGeneration()
  act(() => result.current.stopGeneration())
  const saved = normalizeStoredMessages(
    prepareMessagesForStorage(result.current.messages)
  )

  expect(result.current.isGenerating).toBe(false)
  expect(saved[1]).toMatchObject({
    stoppedByUser: true,
    status: 'complete',
    versions: [{ content: '' }],
  })
  const payload = buildChatCompletionPayload(
    appendUserMessagePair(saved, 'Next'),
    DEFAULT_CONFIG,
    DEFAULT_PARAMETER_ENABLED
  )
  expect(payload.messages).toEqual([
    { role: 'user', content: 'Question' },
    { role: 'user', content: 'Next' },
  ])
})

test('Stop keeps the final unflushed delta and ignores the old stream after regenerating', async () => {
  vi.useFakeTimers()
  const result = await renderGeneration()
  const [first] = requests
  act(() => {
    sendData(first, {
      choices: [{ delta: { reasoning_content: 'Summary', content: 'Fir' } }],
    })
    vi.advanceTimersByTime(60)
    sendData(first, { choices: [{ delta: { content: 'st' } }] })
    result.current.stopGeneration()
  })
  const saved = normalizeStoredMessages(
    prepareMessagesForStorage(result.current.messages)
  )
  expect(saved[1]).toMatchObject({
    stoppedByUser: true,
    status: 'complete',
    versions: [{ content: 'First' }],
    reasoning: { content: 'Summary' },
    isReasoningStreaming: false,
  })
  const next = createRegeneratedMessages(saved, saved[1].key)
  assert.isNotNull(next)
  await act(async () => {
    result.current.setMessages(next)
    result.current.sendChat(next)
  })
  act(() => {
    sendData(first, { choices: [{ delta: { content: 'stale' } }] })
    sendData(first, '[DONE]')
    sendData(requests[1], { choices: [{ delta: { content: 'New answer' } }] })
    sendData(requests[1], '[DONE]')
  })
  expect(result.current.isGenerating).toBe(false)
  expect(result.current.messages[1].versions[0].content).toBe('New answer')
  expect(result.current.messages[1].stoppedByUser).toBeUndefined()
})

test('stops a non-streaming request without reporting a late rejection', async () => {
  let rejectRequest!: (error: Error) => void
  const pending = new Promise<never>((_, reject) => {
    rejectRequest = reject
  })
  const post = vi.spyOn(api, 'post').mockReturnValueOnce(pending)
  const result = await renderGeneration(false)
  const signal = post.mock.calls[0][2]?.signal
  expect(signal?.aborted).toBe(false)
  await act(async () => {
    result.current.stopGeneration()
    expect(signal?.aborted).toBe(true)
    rejectRequest(new Error('Canceled'))
  })
  expect(result.current.messages[1]).toMatchObject({
    stoppedByUser: true,
    status: 'complete',
    versions: [{ content: '' }],
  })
  expect(result.current.isGenerating).toBe(false)
})

test('a stream that sends only usage and [DONE] leaves an actionable error', async () => {
  const result = await renderGeneration()
  act(() => {
    sendData(requests[0], {
      usage: { prompt_tokens: 2, completion_tokens: 0 },
      choices: [],
    })
    sendData(requests[0], '[DONE]')
  })
  expect(result.current.isGenerating).toBe(false)
  expect(result.current.messages[1].status).toBe('error')
  expect(result.current.messages[1].versions[0].content).toContain(
    'empty response'
  )
})

test('a blank non-streaming choice does not leave an invisible answer', async () => {
  vi.spyOn(api, 'post').mockResolvedValueOnce({
    data: { choices: [{ message: { content: '   ' } }] },
  })
  const result = await renderGeneration(false)
  expect(result.current.isGenerating).toBe(false)
  expect(result.current.messages[1].status).toBe('error')
  expect(result.current.messages[1].versions[0].content).toContain(
    'empty response'
  )
})

test('a genuine stream error keeps the part the model already sent', async () => {
  const result = await renderGeneration()
  act(() => {
    sendData(requests[0], { choices: [{ delta: { content: 'Partial' } }] })
    sendData(requests[0], { error: { message: 'Upstream failure' } })
  })
  expect(result.current.messages[1]).toMatchObject({
    status: 'error',
    versions: [{ content: 'Partial' }],
    errorMessage: expect.stringContaining('Upstream failure'),
  })
  expect(result.current.isGenerating).toBe(false)
})
