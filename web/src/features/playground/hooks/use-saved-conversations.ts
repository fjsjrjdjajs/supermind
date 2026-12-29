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
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react'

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
  createConversationSaver,
  getConversationTitle,
  prepareMessagesForStorage,
  loadActiveConversationId,
  normalizeStoredMessages,
  removeLegacyMessages,
  saveActiveConversationId,
  saveMessages,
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
  /** The visible conversation owns its message snapshot even while a lookup is pending. */
  sessionRef?: RefObject<{ messages: Message[] }>
  /** Shows a conversation's messages without saving them again. */
  replaceMessages: (messages: Message[], resumedKey?: number) => void
}

interface Activation {
  saved?: SavedConversation
  messages: Message[]
  /** Opens this conversation on the next visit. Off when one failed to load. */
  remember?: boolean
  /** Runs once, after the first save the server accepts. */
  onFirstSave?: () => void
}

interface ConversationSession {
  key: number
  saved?: SavedConversation
  pendingCharges: number
  saver: ConversationSaver
  messages: Message[]
  issue: SaveIssue | null
}

export interface ConversationActivity {
  saved: SavedConversation
  /** A failed checkpoint does not stop a background response. */
  generatingKey?: number
  status: 'generating' | 'saving' | 'unsaved'
  hasLocalChanges: boolean
}

function hasLocalChanges(chat: ConversationSession) {
  return chat.saver.isArriving() || chat.saver.hasUnsavedChanges()
}

function hasPendingWork(chat: ConversationSession) {
  return chat.pendingCharges > 0 || hasLocalChanges(chat)
}

/**
 * The chat's saved conversations: which one is open, saving its changes (an
 * answer as it arrives, see `scheduleSave`), opening another, starting a new
 * one and deleting.
 */
export function useSavedConversations({
  replaceMessages,
  sessionRef,
}: UseSavedConversationsOptions) {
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

  const nextKey = useRef(0)
  const active = useRef<ConversationSession | null>(null)
  const background = useRef(new Map<number, ConversationSession>())
  const [activity, setActivity] = useState<
    ReadonlyMap<number, ConversationActivity>
  >(() => new Map())
  const loadRef = useRef(0)
  const replaceMessagesRef = useRef(replaceMessages)
  replaceMessagesRef.current = replaceMessages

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

  // Publish only state changes, never individual chunks from a hidden chat.
  const refreshActivity = useCallback(() => {
    const next = new Map<number, ConversationActivity>()
    for (const chat of background.current.values()) {
      if (!chat.saved) continue
      let status: ConversationActivity['status'] = 'saving'
      if (chat.issue) status = 'unsaved'
      else if (chat.saver.isArriving()) status = 'generating'
      next.set(chat.saved.id, {
        saved: chat.saved,
        generatingKey: chat.saver.isArriving() ? chat.key : undefined,
        status,
        hasLocalChanges: hasLocalChanges(chat),
      })
    }
    setActivity(next)
  }, [])

  // A refetch after a deletion in another tab must not make a local answer
  // unreachable. Only the displayed list includes these recovery entries.
  const conversationList = useMemo(() => {
    const listed = conversationsQuery.data
    if (!activity.size) return listed
    let rows = listed ?? []
    const ids = new Set(rows.map((item) => item.id))
    for (const { saved } of activity.values()) {
      if (!ids.has(saved.id)) rows = upsertConversation(rows, saved)
    }
    return rows
  }, [conversationsQuery.data, activity])

  const releaseIfIdle = useCallback(
    (chat: ConversationSession) => {
      if (!background.current.has(chat.key)) return
      if (!hasPendingWork(chat)) {
        background.current.delete(chat.key)
        chat.saver.dispose()
      }
      refreshActivity()
    },
    [refreshActivity]
  )

  // The usage log can land after the final text has already been saved.
  const trackAnswerCharge = useCallback(() => {
    // The reply may finish before the next conversation has loaded.
    const chat =
      active.current?.key === composerKey
        ? active.current
        : background.current.get(composerKey)
    if (!chat) return
    chat.pendingCharges++
    return () => {
      chat.pendingCharges--
      if (active.current === chat) {
        // Let the runtime finish even if the last lookup found no usage log.
        if (!chat.pendingCharges) refreshActivity()
      } else {
        releaseIfIdle(chat)
      }
    }
  }, [composerKey, refreshActivity, releaseIfIdle])

  const show = useCallback(
    (chat: ConversationSession, remember = true) => {
      const previous = active.current
      if (previous && previous !== chat) {
        // The reply can finish or hit a revision conflict during the GET for
        // the next chat. Keep its writer until the final save succeeds.
        if (previous.saved && hasPendingWork(previous)) {
          background.current.set(previous.key, previous)
        } else {
          previous.saver.dispose()
        }
      }
      const resumed = background.current.delete(chat.key)
      active.current = chat
      if (sessionRef) sessionRef.current = chat
      refreshActivity()
      setComposerKey(chat.key)
      const id = chat.saved?.id ?? null
      setActiveId(id)
      if (remember) saveActiveConversationId(id)
      setIssue(chat.issue)
      if (resumed) replaceMessagesRef.current(chat.messages, chat.key)
      else replaceMessagesRef.current(chat.messages)
    },
    [refreshActivity, sessionRef]
  )

  /** Start a new activation only for a new chat or a fresh server revision. */
  const activate = useCallback(
    (activation: Activation) => {
      let onFirstSave = activation.onFirstSave
      const chat: ConversationSession = {
        key: ++nextKey.current,
        saved: activation.saved,
        pendingCharges: 0,
        messages: activation.messages,
        issue: null,
        saver: createConversationSaver({
          id: activation.saved?.id ?? null,
          revision: activation.saved?.revision ?? 0,
          create: createSavedConversation,
          update: updateSavedConversation,
          onSaved: (saved) => {
            chat.saved = saved
            keepInList(saved)
            onFirstSave?.()
            onFirstSave = undefined
            if (active.current === chat) {
              setActiveId(saved.id)
              saveActiveConversationId(saved.id)
            }
          },
          onIssue: (next) => {
            if (chat.issue === next) return
            chat.issue = next
            if (active.current === chat) setIssue(next)
            else if (background.current.has(chat.key)) refreshActivity()
          },
          onIdle: () => releaseIfIdle(chat),
        }),
      }
      show(chat, activation.remember)
      return chat.saver
    },
    [keepInList, refreshActivity, releaseIfIdle, show]
  )

  const cancelPendingLoad = useCallback(() => {
    loadRef.current++
  }, [])

  const showNewConversation = useCallback(() => {
    cancelPendingLoad()
    setIsLoadingConversation(false)
    activate({ messages: [] })
  }, [activate, cancelPendingLoad])

  /**
   * Saves what the open conversation still has waiting before another opens.
   * False when the server refused it, so its alert stays until the user
   * decides, or when another load started meanwhile.
   */
  const leaveOpenConversation = useCallback(async (load: number) => {
    const chat = active.current
    if (!chat) return load === loadRef.current
    const { saver } = chat
    // A new conversation needs a server ID to be reachable from the list.
    // Once assigned, its checkpoints can continue in the background.
    const canLeave = () => chat.saved && saver.isArriving() && !chat.issue
    if (saver.hasUnsavedChanges() && !canLeave()) {
      // Also keeps the input closed while the save is on its way.
      setIsLoadingConversation(true)
      await saver.flush()
      if (saver.hasUnsavedChanges() && !canLeave()) {
        if (load === loadRef.current) setIsLoadingConversation(false)
        return false
      }
    }
    return load === loadRef.current
  }, [])

  const openConversation = useCallback(
    async (id: number, quietWhenMissing = false) => {
      const load = ++loadRef.current
      // A saved chat with a write conflict can stay in memory while the
      // user stops another reply. Never substitute a GET if that reply
      // finished saving while its navigation confirmation was open.
      if (!active.current?.issue && !(await leaveOpenConversation(load))) return
      const live = [...background.current.values()].find(
        (chat) => chat.saved?.id === id
      )
      if (
        active.current?.issue &&
        !(active.current.saved && live && hasLocalChanges(live))
      ) {
        return
      }
      if (live) {
        show(live)
        setIsLoadingConversation(false)
        return
      }
      setIsLoadingConversation(true)
      try {
        const { messages, ...saved } = await getSavedConversation(id)
        if (load !== loadRef.current) return
        activate({ saved, messages: normalizeStoredMessages(messages) })
      } catch (error) {
        if (load !== loadRef.current) return
        const missing = getServerErrorStatus(error) === 404
        if (missing) {
          void queryClient.invalidateQueries({ queryKey: listKey })
        }
        if (!(missing && quietWhenMissing)) handleServerError(error)
        // A failed switch keeps the open chat. On return, a confirmed
        // deletion of the idle chat has the same result as on first load.
        if (
          !active.current ||
          (quietWhenMissing && missing && active.current.saved?.id === id)
        ) {
          activate({ messages: [], remember: missing })
        }
      } finally {
        if (load === loadRef.current) setIsLoadingConversation(false)
      }
    },
    [activate, leaveOpenConversation, queryClient, listKey, show]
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
        activate({ saved, messages })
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
    const backgroundSessions = background.current
    const timer = window.setTimeout(() => {
      const legacy = takeLegacyMessages()
      if (legacy) {
        cancelPendingLoad()
        setIsLoadingConversation(false)
        let saved = false
        const saver = activate({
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
      const sessions = [...backgroundSessions.values()]
      if (active.current) sessions.push(active.current)
      active.current = null
      backgroundSessions.clear()
      const sameAccount = useAuthStore.getState().auth.user?.id === userId
      for (const chat of sessions) {
        if (sameAccount) chat.saver.dispose()
        else chat.saver.discard()
      }
    }
    // Runs once per signed-in user.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId])

  const scheduleSave = useCallback((messages: Message[]) => {
    const chat = active.current
    if (!chat) return
    chat.messages = messages
    chat.saver.schedule(messages)
  }, [])

  const updateBackgroundAnswer = useCallback(
    (update: (messages: Message[]) => Message[]) => {
      const chat = background.current.get(composerKey)
      if (!chat) return false
      const next = update(chat.messages)
      if (next !== chat.messages) {
        const wasArriving = chat.saver.isArriving()
        chat.messages = next
        chat.saver.schedule(next)
        if (wasArriving !== chat.saver.isArriving()) refreshActivity()
      }
      return true
    },
    [composerKey, refreshActivity]
  )

  /**
   * Drops the open conversation's unsaved changes and shows its saved copy,
   * or a new chat when it has none.
   */
  const discardChanges = useCallback(() => {
    active.current?.saver.discard()
    active.current = null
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
      if (
        [...background.current.values()].some((chat) => chat.saved?.id === id)
      ) {
        return
      }
      const deleting = id === activeId ? active.current?.saver : null
      if (deleting && (deleting.isArriving() || active.current?.issue)) return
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
        deleting === active.current?.saver
      ) {
        deleting.discard()
        active.current = null
        showNewConversation()
      }
      queryClient.setQueryData<SavedConversation[]>(listKey, (list) =>
        list?.filter((conversation) => conversation.id !== id)
      )
    },
    [activeId, queryClient, showNewConversation, listKey]
  )

  const finishSaving = useCallback(async () => {
    const saver = active.current?.saver
    if (saver?.hasUnsavedChanges()) await saver.flush()
    return (
      saver === active.current?.saver &&
      background.current.size === 0 &&
      !active.current?.pendingCharges &&
      !saver?.hasUnsavedChanges() &&
      !active.current?.issue
    )
  }, [])

  // A background reply can keep the runtime mounted while the user visits
  // another page. The idle chat they return to may have changed elsewhere.
  const refreshIdleConversation = () => {
    const chat = active.current
    if (
      chat?.saved &&
      !chat.issue &&
      !hasPendingWork(chat) &&
      !isLoadingConversation &&
      !isDeleting
    ) {
      void openConversation(chat.saved.id, true)
    }
  }

  const hasSaveIssue =
    issue !== null ||
    [...activity.values()].some((item) => item.status === 'unsaved')
  useEffect(() => {
    if (!hasSaveIssue) return
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (useAuthStore.getState().auth.user?.id !== userId) return
      const needsRecovery = (chat: ConversationSession) =>
        chat.issue !== null && chat.saver.hasUnsavedChanges()
      if (
        !(active.current && needsRecovery(active.current)) &&
        ![...background.current.values()].some(needsRecovery)
      ) {
        return
      }
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', beforeUnload)
    return () => window.removeEventListener('beforeunload', beforeUnload)
  }, [hasSaveIssue, userId])

  return {
    activity,
    conversationList,
    trackAnswerCharge,
    updateBackgroundAnswer,
    finishSaving,
    refreshIdleConversation,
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
      void active.current?.saver.saveAsNew()
    },
    retrySave: () => {
      void active.current?.saver.retry()
    },
    deleteConversation,
  }
}
