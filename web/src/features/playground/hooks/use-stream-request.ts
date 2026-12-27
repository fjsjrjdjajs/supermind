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
import { useCallback, useEffect, useRef, useState } from 'react'
import { SSE } from 'sse.js'

import { getFreshAuthHeaders } from '@/lib/api'

import {
  API_ENDPOINTS,
  ERROR_MESSAGES,
  RELAY_REQUEST_ID_HEADER,
} from '../constants'
import {
  chatTransportError,
  isRateLimitError,
  isStreamClosedReadyState,
  isStreamDoneMessage,
  parseRetryAfter,
  parseStreamErrorDetails,
  parseStreamMessageUpdates,
} from '../lib'
import type {
  ChatCompletionRequest,
  MessageSource,
  MessageUsage,
} from '../types'

interface StreamEventSource {
  readyState?: number
  addEventListener: (
    type: string,
    listener: (
      event: Event & {
        data?: string
        responseCode?: number
        readyState?: number
        headers?: Record<string, string[]>
      }
    ) => void
  ) => void
  close: () => void
  stream: () => void
}

interface StreamRequestCallbacks {
  onUpdate: (type: 'reasoning' | 'content', chunk: string) => void
  onSources?: (sources: MessageSource[]) => void
  onUsage?: (usage: MessageUsage) => void
  onRequestId?: (requestId: string) => void
  onComplete: () => void
  onError: (error: string, errorCode?: string, retryAt?: number) => void
}

interface StreamRequestControllerRuntime {
  getHeaders: () => Promise<Record<string, string>>
  createSource: (
    payload: ChatCompletionRequest,
    headers: Record<string, string>
  ) => StreamEventSource
  setStreaming: (streaming: boolean) => void
}

export function createStreamRequestController(
  runtime: StreamRequestControllerRuntime
) {
  let source: StreamEventSource | null = null
  let generation = 0

  const closeActiveSource = (target: StreamEventSource) => {
    target.close()
    if (source === target) {
      source = null
      runtime.setStreaming(false)
    }
  }

  const send = async (
    payload: ChatCompletionRequest,
    callbacks: StreamRequestCallbacks
  ) => {
    const requestGeneration = generation + 1
    generation = requestGeneration
    const previousSource = source
    source = null
    previousSource?.close()
    runtime.setStreaming(false)

    let headers: Record<string, string>
    try {
      headers = await runtime.getHeaders()
    } catch (error: unknown) {
      if (generation !== requestGeneration) return
      callbacks.onError(
        error instanceof Error
          ? error.message
          : ERROR_MESSAGES.STREAM_START_ERROR
      )
      return
    }
    if (generation !== requestGeneration) return

    let nextSource: StreamEventSource
    try {
      nextSource = runtime.createSource(payload, headers)
    } catch {
      callbacks.onError(ERROR_MESSAGES.STREAM_START_ERROR)
      return
    }
    source = nextSource
    runtime.setStreaming(true)
    let completed = false
    let receivedText = false
    let retryAt: number | undefined

    const isCurrent = () =>
      generation === requestGeneration && source === nextSource

    const handleError = (errorMessage: string, errorCode?: string) => {
      if (!isCurrent() || completed) return
      completed = true
      if (errorCode === 'rate_limit_exceeded' && retryAt !== undefined) {
        callbacks.onError(errorMessage, errorCode, retryAt)
      } else {
        callbacks.onError(errorMessage, errorCode)
      }
      closeActiveSource(nextSource)
    }

    nextSource.addEventListener('open', (event) => {
      if (!isCurrent() || completed) return
      // sse.js lowercases the header names.
      retryAt = parseRetryAfter(event.headers?.['retry-after']?.[0])
      const requestId = event.headers?.[RELAY_REQUEST_ID_HEADER]?.[0]
      if (requestId) callbacks.onRequestId?.(requestId)
    })

    nextSource.addEventListener('message', (event) => {
      if (!isCurrent() || completed) return
      const data = event.data ?? ''
      if (isStreamDoneMessage(data)) {
        completed = true
        closeActiveSource(nextSource)
        callbacks.onComplete()
        return
      }

      try {
        const updates = parseStreamMessageUpdates(data)

        for (const update of updates) {
          if (update.type === 'error') {
            handleError(update.error.errorMessage, update.error.errorCode)
            return
          }
          if (update.type === 'sources') {
            callbacks.onSources?.(update.sources)
            continue
          }
          if (update.type === 'usage') {
            callbacks.onUsage?.(update.usage)
            continue
          }
          if (update.chunk.trim()) receivedText = true
          callbacks.onUpdate(update.type, update.chunk)
        }
      } catch {
        handleError(ERROR_MESSAGES.PARSE_ERROR)
      }
    })

    nextSource.addEventListener('error', (event) => {
      if (!isCurrent() || completed) return
      const body = event.data?.trim()
      if (!body || body.startsWith('<')) {
        const { errorCode, errorMessage } = chatTransportError(
          event.responseCode
        )
        handleError(errorMessage, errorCode)
        return
      }
      if (/^(?:data|event|id|retry)?:/.test(body)) {
        handleError(ERROR_MESSAGES.CONNECTION_CLOSED, 'stream_interrupted')
        return
      }
      const { errorCode, errorMessage } = parseStreamErrorDetails(body)
      handleError(
        errorMessage,
        isRateLimitError(event.responseCode, errorCode)
          ? 'rate_limit_exceeded'
          : errorCode
      )
    })

    nextSource.addEventListener('readystatechange', (event) => {
      if (!isCurrent() || completed) return
      if (!isStreamClosedReadyState(event.readyState)) return
      if (!receivedText) {
        handleError(ERROR_MESSAGES.CONNECTION_CLOSED, 'stream_interrupted')
        return
      }
      completed = true
      closeActiveSource(nextSource)
      callbacks.onComplete()
    })

    try {
      if (!isCurrent()) return
      nextSource.stream()
    } catch {
      handleError(ERROR_MESSAGES.STREAM_START_ERROR)
    }
  }

  const cancel = (notify: boolean) => {
    generation += 1
    const activeSource = source
    source = null
    activeSource?.close()
    if (notify) runtime.setStreaming(false)
  }

  const stop = () => cancel(true)
  const dispose = () => cancel(false)

  return { send, stop, dispose }
}

/**
 * Hook for handling streaming chat completion requests
 */
export function useStreamRequest() {
  const [isStreaming, setIsStreaming] = useState(false)
  const controllerRef = useRef<ReturnType<
    typeof createStreamRequestController
  > | null>(null)
  if (!controllerRef.current) {
    controllerRef.current = createStreamRequestController({
      getHeaders: getFreshAuthHeaders,
      createSource: (payload, headers) =>
        new SSE(API_ENDPOINTS.CHAT_COMPLETIONS, {
          start: false,
          headers,
          method: 'POST',
          payload: JSON.stringify(payload),
        }) as StreamEventSource,
      setStreaming: setIsStreaming,
    })
  }

  const sendStreamRequest = useCallback(
    (payload: ChatCompletionRequest, callbacks: StreamRequestCallbacks) =>
      controllerRef.current?.send(payload, callbacks),
    []
  )

  const stopStream = useCallback(() => {
    controllerRef.current?.stop()
  }, [])

  useEffect(
    () => () => {
      controllerRef.current?.dispose()
    },
    []
  )

  return {
    sendStreamRequest,
    stopStream,
    isStreaming,
  }
}
