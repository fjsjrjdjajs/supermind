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
import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

import {
  appendUserMessagePair,
  applyMessageEdit,
  createRegeneratedMessages,
  getMessageContent,
  isValidMessage,
  removeMessageByKey,
} from '../lib'
import {
  isUserMessageTooLong,
  MAX_USER_MESSAGE_CHARACTERS,
} from '../lib/input/message-length'
import type { Message } from '../types'

type UsePlaygroundConversationOptions = {
  messages: Message[]
  updateMessages: (
    updater: Message[] | ((prev: Message[]) => Message[])
  ) => void
  sendChat: (messages: Message[]) => void
  forkAndRegenerate: (messages: Message[]) => Promise<boolean>
  /** A model of the chosen group is chosen; without one the gateway refuses the request. */
  canSend: boolean
}

function needsNewConversation(messages: Message[], messageKey: string) {
  const last = messages.at(-1)
  return last?.key !== messageKey || last.versions.length > 1
}

function hasMissingImages(messages: Message[]) {
  return messages.some(
    (message) => message.hadImages && !message.images?.length
  )
}

export function usePlaygroundConversation({
  messages,
  updateMessages,
  sendChat,
  forkAndRegenerate,
  canSend,
}: UsePlaygroundConversationOptions) {
  const { t, i18n } = useTranslation()
  const [editingMessageKey, setEditingMessageKey] = useState<string | null>(
    null
  )

  // A file read may finish after a message was edited, deleted or priced.
  // Keep the submitted model and settings but use the latest chat history.
  const messagesRef = useRef(messages)
  useLayoutEffect(() => {
    messagesRef.current = messages
  }, [messages])

  const handleSendMessage = useCallback(
    (text: string, images?: string[]) => {
      if (!canSend) {
        toast.error(t('Choose a model to send a message'))
        return
      }
      const nextMessages = appendUserMessagePair(
        messagesRef.current,
        text,
        images
      )
      updateMessages(nextMessages)
      sendChat(nextMessages)
    },
    [canSend, updateMessages, sendChat, t]
  )

  const sendInNewConversation = useCallback(
    (nextMessages: Message[]) => {
      void forkAndRegenerate(nextMessages).then((opened) => {
        if (opened) setEditingMessageKey(null)
      })
    },
    [forkAndRegenerate]
  )

  const handleRegenerateMessage = useCallback(
    (
      message: Message,
      confirm?: (fork: boolean, missingImages: boolean) => boolean
    ) => {
      if (!canSend) {
        toast.error(t('Choose a model to send a message'))
        return
      }
      const nextMessages = createRegeneratedMessages(messages, message.key)
      if (!nextMessages) return
      // Old prompts can exceed today's limit. Check the last message the
      // gateway will receive before discarding an edit or any later replies.
      let index = nextMessages.length - 1
      while (index >= 0 && !isValidMessage(nextMessages[index])) index--
      const last = nextMessages[index]
      if (
        last?.from === 'user' &&
        isUserMessageTooLong(getMessageContent(last))
      ) {
        toast.error(
          t('Message cannot exceed {{max}} characters.', {
            max: formatNumber(
              MAX_USER_MESSAGE_CHARACTERS,
              toIntlLocale(i18n.resolvedLanguage || i18n.language)
            ),
          })
        )
        return
      }
      const fork = needsNewConversation(messages, message.key)
      const discardsEdit =
        editingMessageKey !== null &&
        !nextMessages.some((item) => item.key === editingMessageKey)
      const missingImages = hasMissingImages(nextMessages)
      if (
        (fork || discardsEdit || missingImages) &&
        confirm?.(fork, missingImages)
      ) {
        return
      }
      if (fork) {
        sendInNewConversation(nextMessages)
        return
      }
      if (discardsEdit) setEditingMessageKey(null)

      updateMessages(nextMessages)
      sendChat(nextMessages)
    },
    [
      canSend,
      editingMessageKey,
      sendInNewConversation,
      i18n,
      messages,
      updateMessages,
      sendChat,
      t,
    ]
  )

  const handleEditMessage = useCallback((message: Message) => {
    setEditingMessageKey(message.key)
  }, [])

  const handleEditOpenChange = useCallback((open: boolean) => {
    if (!open) {
      setEditingMessageKey(null)
    }
  }, [])

  const applyEdit = useCallback(
    (
      newContent: string,
      shouldSubmit: boolean,
      confirm?: (fork: boolean, missingImages: boolean) => void
    ) => {
      if (!editingMessageKey) return
      // Keep the editor open with its text rather than save an edit that
      // was meant to be sent.
      if (shouldSubmit && !canSend) {
        toast.error(t('Choose a model to send a message'))
        return
      }

      const editResult = applyMessageEdit(
        messages,
        editingMessageKey,
        newContent,
        shouldSubmit
      )
      if (!editResult) return

      // The request only needs the prefix through the edited question.
      // Keep later messages and previous versions in the original chat.
      if (editResult.shouldSend) {
        const fork = needsNewConversation(messages, editingMessageKey)
        const missingImages = hasMissingImages(editResult.messages)
        if ((fork || missingImages) && confirm) {
          confirm(fork, missingImages)
          return
        }
        if (fork) {
          sendInNewConversation(editResult.messages)
          return
        }
      }

      setEditingMessageKey(null)
      updateMessages(editResult.messages)

      if (editResult.shouldSend) {
        sendChat(editResult.messages)
      }
    },
    [
      canSend,
      editingMessageKey,
      messages,
      sendInNewConversation,
      updateMessages,
      sendChat,
      t,
    ]
  )

  const handleDeleteMessage = useCallback(
    (message: Message) => {
      updateMessages((previousMessages) =>
        removeMessageByKey(previousMessages, message.key)
      )
    },
    [updateMessages]
  )

  return {
    editingMessageKey,
    handleSendMessage,
    handleRegenerateMessage,
    handleEditMessage,
    handleEditOpenChange,
    applyEdit,
    handleDeleteMessage,
  }
}
