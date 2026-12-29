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
  const visibleSession = useRef({ messages })

  const [groups, setGroups] = useState<GroupOption[]>([])

  const activeComposer = useRef<number | null>(null)
  const conversations = useSavedConversations({
    sessionRef: visibleSession,
    replaceMessages: async (loaded, resumedKey) => {
      const session = visibleSession.current
      // Route a chunk synchronously even if it arrives before React commits
      // the switch. A fresh server load must reject callbacks from old visits.
      activeComposer.current = resumedKey ?? null
      session.messages = loaded
      setMessages(loaded)
      if (resumedKey !== undefined) return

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
      const quota = await getRequestQuota(answer.requestId).catch(
        () => undefined
      )
      if (quota === undefined) return
      // The same key can occur in another conversation or revision.
      const index = session.messages.indexOf(answer)
      if (index === -1) return
      const next = [...session.messages]
      next[index] = { ...answer, quota }
      session.messages = next
      if (visibleSession.current === session) setMessages(next)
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
      if (composerKey !== activeComposer.current) return
      const session = visibleSession.current
      const next = applyMessageStateUpdate(session.messages, updater)
      if (next === session.messages) return
      session.messages = next
      setMessages(next)
      scheduleSave(next)
    },
    [composerKey, scheduleSave]
  )

  const markModelUnavailable = useCallback((group: string, model: string) => {
    setConfig((prev) => {
      if (prev.group !== group || prev.model !== model) return prev
      const updated = { ...prev, keepRejectedModel: true }
      saveConfig(updated)
      return updated
    })
  }, [])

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
    markModelUnavailable,
    updateParameterEnabled,
    updateMessages,
    conversations,
  }
}
