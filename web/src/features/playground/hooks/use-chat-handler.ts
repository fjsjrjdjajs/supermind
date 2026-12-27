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
import { useTranslation } from 'react-i18next'

import { getRequestQuota, sendChatCompletion } from '../api'
import { ERROR_MESSAGES } from '../constants'
import {
  addMessageSources,
  applyStreamingChunk,
  buildChatCompletionPayload,
  failAssistantMessage,
  parseRequestErrorDetails,
  applyChatCompletionResponse,
  completeAssistantMessage,
  isPendingAssistantMessage,
  stopAssistantMessage,
  toMessageUsage,
  updateMessageByKey,
} from '../lib'
import type { Message, PlaygroundConfig, ParameterEnabled } from '../types'
import { useStreamRequest } from './use-stream-request'

interface UseChatHandlerOptions {
  config: PlaygroundConfig
  parameterEnabled: ParameterEnabled
  onModelUnavailable?: (group: string, model: string) => void
  onMessageUpdate: (updater: (prev: Message[]) => Message[]) => void
}

const KNOWN_ERROR_MESSAGES = new Set<string>(Object.values(ERROR_MESSAGES))
const STREAM_UPDATE_FLUSH_MS = 50
// The relay writes the usage log after the last chunk, so the first lookup
// can come too early; these are the waits before the later ones.
const QUOTA_LOOKUP_RETRY_DELAYS_MS = [500, 1500]

interface ActiveRequest {
  answerKey: string
  requestId?: string
  controller?: AbortController
  flushTimer?: number
  content: string
  reasoning: string
}

export function useChatHandler({
  config,
  parameterEnabled,
  onMessageUpdate,
  onModelUnavailable,
}: UseChatHandlerOptions) {
  const { t } = useTranslation()
  const { sendStreamRequest, stopStream, isStreaming } = useStreamRequest()
  const [isRequesting, setIsRequesting] = useState(false)
  const activeRequest = useRef<ActiveRequest | null>(null)
  const quotaLookupTimersRef = useRef(new Set<number>())
  const unmountedRef = useRef(false)

  const cancelRequest = useCallback(() => {
    const request = activeRequest.current
    activeRequest.current = null
    if (!request) return
    window.clearTimeout(request.flushTimer)
    request.controller?.abort()
  }, [])

  useEffect(() => {
    unmountedRef.current = false
    const quotaLookupTimers = quotaLookupTimersRef.current
    return () => {
      unmountedRef.current = true
      cancelRequest()
      for (const timer of quotaLookupTimers) window.clearTimeout(timer)
      quotaLookupTimers.clear()
    }
  }, [cancelRequest])

  const updateCurrentAnswer = useCallback(
    (request: ActiveRequest, update: (message: Message) => Message) => {
      if (request !== activeRequest.current) return
      onMessageUpdate((messages) =>
        updateMessageByKey(messages, request.answerKey, (message) =>
          isPendingAssistantMessage(message) ? update(message) : message
        )
      )
    },
    [onMessageUpdate]
  )

  const flushStreamUpdates = useCallback(
    (request: ActiveRequest) => {
      window.clearTimeout(request.flushTimer)
      request.flushTimer = undefined
      const { content, reasoning } = request
      if (!content && !reasoning) return
      request.content = ''
      request.reasoning = ''
      updateCurrentAnswer(request, (message) => {
        let next = message
        if (reasoning) next = applyStreamingChunk(next, 'reasoning', reasoning)
        if (content) next = applyStreamingChunk(next, 'content', content)
        return next
      })
    },
    [updateCurrentAnswer]
  )

  // Write the amount the usage log charged into the answer. The answer is
  // found by its key, so a later request does not stop the lookup.
  const loadAnswerQuota = useCallback(
    (answerKey: string, requestId: string) => {
      let retries = 0
      const lookUp = async () => {
        const quota = await getRequestQuota(requestId).catch(() => undefined)
        if (unmountedRef.current) return
        if (quota !== undefined) {
          onMessageUpdate((prev) =>
            updateMessageByKey(prev, answerKey, (message) =>
              message.requestId === requestId ? { ...message, quota } : message
            )
          )
          return
        }
        const delay = QUOTA_LOOKUP_RETRY_DELAYS_MS[retries]
        if (delay === undefined) return
        retries += 1
        const timer = window.setTimeout(() => {
          quotaLookupTimersRef.current.delete(timer)
          void lookUp()
        }, delay)
        quotaLookupTimersRef.current.add(timer)
      }
      void lookUp()
    },
    [onMessageUpdate]
  )

  const getDisplayError = useCallback(
    (error: string) => {
      if (KNOWN_ERROR_MESSAGES.has(error)) {
        return t(error)
      }

      const connectionClosedSuffix = `: ${ERROR_MESSAGES.CONNECTION_CLOSED}`
      if (error.endsWith(connectionClosedSuffix)) {
        return `${error.slice(0, -ERROR_MESSAGES.CONNECTION_CLOSED.length)}${t(
          ERROR_MESSAGES.CONNECTION_CLOSED
        )}`
      }

      return error
    },
    [t]
  )

  const finishAnswer = useCallback(
    (
      request: ActiveRequest,
      update: (message: Message) => Message,
      outcome: 'received' | 'stopped' | 'failed'
    ) => {
      if (request !== activeRequest.current) return
      flushStreamUpdates(request)
      updateCurrentAnswer(request, update)
      activeRequest.current = null
      setIsRequesting(false)
      if (outcome === 'stopped') {
        stopStream()
        request.controller?.abort()
      }
      if (outcome !== 'failed' && request.requestId) {
        loadAnswerQuota(request.answerKey, request.requestId)
      }
    },
    [flushStreamUpdates, updateCurrentAnswer, stopStream, loadAnswerQuota]
  )

  const failRequest = useCallback(
    (
      request: ActiveRequest,
      error: string,
      errorCode?: string,
      retryAt?: number
    ) => {
      if (request !== activeRequest.current) return
      if (errorCode === 'model_not_found') {
        onModelUnavailable?.(config.group, config.model)
      }
      const description = getDisplayError(error)
      const title = t(ERROR_MESSAGES.API_REQUEST_ERROR)
      finishAnswer(
        request,
        (message) => {
          const failed = failAssistantMessage(
            message,
            description,
            errorCode,
            title
          )
          if (retryAt !== undefined) return { ...failed, retryAt }
          return errorCode === 'model_not_found'
            ? { ...failed, requestedModel: config.model }
            : failed
        },
        'failed'
      )
    },
    [
      finishAnswer,
      getDisplayError,
      t,
      config.group,
      config.model,
      onModelUnavailable,
    ]
  )

  const sendChat = useCallback(
    (messages: Message[]) => {
      const answer = messages.at(-1)
      if (!answer || !isPendingAssistantMessage(answer)) return
      const payload = buildChatCompletionPayload(
        messages,
        config,
        parameterEnabled
      )
      cancelRequest()
      const request: ActiveRequest = {
        answerKey: answer.key,
        content: '',
        reasoning: '',
      }
      activeRequest.current = request
      setIsRequesting(true)

      if (config.stream) {
        void sendStreamRequest(payload, {
          onUpdate: (type, chunk) => {
            if (request !== activeRequest.current) return
            request[type] += chunk
            request.flushTimer ??= window.setTimeout(
              () => flushStreamUpdates(request),
              STREAM_UPDATE_FLUSH_MS
            )
          },
          onSources: (sources) =>
            updateCurrentAnswer(request, (message) =>
              addMessageSources(message, sources)
            ),
          onUsage: (usage) =>
            updateCurrentAnswer(request, (message) => ({
              ...message,
              usage,
            })),
          onRequestId: (id) => {
            request.requestId = id
            updateCurrentAnswer(request, (message) => ({
              ...message,
              requestId: id,
            }))
          },
          onComplete: () =>
            finishAnswer(request, completeAssistantMessage, 'received'),
          onError: (error, code, retryAt) =>
            failRequest(request, error, code, retryAt),
        })
        return
      }

      stopStream()
      request.controller = new AbortController()
      void sendChatCompletion(payload, request.controller.signal)
        .then(({ completion, requestId }) => {
          if (request !== activeRequest.current) return
          const completed = applyChatCompletionResponse(answer, completion)
          if (!completed) {
            failRequest(request, ERROR_MESSAGES.API_REQUEST_ERROR)
            return
          }
          request.requestId = requestId
          finishAnswer(
            request,
            () => ({
              ...completed,
              usage: toMessageUsage(completion.usage, completion.model),
              requestId,
            }),
            'received'
          )
        })
        .catch((error: unknown) => {
          if (request !== activeRequest.current) return
          const { errorCode, errorMessage, retryAt } =
            parseRequestErrorDetails(error)
          failRequest(request, errorMessage, errorCode, retryAt)
        })
    },
    [
      config,
      parameterEnabled,
      cancelRequest,
      sendStreamRequest,
      stopStream,
      flushStreamUpdates,
      updateCurrentAnswer,
      finishAnswer,
      failRequest,
    ]
  )

  const stopGeneration = useCallback(() => {
    const request = activeRequest.current
    if (request) finishAnswer(request, stopAssistantMessage, 'stopped')
  }, [finishAnswer])

  return {
    sendChat,
    stopGeneration,
    isGenerating: isStreaming || isRequesting,
  }
}
