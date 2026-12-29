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
import { sendStreamRequest } from './use-stream-request'

interface UseChatHandlerOptions {
  /** Stable for the life of a chat, even before its first server ID arrives. */
  conversationKey?: number
  trackAnswerCharge?: () => (() => void) | undefined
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
  group: string
  model: string
  answerKey: string
  stop: () => void
  requestId?: string
  cancel?: () => void
  flushTimer?: number
  content: string
  reasoning: string
}

export function useChatHandler({
  conversationKey = 0,
  trackAnswerCharge,
  config,
  parameterEnabled,
  onMessageUpdate,
  onModelUnavailable,
}: UseChatHandlerOptions) {
  const { t } = useTranslation()
  const requests = useRef(new Map<number, ActiveRequest>())
  const [pending, setPending] = useState<ReadonlyMap<number, ActiveRequest>>(
    () => new Map()
  )
  const quotaLookupTimersRef = useRef(new Set<number>())
  const unmountedRef = useRef(false)

  useEffect(() => {
    unmountedRef.current = false
    const active = requests.current
    const quotaLookupTimers = quotaLookupTimersRef.current
    return () => {
      unmountedRef.current = true
      for (const request of active.values()) {
        window.clearTimeout(request.flushTimer)
        request.cancel?.()
      }
      active.clear()
      for (const timer of quotaLookupTimers) window.clearTimeout(timer)
      quotaLookupTimers.clear()
    }
  }, [])

  const updateCurrentAnswer = useCallback(
    (request: ActiveRequest, update: (message: Message) => Message) => {
      if (request !== requests.current.get(conversationKey)) return
      onMessageUpdate((messages) =>
        updateMessageByKey(messages, request.answerKey, (message) =>
          isPendingAssistantMessage(message) ? update(message) : message
        )
      )
    },
    [conversationKey, onMessageUpdate]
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
      const release = trackAnswerCharge?.()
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
          release?.()
          return
        }
        const delay = QUOTA_LOOKUP_RETRY_DELAYS_MS[retries]
        if (delay === undefined) {
          release?.()
          return
        }
        retries += 1
        const timer = window.setTimeout(() => {
          quotaLookupTimersRef.current.delete(timer)
          void lookUp()
        }, delay)
        quotaLookupTimersRef.current.add(timer)
      }
      void lookUp()
    },
    [onMessageUpdate, trackAnswerCharge]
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
      if (request !== requests.current.get(conversationKey)) return
      flushStreamUpdates(request)
      updateCurrentAnswer(request, update)
      requests.current.delete(conversationKey)
      setPending(new Map(requests.current))
      if (outcome === 'stopped') request.cancel?.()
      if (outcome !== 'failed' && request.requestId) {
        loadAnswerQuota(request.answerKey, request.requestId)
      }
    },
    [conversationKey, flushStreamUpdates, updateCurrentAnswer, loadAnswerQuota]
  )

  const failRequest = useCallback(
    (
      request: ActiveRequest,
      error: string,
      errorCode?: string,
      retryAt?: number
    ) => {
      if (request !== requests.current.get(conversationKey)) return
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
            ? {
                ...failed,
                requestedModel: config.model,
                requestedGroup: config.group,
              }
            : failed
        },
        'failed'
      )
    },
    [
      conversationKey,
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
      if (requests.current.has(conversationKey)) return
      const request: ActiveRequest = {
        group: config.group,
        model: config.model,
        answerKey: answer.key,
        // Keep the original chat's message writer, including buffered text
        // and any late usage lookup, even when stopping from another chat.
        stop: () => finishAnswer(request, stopAssistantMessage, 'stopped'),
        content: '',
        reasoning: '',
      }
      requests.current.set(conversationKey, request)
      setPending(new Map(requests.current))

      if (config.stream) {
        request.cancel = sendStreamRequest(payload, {
          onUpdate: (type, chunk) => {
            if (request !== requests.current.get(conversationKey)) return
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

      const controller = new AbortController()
      request.cancel = () => controller.abort()
      void sendChatCompletion(payload, controller.signal)
        .then(({ completion, requestId }) => {
          if (request !== requests.current.get(conversationKey)) return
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
          if (request !== requests.current.get(conversationKey)) return
          const { errorCode, errorMessage, retryAt } =
            parseRequestErrorDetails(error)
          failRequest(request, errorMessage, errorCode, retryAt)
        })
    },
    [
      config,
      parameterEnabled,
      conversationKey,
      flushStreamUpdates,
      updateCurrentAnswer,
      finishAnswer,
      failRequest,
    ]
  )

  const stopConversation = useCallback((key: number) => {
    requests.current.get(key)?.stop()
  }, [])

  return {
    sendChat,
    stopGeneration: () => stopConversation(conversationKey),
    stopConversation,
    isGenerating: pending.has(conversationKey),
    selectionInUse: [...pending.values()].some(
      (request) =>
        request.group === config.group && request.model === config.model
    ),
  }
}
