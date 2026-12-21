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
import { t } from 'i18next'

import { ERROR_MESSAGES, MESSAGE_ROLES, MESSAGE_STATUS } from '../../constants'
import type {
  ChatCompletionResponse,
  Message,
  MessageSource,
} from '../../types'
import {
  getPublicReasoningText,
  parseAnnotationSources,
} from '../streaming/stream-utils'
import { parseThinkTags } from './message-reasoning-utils'
import {
  completeAssistantTiming,
  completeReasoningTiming,
  startReasoningTiming,
} from './message-timing-utils'
import {
  getCurrentVersion,
  hasMessageContent,
  updateCurrentVersionContent,
} from './message-utils'

/**
 * Process content chunk during streaming.
 * Separates <think> reasoning from visible content in real-time.
 * Note: versions[0].content keeps the full raw content with tags during streaming.
 */
export function processStreamingContent(
  message: Message,
  contentChunk?: string
): Message {
  const currentVersion = getCurrentVersion(message)
  const fullContent = contentChunk
    ? currentVersion.content + contentChunk
    : currentVersion.content

  if (!message.reasoning && !fullContent.includes('<think>')) {
    return {
      ...updateCurrentVersionContent(message, fullContent),
      isReasoningStreaming: false,
    }
  }

  const { reasoning, hasUnclosedTag } = parseThinkTags(fullContent)
  const finalReasoning = reasoning
    ? {
        ...startReasoningTiming(message),
        content: reasoning,
      }
    : message.reasoning

  return {
    ...updateCurrentVersionContent(message, fullContent),
    reasoning: finalReasoning,
    isReasoningStreaming: hasUnclosedTag,
  }
}

export type StreamChunkType = 'reasoning' | 'content'

export function addMessageSources(
  message: Message,
  sources: MessageSource[]
): Message {
  const known = message.sources ?? []
  const added = sources.filter(
    (source) => !known.some((item) => item.href === source.href)
  )
  return added.length > 0
    ? { ...message, sources: [...known, ...added] }
    : message
}

export function applyStreamingChunk(
  message: Message,
  type: StreamChunkType,
  chunk: string
): Message {
  if (message.status === MESSAGE_STATUS.ERROR) {
    return message
  }

  if (type === 'reasoning') {
    const reasoning = startReasoningTiming(message)

    return {
      ...message,
      reasoning: {
        ...reasoning,
        content: reasoning.content + chunk,
      },
      isReasoningStreaming: true,
      status: MESSAGE_STATUS.STREAMING,
    }
  }

  const contentMessage = processStreamingContent(message, chunk)

  return {
    ...(contentMessage.isReasoningStreaming
      ? contentMessage
      : completeReasoningTiming(contentMessage)),
    status: MESSAGE_STATUS.STREAMING,
  }
}

/**
 * Finalize message after streaming completes.
 * Cleans content and consolidates reasoning from all sources.
 */
export function finalizeMessage(
  message: Message,
  apiReasoningContent?: string | null
): Message {
  const currentVersion = getCurrentVersion(message)
  const parsedThinkTags = currentVersion.content.includes('<think>')
    ? parseThinkTags(currentVersion.content)
    : undefined
  const visibleContent =
    parsedThinkTags?.visibleContent ?? currentVersion.content
  const finalReasoning = [
    apiReasoningContent,
    message.reasoning?.content,
    parsedThinkTags?.reasoning,
  ].find((text) => typeof text === 'string' && text.trim())

  const finalized = {
    ...updateCurrentVersionContent(message, visibleContent),
    reasoning: finalReasoning
      ? {
          ...startReasoningTiming(message),
          content: finalReasoning,
        }
      : undefined,
    isReasoningStreaming: false,
  }

  return completeReasoningTiming(finalized)
}

export function completeAssistantMessage(message: Message): Message {
  return completeAssistantTiming({
    ...finalizeMessage(message),
    status: MESSAGE_STATUS.COMPLETE,
  })
}

export function isAssistantMessageFinal(message: Message): boolean {
  return (
    message.status === MESSAGE_STATUS.COMPLETE ||
    message.status === MESSAGE_STATUS.ERROR
  )
}

export function isAssistantMessagePending(message: Message): boolean {
  return (
    message.status === MESSAGE_STATUS.LOADING ||
    message.status === MESSAGE_STATUS.STREAMING
  )
}

export function isPendingAssistantMessage(message?: Message): boolean {
  return Boolean(
    message?.from === MESSAGE_ROLES.ASSISTANT &&
    isAssistantMessagePending(message)
  )
}

type ChatCompletionChoice = ChatCompletionResponse['choices'][number]

export function hasChatCompletionChoice(
  response: ChatCompletionResponse
): boolean {
  return Boolean(response.choices?.[0])
}

export function applyChatCompletionChoice(
  message: Message,
  choice: ChatCompletionChoice
): Message {
  return completeAssistantTiming({
    ...finalizeMessage(
      addMessageSources(
        updateCurrentVersionContent(
          message,
          typeof choice.message?.content === 'string'
            ? choice.message.content
            : ''
        ),
        parseAnnotationSources(choice.message?.annotations)
      ),
      getPublicReasoningText(
        choice.message?.reasoning_content,
        choice.message?.reasoning
      )
    ),
    status: MESSAGE_STATUS.COMPLETE,
  })
}

export function applyChatCompletionResponse(
  message: Message,
  response: ChatCompletionResponse
): Message | null {
  const choice = response.choices?.[0]

  if (!choice) {
    return null
  }

  return applyChatCompletionChoice(message, choice)
}

/**
 * Sanitize messages loaded from storage.
 * Converts stuck loading/streaming messages to stable state.
 */
export function sanitizeMessagesOnLoad(messages: Message[]): Message[] {
  const targetIndex = findLastPendingAssistantIndex(messages)
  if (targetIndex === -1) return messages

  const result = [...messages]
  result[targetIndex] = interruptAssistantMessage(messages[targetIndex])
  return result
}

/**
 * Messages as a reload would show them if the tab closed now, for a save made
 * while an answer still arrives. The answer has not ended, so it keeps no end
 * time and shows no response time.
 */
export function settleArrivingMessages(messages: Message[]): Message[] {
  const targetIndex = findLastPendingAssistantIndex(messages)
  if (targetIndex === -1) return messages

  const result = [...messages]
  result[targetIndex] = {
    ...interruptAssistantMessage(messages[targetIndex]),
    completedAt: undefined,
    durationMs: undefined,
  }
  return result
}

function findLastPendingAssistantIndex(messages: Message[]): number {
  return messages.map(isPendingAssistantMessage).lastIndexOf(true)
}

/**
 * Settle a pending assistant message whose generation ended early: keep what
 * arrived, or mark it interrupted when nothing did.
 */
export function interruptAssistantMessage(message: Message): Message {
  const finalized = finalizeMessage(message)
  const hasContent = hasMessageContent(finalized)
  const hasReasoning = finalized.reasoning?.content?.trim()

  return hasContent || hasReasoning
    ? completeAssistantTiming({
        ...finalized,
        status: MESSAGE_STATUS.COMPLETE,
        isReasoningStreaming: false,
      })
    : completeAssistantTiming({
        ...updateCurrentVersionContent(
          finalized,
          `${t(ERROR_MESSAGES.API_REQUEST_ERROR)}: ${t(
            ERROR_MESSAGES.INTERRUPTED
          )}`
        ),
        status: MESSAGE_STATUS.ERROR,
        isReasoningStreaming: false,
      })
}
