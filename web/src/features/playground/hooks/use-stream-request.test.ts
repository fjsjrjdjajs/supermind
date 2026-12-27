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
import { describe, expect, test } from 'vitest'

import type { ChatCompletionRequest } from '../types'
import { createStreamRequestController } from './use-stream-request'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((promiseResolve) => {
    resolve = promiseResolve
  })
  return { promise, resolve }
}

class FakeStreamSource {
  readyState = 0
  closed = false
  streamed = false
  private listeners = new Map<
    string,
    Array<(event: Event & { data?: string; readyState?: number }) => void>
  >()

  addEventListener(
    type: string,
    listener: (event: Event & { data?: string; readyState?: number }) => void
  ) {
    const listeners = this.listeners.get(type) ?? []
    listeners.push(listener)
    this.listeners.set(type, listeners)
  }

  close() {
    this.closed = true
  }

  stream() {
    this.streamed = true
  }

  emitOpen(headers: Record<string, string[]>) {
    for (const listener of this.listeners.get('open') ?? []) {
      listener(Object.assign(new Event('open'), { headers }))
    }
  }

  emit(type: string, data?: string, responseCode?: number) {
    const event = Object.assign(new Event(type), {
      data,
      responseCode,
      readyState: this.readyState,
    })
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event)
    }
  }
}

const payload: ChatCompletionRequest = {
  model: 'test-model',
  messages: [{ role: 'user', content: 'hello' }],
  stream: true,
}

const noopCallbacks = {
  onUpdate: () => undefined,
  onComplete: () => undefined,
  onError: () => undefined,
}

describe('latest-wins stream request coordination', () => {
  test('only creates a stream for the latest header request', async () => {
    const firstHeaders = deferred<Record<string, string>>()
    const secondHeaders = deferred<Record<string, string>>()
    let headerRequest = 0
    const sources: FakeStreamSource[] = []
    const controller = createStreamRequestController({
      getHeaders: () => {
        headerRequest += 1
        return headerRequest === 1
          ? firstHeaders.promise
          : secondHeaders.promise
      },
      createSource: () => {
        const source = new FakeStreamSource()
        sources.push(source)
        return source
      },
      setStreaming: () => undefined,
    })

    const first = controller.send(payload, noopCallbacks)
    const second = controller.send(payload, noopCallbacks)
    firstHeaders.resolve({ Authorization: 'Bearer stale' })
    await first
    expect(sources.length).toBe(0)

    secondHeaders.resolve({ Authorization: 'Bearer current' })
    await second
    expect(sources.length).toBe(1)
    expect(sources[0]?.streamed).toBe(true)
  })

  test('stop cancels a request that is still waiting for headers', async () => {
    const headers = deferred<Record<string, string>>()
    let sourceCount = 0
    const controller = createStreamRequestController({
      getHeaders: () => headers.promise,
      createSource: () => {
        sourceCount += 1
        return new FakeStreamSource()
      },
      setStreaming: () => undefined,
    })

    const request = controller.send(payload, noopCallbacks)
    controller.stop()
    headers.resolve({ Authorization: 'Bearer ignored' })
    await request

    expect(sourceCount).toBe(0)
  })

  test('dispose cancels a pending header request without a state update', async () => {
    const headers = deferred<Record<string, string>>()
    const streamingStates: boolean[] = []
    let sourceCount = 0
    const controller = createStreamRequestController({
      getHeaders: () => headers.promise,
      createSource: () => {
        sourceCount += 1
        return new FakeStreamSource()
      },
      setStreaming: (streaming) => streamingStates.push(streaming),
    })

    const request = controller.send(payload, noopCallbacks)
    controller.dispose()
    headers.resolve({ Authorization: 'Bearer ignored' })
    await request

    expect(sourceCount).toBe(0)
    expect(streamingStates).toEqual([false])
  })

  test('closes the previous source and ignores all of its later events', async () => {
    const nextHeaders = deferred<Record<string, string>>()
    let headerRequest = 0
    const sources: FakeStreamSource[] = []
    const updates: string[] = []
    const controller = createStreamRequestController({
      getHeaders: () => {
        headerRequest += 1
        if (headerRequest === 1) {
          return Promise.resolve({ Authorization: 'Bearer first' })
        }
        return nextHeaders.promise
      },
      createSource: () => {
        const source = new FakeStreamSource()
        sources.push(source)
        return source
      },
      setStreaming: () => undefined,
    })
    const callbacks = {
      onUpdate: (_type: 'reasoning' | 'content', chunk: string) =>
        updates.push(chunk),
      onComplete: () => undefined,
      onError: () => undefined,
    }

    await controller.send(payload, callbacks)
    const second = controller.send(payload, callbacks)
    expect(sources[0]?.closed).toBe(true)
    sources[0]?.emit(
      'message',
      JSON.stringify({ choices: [{ delta: { content: 'stale' } }] })
    )

    nextHeaders.resolve({ Authorization: 'Bearer second' })
    await second
    sources[1]?.emit(
      'message',
      JSON.stringify({ choices: [{ delta: { content: 'current' } }] })
    )

    expect(updates).toEqual(['current'])
  })
})

describe('stream termination', () => {
  test('a failed source constructor releases the pending answer and allows a retry', async () => {
    const source = new FakeStreamSource()
    const events: string[] = []
    let first = true
    const controller = createStreamRequestController({
      getHeaders: async () => ({}),
      createSource: () => {
        if (first) {
          first = false
          throw new Error('Unable to open stream')
        }
        return source
      },
      setStreaming: () => undefined,
    })
    const callbacks = {
      ...noopCallbacks,
      onError: (message: string) => events.push(message),
      onComplete: () => events.push('complete'),
    }

    await controller.send(payload, callbacks)
    await controller.send(payload, callbacks)
    source.emit(
      'message',
      JSON.stringify({ choices: [{ delta: { content: 'ok' } }] })
    )
    source.emit('message', '[DONE]')
    expect(events).toEqual(['Error establishing connection', 'complete'])
  })

  async function startStream() {
    const source = new FakeStreamSource()
    const events: string[] = []
    const streamingStates: boolean[] = []
    const controller = createStreamRequestController({
      getHeaders: () => Promise.resolve({}),
      createSource: () => source,
      setStreaming: (streaming) => streamingStates.push(streaming),
    })
    await controller.send(payload, {
      onUpdate: (type, chunk) => events.push(`${type}:${chunk}`),
      onComplete: () => events.push('complete'),
      onError: (error, code) => events.push(`error:${error}:${code}`),
    })
    return { source, events, streamingStates }
  }

  test('reports a transport failure once even when the stream is already closed', async () => {
    const { source, events, streamingStates } = await startStream()
    source.readyState = 2
    source.emit('error')
    source.emit('readystatechange')
    expect(events).toEqual([
      'error:Network connection failed or server not responding:network_error',
    ])
    expect(streamingStates.at(-1)).toBe(false)
  })

  test('never displays the partial wire data as an error message on disconnect', async () => {
    const { source, events } = await startStream()
    source.emit(
      'error',
      'data: {"choices":[{"delta":{"content":"partial"}}]}\n\n'
    )
    expect(events).toEqual(['error:Connection closed:stream_interrupted'])
  })

  test('a proxy timeout does not put its HTML page in the conversation', async () => {
    const { source, events } = await startStream()
    source.emit('error', '<html>gateway error</html>', 504)
    expect(events).toEqual(['error:Response timed out:request_timeout'])
  })

  test('a structured overload refusal takes precedence over its HTTP status', async () => {
    const { source, events } = await startStream()
    source.emit(
      'error',
      JSON.stringify({
        error: {
          message: 'system cpu overloaded',
          code: 'system_cpu_overloaded',
        },
      }),
      503
    )
    expect(events).toEqual([
      'error:system cpu overloaded:system_cpu_overloaded',
    ])
  })

  test('recognizes a provider rate limit alias in an HTTP 429 stream rejection', async () => {
    const { source, events } = await startStream()
    source.emit(
      'error',
      JSON.stringify({
        error: {
          code: 'too_many_requests',
          message: 'Please retry later.',
        },
      }),
      429
    )
    expect(events).toEqual(['error:Please retry later.:rate_limit_exceeded'])
  })

  test('preserves a named SSE error and its code after a text delta', async () => {
    const { source, events } = await startStream()
    source.emit(
      'message',
      JSON.stringify({ choices: [{ delta: { content: 'First' } }] })
    )
    source.emit(
      'error',
      JSON.stringify({ error: { message: 'Service unavailable', code: 503 } })
    )
    expect(events).toEqual(['content:First', 'error:Service unavailable:503'])
  })

  test('surfaces an in-band error chunk instead of completing', async () => {
    const { source, events, streamingStates } = await startStream()

    source.emit(
      'message',
      JSON.stringify({ choices: [{ delta: { content: 'partial' } }] })
    )
    source.emit(
      'message',
      JSON.stringify({ error: { message: 'quota exceeded', code: 429 } })
    )
    source.emit('message', '[DONE]')

    expect(events).toEqual(['content:partial', 'error:quota exceeded:429'])
    expect(source.closed).toBe(true)
    expect(streamingStates.at(-1)).toBe(false)
  })

  test('reports the code of a request the relay refuses before streaming', async () => {
    const { source, events, streamingStates } = await startStream()

    // sse.js passes the body of a non-2xx answer as the error event's data.
    source.emit(
      'error',
      JSON.stringify({
        error: {
          message: 'Insufficient user quota, remaining quota: ＄0.000000',
          type: 'supermind_error',
          code: 'insufficient_user_quota',
        },
      })
    )

    expect(events).toEqual([
      'error:Insufficient user quota, remaining quota: ＄0.000000:insufficient_user_quota',
    ])
    expect(streamingStates.at(-1)).toBe(false)
  })

  test('completes a stream that closes after content without [DONE]', async () => {
    const { source, events, streamingStates } = await startStream()

    source.emit(
      'message',
      JSON.stringify({ choices: [{ delta: { content: 'Answer' } }] })
    )
    source.readyState = 2
    source.emit('readystatechange')

    expect(events).toEqual(['content:Answer', 'complete'])
    expect(streamingStates.at(-1)).toBe(false)
  })

  test('reports a stream that closes before any content as an error', async () => {
    const { source, events, streamingStates } = await startStream()

    source.readyState = 2
    source.emit('readystatechange')

    expect(events).toEqual(['error:Connection closed:stream_interrupted'])
    expect(streamingStates.at(-1)).toBe(false)
  })
})

describe('answer usage', () => {
  test('reports the relay request id and the usage chunk', async () => {
    const source = new FakeStreamSource()
    const controller = createStreamRequestController({
      getHeaders: async () => ({}),
      createSource: () => source,
      setStreaming: () => undefined,
    })
    const requestIds: string[] = []
    const usages: unknown[] = []
    let completed = false

    await controller.send(payload, {
      ...noopCallbacks,
      onRequestId: (id) => requestIds.push(id),
      onUsage: (usage) => usages.push(usage),
      onComplete: () => {
        completed = true
      },
    })
    source.emitOpen({ 'x-oneapi-request-id': ['req-1'] })
    source.emit(
      'message',
      JSON.stringify({
        model: 'gpt-5-mini',
        choices: [{ delta: { content: 'Hi' } }],
      })
    )
    // The relay sends the usage in a last chunk without choices.
    source.emit(
      'message',
      JSON.stringify({
        model: 'gpt-5-mini',
        choices: [],
        usage: {
          prompt_tokens: 478,
          completion_tokens: 160,
          total_tokens: 638,
        },
      })
    )
    source.emit('message', '[DONE]')

    expect(requestIds).toEqual(['req-1'])
    expect(usages).toEqual([
      { model: 'gpt-5-mini', promptTokens: 478, completionTokens: 160 },
    ])
    expect(completed).toBe(true)
  })
})
