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

import {
  appendUserMessagePair,
  applyMessageEdit,
  createRegeneratedMessages,
  removeMessageByKey,
} from '../lib'
import type { Message } from '../types'

type UsePlaygroundConversationOptions = {
  messages: Message[]
  updateMessages: (
    updater: Message[] | ((prev: Message[]) => Message[])
  ) => void
  sendChat: (messages: Message[]) => void
  /** A model of the chosen group is chosen; without one the gateway refuses the request. */
  canSend: boolean
}

export function usePlaygroundConversation({
  messages,
  updateMessages,
  sendChat,
  canSend,
}: UsePlaygroundConversationOptions) {
  const { t } = useTranslation()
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

  const handleRegenerateMessage = useCallback(
    (message: Message, onDiscardEdit?: () => void) => {
      if (!canSend) {
        toast.error(t('Choose a model to send a message'))
        return
      }
      const nextMessages = createRegeneratedMessages(messages, message.key)
      if (!nextMessages) return
      if (
        editingMessageKey &&
        !nextMessages.some((item) => item.key === editingMessageKey)
      ) {
        if (onDiscardEdit) {
          onDiscardEdit()
          return
        }
        setEditingMessageKey(null)
      }

      updateMessages(nextMessages)
      sendChat(nextMessages)
    },
    [canSend, editingMessageKey, messages, updateMessages, sendChat, t]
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
    (newContent: string, shouldSubmit: boolean) => {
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

      setEditingMessageKey(null)
      updateMessages(editResult.messages)

      if (editResult.shouldSend) {
        sendChat(editResult.messages)
      }
    },
    [canSend, editingMessageKey, messages, updateMessages, sendChat, t]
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
