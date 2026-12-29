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
import type {
  Message,
  SavedConversation,
  SavedConversationInput,
} from '../../types'
import {
  isAssistantMessagePending,
  sanitizeMessagesOnLoad,
  settleArrivingMessages,
} from '../message/message-streaming-utils'
import { hasMessageContent } from '../message/message-utils'
import { prepareMessagesForStorage } from '../storage/storage'
import { getSaveIssue, type SaveIssue } from './conversation-errors'
import { getConversationTitle } from './saved-conversation-utils'

export const CONVERSATION_SAVE_DELAY_MS = 500
/**
 * How often an answer still arriving is saved as far as it came. Closing the
 * tab then loses at most the last few seconds of it, never the question.
 */
export const ARRIVING_ANSWER_SAVE_INTERVAL_MS = 3000

export interface ConversationSaverOptions {
  /** The saved conversation, or null for one not saved yet. */
  id: number | null
  revision: number
  create: (input: SavedConversationInput) => Promise<SavedConversation>
  update: (
    id: number,
    revision: number,
    input: SavedConversationInput
  ) => Promise<SavedConversation>
  /** After every save that the server accepted. */
  onSaved: (conversation: SavedConversation) => void
  /** With the reason a save failed, then with null once one succeeds. */
  onIssue: (issue: SaveIssue | null) => void
  /** The last write settled and no more text is expected. */
  onIdle?: () => void
  delayMs?: number
}

export interface ConversationSaver {
  /** Debounces edits and checkpoints a reply until it completes. */
  schedule: (messages: Message[]) => void
  isArriving: () => boolean
  /** Saves the last scheduled messages now; resolves once they are sent. */
  flush: () => Promise<void>
  /** Saves again after a full or failed save, without a new change. */
  retry: () => Promise<void>
  /** Keeps these messages as a new conversation, apart from the old one. */
  saveAsNew: () => Promise<void>
  /** Whether changes are waiting, in flight, or were refused. */
  hasUnsavedChanges: () => boolean
  /** Saves what is still waiting, then takes no more changes. */
  dispose: () => void
  /**
   * Drops what is still waiting and reports nothing more, not even a save
   * already sent: for a conversation the user deleted or left behind.
   */
  discard: () => void
}

/**
 * Saves one conversation of the chat, one request at a time. Each save
 * carries the revision the previous one returned, so the server refuses it
 * when another tab saved in between. Saving then stops until the user picks
 * which copy to keep; a full or failed save waits for the next change.
 */
export function createConversationSaver(
  options: ConversationSaverOptions
): ConversationSaver {
  let id = options.id
  let revision = options.revision
  let lastScheduled: Message[] | null = null
  let unsaved: Message[] | null = null
  let saving = false
  let timer: ReturnType<typeof setTimeout> | null = null
  let queue: Promise<void> = Promise.resolve()
  let waitForUser = false
  let waitForChange = false
  let closed = false
  let discarded = false
  let arriving: Message[] | null = null
  let checkpointAt = 0
  let checkpointTimer: ReturnType<typeof setTimeout> | null = null
  let full = false

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }

  const saveUnsaved = async (): Promise<void> => {
    if (!unsaved || waitForUser || waitForChange) return
    const messages = unsaved
    unsaved = null
    saving = true
    try {
      const stored = prepareMessagesForStorage(messages)
      if (id === null && stored.length === 0) return
      const input = { title: getConversationTitle(stored), messages: stored }
      const saved =
        id === null
          ? await options.create(input)
          : await options.update(id, revision, input)
      if (discarded) return
      id = saved.id
      revision = saved.revision
      full = false
      options.onIssue(null)
      options.onSaved(saved)
    } catch (error) {
      if (discarded) return
      const issue = getSaveIssue(error)
      full = issue.kind === 'full'
      // A change scheduled while this save was on its way is still sent.
      const changedSince = unsaved !== null
      unsaved ??= messages
      if (issue.kind === 'stale' || issue.kind === 'missing') {
        waitForUser = true
      } else if (!changedSince) {
        waitForChange = true
      }
      options.onIssue(issue)
    } finally {
      saving = false
      if (!discarded && !arriving && !unsaved) options.onIdle?.()
    }
  }

  const flush = (): Promise<void> => {
    clearTimer()
    queue = queue.then(saveUnsaved)
    return queue
  }

  const queueSave = (messages: Message[], immediate: boolean) => {
    lastScheduled = messages
    unsaved = messages
    waitForChange = false
    if (waitForUser) return
    clearTimer()
    if (immediate) {
      void flush()
    } else {
      timer = setTimeout(() => {
        timer = null
        void flush()
      }, options.delayMs ?? CONVERSATION_SAVE_DELAY_MS)
    }
  }

  const cancelCheckpoint = () => {
    if (checkpointTimer !== null) clearTimeout(checkpointTimer)
    checkpointTimer = null
  }

  const checkpoint = () => {
    cancelCheckpoint()
    checkpointAt = Date.now() + ARRIVING_ANSWER_SAVE_INTERVAL_MS
    // If history is full, wait until the answer ends to try again.
    if (arriving && !full) queueSave(settleArrivingMessages(arriving), true)
  }

  return {
    isArriving: () => arriving !== null,
    schedule(messages) {
      if (closed) return
      const pending = messages.find(isAssistantMessagePending)
      if (!pending) {
        const ended = arriving !== null
        arriving = null
        cancelCheckpoint()
        queueSave(messages, ended)
        return
      }

      // Save the question and its first visible text immediately. The timer
      // also saves a partial reply if the stream subsequently stalls.
      const previous = arriving?.find(isAssistantMessagePending)
      arriving = messages
      const wait = checkpointAt - Date.now()
      if (
        !previous ||
        (!hasMessageContent(previous) && hasMessageContent(pending)) ||
        wait <= 0
      ) {
        checkpoint()
      } else {
        checkpointTimer ??= setTimeout(checkpoint, wait)
      }
    },
    flush,
    retry() {
      waitForChange = false
      return flush()
    },
    saveAsNew() {
      id = null
      revision = 0
      waitForUser = false
      waitForChange = false
      unsaved ??= lastScheduled
      return flush()
    },
    hasUnsavedChanges() {
      return !discarded && (saving || unsaved !== null || timer !== null)
    },
    dispose() {
      if (closed) return
      closed = true
      cancelCheckpoint()
      if (arriving) {
        queueSave(sanitizeMessagesOnLoad(arriving), true)
        arriving = null
      }
      if (timer !== null) void flush()
    },
    discard() {
      closed = true
      discarded = true
      cancelCheckpoint()
      arriving = null
      clearTimer()
      unsaved = null
    },
  }
}
