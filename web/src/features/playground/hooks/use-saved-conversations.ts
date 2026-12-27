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
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { handleServerError } from '@/lib/handle-server-error'
import { getServerErrorStatus } from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

import {
  createSavedConversation,
  deleteSavedConversation,
  getSavedConversation,
  listSavedConversations,
  updateSavedConversation,
} from '../api'
import {
  ARRIVING_ANSWER_SAVE_INTERVAL_MS,
  createConversationSaver,
  getConversationTitle,
  hasMessageContent,
  prepareMessagesForStorage,
  isAssistantMessagePending,
  loadActiveConversationId,
  normalizeStoredMessages,
  removeLegacyMessages,
  sanitizeMessagesOnLoad,
  saveActiveConversationId,
  saveMessages,
  settleArrivingMessages,
  takeLegacyMessages,
  upsertConversation,
  type ConversationSaver,
  type SaveIssue,
} from '../lib'
import type { Message, SavedConversation } from '../types'

export function savedConversationsQueryKey(userId: number | undefined) {
  return ['playground', 'saved-conversations', userId ?? null] as const
}

interface UseSavedConversationsOptions {
  /** Shows a conversation's messages without saving them again. */
  replaceMessages: (messages: Message[]) => void
}

interface Activation {
  id: number | null
  revision: number
  messages: Message[]
  /** Opens this conversation on the next visit. Off when one failed to load. */
  remember?: boolean
  /** Runs once, after the first save the server accepts. */
  onFirstSave?: () => void
}

/**
 * The chat's saved conversations: which one is open, saving its changes (an
 * answer as it arrives, see `scheduleSave`), opening another, starting a new
 * one and deleting.
 */
export function useSavedConversations(options: UseSavedConversationsOptions) {
  const queryClient = useQueryClient()
  const userId = useAuthStore((state) => state.auth.user?.id)
  const listKey = useMemo(() => savedConversationsQueryKey(userId), [userId])

  const [activeId, setActiveId] = useState<number | null>(null)
  // A fresh composer belongs to an actual conversation switch. The first
  // save assigns an id without switching, and two new chats both have no id.
  const [composerKey, setComposerKey] = useState(0)
  const [issue, setIssue] = useState<SaveIssue | null>(null)
  const [isLoadingConversation, setIsLoadingConversation] = useState(true)
  const [isDeleting, setIsDeleting] = useState(false)

  const saverRef = useRef<ConversationSaver | null>(null)
  const loadRef = useRef(0)
  const issueRef = useRef<SaveIssue | null>(null)
  // The messages while an answer arrives, when they were last saved, and the
  // next save planned for them.
  const arrivingRef = useRef<Message[] | null>(null)
  const arrivingSavedAtRef = useRef<number | null>(null)
  const arrivingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const replaceMessagesRef = useRef(options.replaceMessages)
  replaceMessagesRef.current = options.replaceMessages

  const conversationsQuery = useQuery({
    queryKey: listKey,
    queryFn: listSavedConversations,
    enabled: userId != null,
  })

  const keepInList = useCallback(
    (saved: SavedConversation) => {
      const upsert = () =>
        queryClient.setQueryData<SavedConversation[]>(
          listKey,
          (list) => list && upsertConversation(list, saved)
        )
      if (queryClient.getQueryData(listKey)) {
        upsert()
        return
      }
      // The first list may have left before this save and answer without
      // it; a refetch would only join that request, so add the save after.
      queryClient
        .fetchQuery({ queryKey: listKey, queryFn: listSavedConversations })
        .then(upsert)
        .catch(() => {
          // The list shows its own error and a retry.
        })
    },
    [queryClient, listKey]
  )

  const stopArriving = useCallback(() => {
    if (arrivingTimerRef.current !== null) {
      clearTimeout(arrivingTimerRef.current)
      arrivingTimerRef.current = null
    }
    arrivingRef.current = null
    arrivingSavedAtRef.current = null
  }, [])

  /** Saves the answer still arriving the way a reload would show it now. */
  const saveArriving = useCallback(() => {
    arrivingTimerRef.current = null
    const messages = arrivingRef.current
    const saver = saverRef.current
    if (!messages || !saver) return
    arrivingSavedAtRef.current = Date.now()
    // Refused for lack of room: tried again once the answer ends.
    if (issueRef.current?.kind === 'full') return
    saver.schedule(settleArrivingMessages(messages))
    void saver.flush()
  }, [])

  /** Shows a conversation and saves its changes from now on. */
  const activate = useCallback(
    (activation: Activation) => {
      saverRef.current?.dispose()
      let onFirstSave = activation.onFirstSave
      const saver = createConversationSaver({
        id: activation.id,
        revision: activation.revision,
        create: createSavedConversation,
        update: updateSavedConversation,
        onSaved: (saved) => {
          keepInList(saved)
          onFirstSave?.()
          onFirstSave = undefined
          if (saverRef.current === saver) {
            setActiveId(saved.id)
            saveActiveConversationId(saved.id)
          }
        },
        onIssue: (next) => {
          if (saverRef.current !== saver) return
          issueRef.current = next
          setIssue(next)
        },
      })
      saverRef.current = saver
      stopArriving()
      setComposerKey((key) => key + 1)
      setActiveId(activation.id)
      if (activation.remember !== false) {
        saveActiveConversationId(activation.id)
      }
      issueRef.current = null
      setIssue(null)
      replaceMessagesRef.current(activation.messages)
      return saver
    },
    [keepInList, stopArriving]
  )

  const cancelPendingLoad = useCallback(() => {
    loadRef.current++
  }, [])

  const showNewConversation = useCallback(() => {
    cancelPendingLoad()
    setIsLoadingConversation(false)
    activate({ id: null, revision: 0, messages: [] })
  }, [activate, cancelPendingLoad])

  /**
   * Saves what the open conversation still has waiting before another opens.
   * False when the server refused it, so its alert stays until the user
   * decides, or when another load started meanwhile.
   */
  const leaveOpenConversation = useCallback(async (load: number) => {
    const saver = saverRef.current
    if (saver?.hasUnsavedChanges()) {
      // Also keeps the input closed while the save is on its way.
      setIsLoadingConversation(true)
      await saver.flush()
      if (saver.hasUnsavedChanges()) {
        if (load === loadRef.current) setIsLoadingConversation(false)
        return false
      }
    }
    return load === loadRef.current
  }, [])

  const openConversation = useCallback(
    async (id: number, quietWhenMissing = false) => {
      const load = ++loadRef.current
      if (!(await leaveOpenConversation(load))) return
      setIsLoadingConversation(true)
      try {
        const conversation = await getSavedConversation(id)
        if (load !== loadRef.current) return
        activate({
          id: conversation.id,
          revision: conversation.revision,
          messages: normalizeStoredMessages(conversation.messages),
        })
      } catch (error) {
        if (load !== loadRef.current) return
        const missing = getServerErrorStatus(error) === 404
        if (missing) {
          void queryClient.invalidateQueries({ queryKey: listKey })
        }
        if (!(missing && quietWhenMissing)) handleServerError(error)
        // A failed switch keeps the open conversation, its draft and saver.
        // On initial load there is no previous conversation to return to.
        if (!saverRef.current) {
          activate({ id: null, revision: 0, messages: [], remember: missing })
        }
      } finally {
        if (load === loadRef.current) setIsLoadingConversation(false)
      }
    },
    [activate, leaveOpenConversation, queryClient, listKey]
  )

  const startNewConversation = useCallback(async () => {
    const load = ++loadRef.current
    if (await leaveOpenConversation(load)) showNewConversation()
  }, [leaveOpenConversation, showNewConversation])

  // Reserve a separate saved conversation before sending the new request.
  // A full history or a failed save leaves the original conversation open.
  const forkConversation = useCallback(
    async (messages: Message[]) => {
      const load = ++loadRef.current
      if (!(await leaveOpenConversation(load))) return false
      setIsLoadingConversation(true)
      try {
        const prefix = prepareMessagesForStorage(messages.slice(0, -1))
        const saved = await createSavedConversation({
          title: getConversationTitle(prefix),
          messages: prefix,
        })
        if (load !== loadRef.current) return false
        keepInList(saved)
        activate({ id: saved.id, revision: saved.revision, messages })
        return true
      } catch (error) {
        if (load === loadRef.current) handleServerError(error)
        return false
      } finally {
        if (load === loadRef.current) setIsLoadingConversation(false)
      }
    },
    [activate, keepInList, leaveOpenConversation]
  )

  // Open the conversation shown last. A history an earlier version kept in
  // this browser moves to the server first and opens instead. The work waits
  // one tick so React's development double mount runs it once.
  useEffect(() => {
    if (userId == null) {
      setIsLoadingConversation(false)
      return
    }
    const timer = window.setTimeout(() => {
      const legacy = takeLegacyMessages()
      if (legacy) {
        cancelPendingLoad()
        setIsLoadingConversation(false)
        let saved = false
        const saver = activate({
          id: null,
          revision: 0,
          messages: legacy,
          onFirstSave: () => {
            saved = true
            // Drops the copy put back after a failed first save.
            removeLegacyMessages()
          },
        })
        saver.schedule(legacy)
        void saver.flush().then(() => {
          // Until the server has it, the history stays in this browser.
          if (!saved && useAuthStore.getState().auth.user?.id === userId) {
            saveMessages(legacy)
          }
        })
        return
      }
      const storedId = loadActiveConversationId()
      if (storedId === null) {
        showNewConversation()
      } else {
        void openConversation(storedId, true)
      }
    }, 0)
    return () => {
      window.clearTimeout(timer)
      cancelPendingLoad()
      const saver = saverRef.current
      saverRef.current = null
      const arriving = arrivingRef.current
      stopArriving()
      if (!saver) return
      if (useAuthStore.getState().auth.user?.id !== userId) {
        // Signed out or into another account: the requests would no longer
        // be this user's.
        saver.discard()
        return
      }
      // Leaving the chat keeps an answer still arriving, as far as it came.
      if (arriving) {
        saver.schedule(sanitizeMessagesOnLoad(arriving))
      }
      saver.dispose()
    }
    // Runs once per signed-in user.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId])

  /**
   * Saves the messages after a quiet period. While an answer arrives, the
   * question and the first text are saved immediately. Later chunks are
   * batched until the next checkpoint or the end of the answer.
   */
  const scheduleSave = useCallback(
    (messages: Message[]) => {
      const saver = saverRef.current
      const pending = messages.find(isAssistantMessagePending)
      if (!pending) {
        const answerEnded = arrivingRef.current !== null
        stopArriving()
        saver?.schedule(messages)
        if (answerEnded) void saver?.flush()
        return
      }
      const previous = arrivingRef.current?.find(isAssistantMessagePending)
      arrivingRef.current = messages
      if (
        previous &&
        !hasMessageContent(previous) &&
        hasMessageContent(pending)
      ) {
        if (arrivingTimerRef.current !== null) {
          clearTimeout(arrivingTimerRef.current)
        }
        saveArriving()
        return
      }
      if (arrivingTimerRef.current !== null) return
      const savedAt = arrivingSavedAtRef.current
      const wait =
        savedAt === null
          ? 0
          : savedAt + ARRIVING_ANSWER_SAVE_INTERVAL_MS - Date.now()
      if (wait > 0) {
        arrivingTimerRef.current = setTimeout(saveArriving, wait)
      } else {
        saveArriving()
      }
    },
    [saveArriving, stopArriving]
  )

  /**
   * Drops the open conversation's unsaved changes and shows its saved copy,
   * or a new chat when it has none.
   */
  const discardChanges = useCallback(() => {
    saverRef.current?.discard()
    saverRef.current = null
    if (activeId === null || issue?.kind === 'missing') {
      void queryClient.invalidateQueries({ queryKey: listKey })
      showNewConversation()
    } else {
      void openConversation(activeId, true)
    }
  }, [
    activeId,
    issue,
    listKey,
    openConversation,
    queryClient,
    showNewConversation,
  ])

  const deleteConversation = useCallback(
    async (id: number) => {
      const deleting = id === activeId ? saverRef.current : null
      const load = deleting ? ++loadRef.current : null
      setIsDeleting(true)
      if (deleting) setIsLoadingConversation(true)
      try {
        await deleteSavedConversation(id)
      } catch (error) {
        if (getServerErrorStatus(error) !== 404) {
          if (load === loadRef.current) setIsLoadingConversation(false)
          handleServerError(error)
          return
        }
      } finally {
        setIsDeleting(false)
      }
      if (
        deleting &&
        load === loadRef.current &&
        deleting === saverRef.current
      ) {
        deleting.discard()
        saverRef.current = null
        showNewConversation()
      }
      queryClient.setQueryData<SavedConversation[]>(listKey, (list) =>
        list?.filter((conversation) => conversation.id !== id)
      )
    },
    [activeId, queryClient, showNewConversation, listKey]
  )

  const finishSaving = useCallback(async () => {
    const saver = saverRef.current
    if (saver?.hasUnsavedChanges()) await saver.flush()
    return (
      saver === saverRef.current &&
      !saver?.hasUnsavedChanges() &&
      !issueRef.current
    )
  }, [])

  return {
    finishSaving,
    conversationsQuery,
    composerKey,
    activeId,
    issue,
    isLoadingConversation,
    isDeleting,
    scheduleSave,
    openConversation: (id: number) => openConversation(id),
    startNewConversation,
    forkConversation,
    discardChanges,
    saveAsNewConversation: () => {
      void saverRef.current?.saveAsNew()
    },
    retrySave: () => {
      void saverRef.current?.retry()
    },
    deleteConversation,
  }
}
