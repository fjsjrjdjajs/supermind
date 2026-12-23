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

import { getRequestQuota } from '../api'
import { MESSAGE_ROLES, MESSAGE_STATUS } from '../constants'
import {
  saveConfig,
  saveParameterEnabled,
  applyMessageStateUpdate,
  getInitialParameterEnabled,
  getInitialPlaygroundConfig,
  type MessageStateUpdater,
} from '../lib'
import type {
  Message,
  PlaygroundConfig,
  ParameterEnabled,
  GroupOption,
} from '../types'
import { useSavedConversations } from './use-saved-conversations'

/**
 * Main state management hook for playground
 */
export function usePlaygroundState() {
  // Load initial state from localStorage
  const [config, setConfig] = useState<PlaygroundConfig>(
    getInitialPlaygroundConfig
  )

  const [parameterEnabled, setParameterEnabled] = useState<ParameterEnabled>(
    getInitialParameterEnabled
  )

  const [messages, setMessages] = useState<Message[]>([])

  const [groups, setGroups] = useState<GroupOption[]>([])

  const activeComposer = useRef<number | null>(null)
  const conversations = useSavedConversations({
    replaceMessages: (loaded) => {
      // Stop callbacks from the previous chat even before the next commit.
      activeComposer.current = null
      setMessages(loaded)

      // Reloading after the answer was saved can interrupt its cost lookup.
      // Check just the latest missing charge, even if logging is disabled
      // and the entire history lacks costs. Opening a chat must not save it.
      const answer = [...loaded]
        .reverse()
        .find(
          (message) =>
            message.from === MESSAGE_ROLES.ASSISTANT &&
            message.status === MESSAGE_STATUS.COMPLETE &&
            message.requestId &&
            message.quota === undefined
        )
      if (!answer?.requestId) return
      void getRequestQuota(answer.requestId)
        .catch(() => undefined)
        .then((quota) => {
          if (quota === undefined) return
          setMessages((current) => {
            // The same key can occur in another conversation or revision.
            const index = current.indexOf(answer)
            if (index === -1) return current
            const messages = [...current]
            messages[index] = { ...answer, quota }
            return messages
          })
        })
    },
  })
  const { composerKey, scheduleSave } = conversations
  useLayoutEffect(() => {
    activeComposer.current = composerKey
  }, [composerKey])

  // Update config with automatic save
  const updateConfig = useCallback(
    <K extends keyof PlaygroundConfig>(key: K, value: PlaygroundConfig[K]) => {
      setConfig((prev) => {
        const updated = { ...prev, [key]: value }
        if ((key === 'model' || key === 'group') && value !== prev[key]) {
          delete updated.keepRejectedModel
        }
        saveConfig(updated)
        return updated
      })
    },
    []
  )

  // Update parameter enabled with automatic save
  const updateParameterEnabled = useCallback(
    (key: keyof ParameterEnabled, value: boolean) => {
      setParameterEnabled((prev) => {
        const updated = { ...prev, [key]: value }
        saveParameterEnabled(updated)
        return updated
      })
    },
    []
  )

  // Update messages; the conversation saves them, see `scheduleSave`
  const updateMessages = useCallback(
    (updater: MessageStateUpdater) => {
      setMessages((prev) => {
        // Returning to the same conversation restores the same request and
        // message IDs. Only the current activation can save its messages.
        if (composerKey !== activeComposer.current) return prev
        const newMessages = applyMessageStateUpdate(prev, updater)
        if (newMessages !== prev) scheduleSave(newMessages)
        return newMessages
      })
    },
    [composerKey, scheduleSave]
  )

  return {
    // State
    config,
    parameterEnabled,
    messages,
    isLoadingMessages: conversations.isLoadingConversation,
    groups,

    // Setters
    setGroups,

    // Actions
    updateConfig,
    updateParameterEnabled,
    updateMessages,
    conversations,
  }
}
