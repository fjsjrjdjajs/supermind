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
import { MESSAGE_ROLES, MESSAGE_STATUS } from '../../constants'
import type { Message } from '../../types'
import { parseThinkTags } from './message-reasoning-utils'

type MessageContentStateBase = {
  displayContent: string
  hasSources: boolean
  isAssistant: boolean
  showLoader: boolean
  showMessageContent: boolean
  sources: NonNullable<Message['sources']>
}

type MessageContentState = MessageContentStateBase &
  (
    | {
        hasReasoning: true
        reasoningContent: string
      }
    | {
        hasReasoning: false
        reasoningContent: undefined
      }
  )

export function getMessageContentState(
  message: Message,
  versionContent: string
): MessageContentState {
  const isAssistant = message.from === MESSAGE_ROLES.ASSISTANT
  const sources = message.sources ?? []
  const text = typeof versionContent === 'string' ? versionContent : ''
  const parsed =
    isAssistant && text.includes('<think>') ? parseThinkTags(text) : undefined
  const displayContent = parsed?.visibleContent ?? text
  const storedReasoning = isAssistant ? message.reasoning?.content : undefined
  const reasoningContent =
    typeof storedReasoning === 'string' && storedReasoning.trim()
      ? storedReasoning
      : parsed?.reasoning
  const pending =
    message.status === MESSAGE_STATUS.LOADING ||
    message.status === MESSAGE_STATUS.STREAMING
  const receivingReasoning =
    pending && message.isReasoningStreaming && Boolean(reasoningContent)
  const hasText = Boolean(displayContent.trim())
  const showLoader = isAssistant && pending && !hasText && !receivingReasoning
  const showMessageContent =
    !receivingReasoning && (pending ? hasText : Boolean(text.trim()))

  const baseState: MessageContentStateBase = {
    displayContent,
    hasSources: sources.length > 0,
    isAssistant,
    showLoader,
    showMessageContent,
    sources,
  }

  if (reasoningContent) {
    return {
      ...baseState,
      hasReasoning: true,
      reasoningContent,
    }
  }

  return {
    ...baseState,
    hasReasoning: false,
    reasoningContent: undefined,
  }
}
