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
import { ERROR_MESSAGES, MESSAGE_STATUS } from '../../constants'
import type { Message } from '../../types'
import { finalizeMessage } from './message-streaming-utils'
import { completeAssistantTiming } from './message-timing-utils'
import { hasMessageContent, updateCurrentVersionContent } from './message-utils'

export function failAssistantMessage(
  message: Message,
  errorMessage: string,
  errorCode?: string,
  title: string = ERROR_MESSAGES.API_REQUEST_ERROR
): Message {
  const finalized = finalizeMessage(message)
  const description =
    errorMessage === title ? title : `${title}: ${errorMessage}`
  const updatedMessage = hasMessageContent(finalized)
    ? { ...finalized, errorMessage: description }
    : updateCurrentVersionContent(finalized, description)
  return completeAssistantTiming({
    ...updatedMessage,
    status: MESSAGE_STATUS.ERROR,
    isReasoningStreaming: false,
    errorCode: errorCode || null,
  })
}

/**
 * Keep the original history when a late update no longer applies.
 */
export function updateMessageByKey(
  messages: Message[],
  key: string,
  updater: (message: Message) => Message
): Message[] {
  const index = messages.findIndex((message) => message.key === key)
  if (index === -1) return messages

  const message = updater(messages[index])
  if (message === messages[index]) return messages

  const updated = [...messages]
  updated[index] = message
  return updated
}
