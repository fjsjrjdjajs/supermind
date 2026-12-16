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
  delayMs?: number
}

export interface ConversationSaver {
  /** Saves the messages after a short quiet period. */
  schedule: (messages: Message[]) => void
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
      options.onIssue(null)
      options.onSaved(saved)
    } catch (error) {
      if (discarded) return
      const issue = getSaveIssue(error)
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
    }
  }

  const flush = (): Promise<void> => {
    clearTimer()
    queue = queue.then(saveUnsaved)
    return queue
  }

  return {
    schedule(messages) {
      if (closed) return
      lastScheduled = messages
      unsaved = messages
      waitForChange = false
      if (waitForUser) return
      clearTimer()
      timer = setTimeout(() => {
        timer = null
        void flush()
      }, options.delayMs ?? CONVERSATION_SAVE_DELAY_MS)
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
      if (timer !== null) void flush()
    },
    discard() {
      closed = true
      discarded = true
      clearTimer()
      unsaved = null
    },
  }
}
