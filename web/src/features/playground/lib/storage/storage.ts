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
import { useAuthStore } from '@/stores/auth-store'

import { MESSAGE_STATUS, STORAGE_KEYS } from '../../constants'
import type { PlaygroundConfig, ParameterEnabled, Message } from '../../types'
import {
  interruptAssistantMessage,
  isPendingAssistantMessage,
} from '../message/message-streaming-utils'
import {
  getMessageContent,
  updateCurrentVersionContent,
} from '../message/message-utils'
import {
  MAX_LOADED_MESSAGE_CHARS,
  MAX_LOADED_MESSAGES_CHARS,
  MAX_STORED_MESSAGES,
  STORAGE_VERSION,
  messagesSchema,
  parameterEnabledSchema,
  playgroundConfigSchema,
} from './storage-schema'

type StoredEnvelope<T> = {
  version: number
  data: T
}

const TRUNCATED_CONTENT_SUFFIX = '\n\n[...]'
const MIN_PREFIX_COLLAPSE_LENGTH = 2000
const MIN_REPEATED_SECTION_COUNT = 3
const SECTION_HEADING_LINE_PATTERN = /^#{2,6}\s+\d+\.\s+.+$/gm

function getUserStorageKey(
  key: string,
  userId = useAuthStore.getState().auth.user?.id
): string | null {
  // Legacy data has no owner; never assign it to the next signed-in account.
  for (const legacyKey of Object.values(STORAGE_KEYS)) {
    localStorage.removeItem(legacyKey)
  }
  return userId == null ? null : `${key}:${userId}`
}

function readStoredValue(baseKey: string): unknown | null {
  const key = getUserStorageKey(baseKey)
  if (!key) return null
  const saved = localStorage.getItem(key)
  if (!saved) return null

  return JSON.parse(saved) as unknown
}

function unwrapStoredValue(value: unknown): unknown {
  if (!value || typeof value !== 'object') {
    return value
  }

  if ('version' in value && 'data' in value) {
    return (value as StoredEnvelope<unknown>).data
  }

  return value
}

function writeStoredValue<T>(baseKey: string, data: T): void {
  const key = getUserStorageKey(baseKey)
  if (!key) return
  const payload: StoredEnvelope<T> = {
    version: STORAGE_VERSION,
    data,
  }

  localStorage.setItem(key, JSON.stringify(payload))
}

function trimMessages(messages: Message[]): Message[] {
  if (messages.length <= MAX_STORED_MESSAGES) {
    return messages
  }

  return messages.slice(-MAX_STORED_MESSAGES)
}

function getMessageSize(message: Message): number {
  const versionsSize = message.versions.reduce(
    (total, version) => total + version.content.length,
    0
  )
  const reasoningSize = message.reasoning?.content.length ?? 0

  return versionsSize + reasoningSize + (message.errorMessage?.length ?? 0)
}

function truncateText(text: string, maxLength: number): string {
  if (text.length <= maxLength) {
    return text
  }

  if (maxLength <= TRUNCATED_CONTENT_SUFFIX.length) {
    return text.slice(0, maxLength)
  }

  return `${text.slice(0, maxLength - TRUNCATED_CONTENT_SUFFIX.length)}${TRUNCATED_CONTENT_SUFFIX}`
}

type SectionOccurrence = {
  heading: string
  index: number
}

function getSectionOccurrences(text: string): SectionOccurrence[] {
  const occurrences: SectionOccurrence[] = []
  const matches = text.matchAll(SECTION_HEADING_LINE_PATTERN)
  for (const match of matches) {
    const index = match.index
    if (index === undefined) {
      continue
    }

    occurrences.push({
      heading: match[0],
      index,
    })
  }

  return occurrences
}

function getHeadingCounts(
  occurrences: SectionOccurrence[]
): Map<string, number> {
  const counts = new Map<string, number>()

  for (const occurrence of occurrences) {
    counts.set(occurrence.heading, (counts.get(occurrence.heading) ?? 0) + 1)
  }

  return counts
}

function findLastRepeatedSectionRunStart(text: string): number {
  const occurrences = getSectionOccurrences(text)
  const headingCounts = getHeadingCounts(occurrences)
  const lastRepeatedIndexes: number[] = []
  const seenHeadings = new Set<string>()

  for (let index = occurrences.length - 1; index >= 0; index--) {
    const occurrence = occurrences[index]
    const count = headingCounts.get(occurrence.heading) ?? 0

    if (
      count < MIN_REPEATED_SECTION_COUNT ||
      seenHeadings.has(occurrence.heading)
    ) {
      continue
    }

    seenHeadings.add(occurrence.heading)
    lastRepeatedIndexes.push(occurrence.index)
  }

  if (lastRepeatedIndexes.length === 0) {
    return -1
  }

  return Math.min(...lastRepeatedIndexes)
}

function collapseRepeatedSectionSnapshots(text: string): string {
  if (text.length < MIN_PREFIX_COLLAPSE_LENGTH) {
    return text
  }

  const lastRepeatedRunStart = findLastRepeatedSectionRunStart(text)
  if (lastRepeatedRunStart === -1) {
    return text
  }

  return text.slice(lastRepeatedRunStart)
}

function normalizeStoredMessageForLoad(message: Message): Message {
  let changed = false
  const versions = message.versions.map((version) => {
    const collapsedContent = collapseRepeatedSectionSnapshots(version.content)
    const content = truncateText(collapsedContent, MAX_LOADED_MESSAGE_CHARS)

    if (content === version.content && collapsedContent === version.content) {
      return version
    }

    changed = true
    return {
      ...version,
      content,
    }
  })

  const reasoning = message.reasoning
    ? {
        ...message.reasoning,
        content: truncateText(
          message.reasoning.content,
          MAX_LOADED_MESSAGE_CHARS
        ),
      }
    : undefined

  if (reasoning?.content !== message.reasoning?.content) {
    changed = true
  }

  const normalized = changed ? { ...message, versions, reasoning } : message

  // Earlier versions stored these translated placeholders in the response
  // body. Real request failures carry errorCode, even when it is null.
  if (
    normalized.from === 'assistant' &&
    normalized.status === MESSAGE_STATUS.ERROR &&
    normalized.startedAt !== undefined &&
    normalized.isReasoningStreaming === false &&
    normalized.errorCode === undefined &&
    !normalized.errorMessage &&
    normalized.versions.length === 1
  ) {
    const text = getMessageContent(normalized)
    if (
      text === 'Request error occurred: Generation was interrupted' ||
      text === 'Произошла ошибка запроса: Генерация была прервана'
    ) {
      return {
        ...updateCurrentVersionContent(normalized, ''),
        status: MESSAGE_STATUS.COMPLETE,
        interrupted: true,
      }
    }
  }

  if (!isPendingAssistantMessage(normalized)) return normalized

  // An old, in-flight message has no trustworthy end time on reload.
  const interrupted = interruptAssistantMessage(
    normalized,
    normalized.completedAt ??
      normalized.reasoning?.completedAt ??
      normalized.startedAt ??
      normalized.createdAt
  )
  if (normalized.completedAt !== undefined) return interrupted
  return { ...interrupted, completedAt: undefined, durationMs: undefined }
}

function trimMessagesByContentSize(messages: Message[]): Message[] {
  let totalSize = 0
  const result: Message[] = []

  for (let index = messages.length - 1; index >= 0; index--) {
    let message = messages[index]
    if (
      message.errorMessage &&
      message.errorMessage.length > MAX_LOADED_MESSAGE_CHARS
    ) {
      message = {
        ...message,
        errorMessage: truncateText(
          message.errorMessage,
          MAX_LOADED_MESSAGE_CHARS
        ),
      }
    }
    const messageSize = getMessageSize(message)

    if (
      result.length > 0 &&
      totalSize + messageSize > MAX_LOADED_MESSAGES_CHARS
    ) {
      break
    }

    totalSize += messageSize
    result.push(message)
  }

  return result.reverse()
}

/**
 * Load playground config from localStorage
 */
export function loadConfig(): Partial<PlaygroundConfig> {
  try {
    const saved = readStoredValue(STORAGE_KEYS.CONFIG)
    if (!saved) return {}

    return playgroundConfigSchema.parse(unwrapStoredValue(saved))
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('Failed to load config:', error)
  }
  return {}
}

/**
 * Save playground config to localStorage
 */
export function saveConfig(config: Partial<PlaygroundConfig>): void {
  try {
    const parsed = playgroundConfigSchema.parse(config)
    writeStoredValue(STORAGE_KEYS.CONFIG, parsed)
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('Failed to save config:', error)
  }
}

/**
 * Load parameter enabled state from localStorage
 */
export function loadParameterEnabled(): Partial<ParameterEnabled> {
  try {
    const saved = readStoredValue(STORAGE_KEYS.PARAMETER_ENABLED)
    if (!saved) return {}

    return parameterEnabledSchema.parse(unwrapStoredValue(saved))
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('Failed to load parameter enabled:', error)
  }
  return {}
}

/**
 * Save parameter enabled state to localStorage
 */
export function saveParameterEnabled(
  parameterEnabled: Partial<ParameterEnabled>
): void {
  try {
    const parsed = parameterEnabledSchema.parse(parameterEnabled)
    writeStoredValue(STORAGE_KEYS.PARAMETER_ENABLED, parsed)
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('Failed to save parameter enabled:', error)
  }
}

/**
 * Check, repair and trim a stored message list, as the chat shows it.
 * Throws when the value is not a message list.
 */
export function normalizeStoredMessages(value: unknown): Message[] {
  const parsed = messagesSchema.parse(value) as Message[]
  const normalized = parsed.map(normalizeStoredMessageForLoad)
  return trimMessagesByContentSize(trimMessages(normalized))
}

/**
 * The message list as it is stored: the newest messages within the size
 * limits, without fields kept only in memory such as attached images.
 */
export function prepareMessagesForStorage(messages: Message[]): Message[] {
  return messagesSchema.parse(
    trimMessagesByContentSize(trimMessages(messages))
  ) as Message[]
}

/**
 * Load messages from localStorage
 */
export function loadMessages(): Message[] | null {
  try {
    const saved = readStoredValue(STORAGE_KEYS.MESSAGES)
    if (!saved) return null

    return normalizeStoredMessages(unwrapStoredValue(saved))
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('Failed to load messages:', error)
  }
  return null
}

/**
 * Take the chat history an earlier version kept in this browser, removing it
 * so a second tab does not move it to the server again. Returns null when
 * there is none.
 */
export function takeLegacyMessages(): Message[] | null {
  const messages = loadMessages()
  removeLegacyMessages()
  return messages && messages.length > 0 ? messages : null
}

/** Removes the chat history an earlier version kept in this browser. */
export function removeLegacyMessages(): void {
  const key = getUserStorageKey(STORAGE_KEYS.MESSAGES)
  if (key) localStorage.removeItem(key)
}

/**
 * Save messages to localStorage
 */
export function saveMessages(messages: Message[]): void {
  try {
    // Store only what loadMessages would keep so history never outgrows the quota
    writeStoredValue(STORAGE_KEYS.MESSAGES, prepareMessagesForStorage(messages))
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('Failed to save messages:', error)
  }
}

/**
 * The id of the saved conversation the chat showed last, or null for a new
 * conversation.
 */
export function loadActiveConversationId(): number | null {
  try {
    const saved = unwrapStoredValue(
      readStoredValue(STORAGE_KEYS.ACTIVE_CONVERSATION)
    )
    return typeof saved === 'number' && Number.isSafeInteger(saved) && saved > 0
      ? saved
      : null
  } catch {
    return null
  }
}

export function saveActiveConversationId(id: number | null): void {
  const key = getUserStorageKey(STORAGE_KEYS.ACTIVE_CONVERSATION)
  if (!key) return
  if (id === null) {
    localStorage.removeItem(key)
    return
  }
  writeStoredValue(STORAGE_KEYS.ACTIVE_CONVERSATION, id)
}

export function clearPlaygroundData(session?: {
  userId: number | undefined
  signal: AbortSignal
}): void {
  if (
    session &&
    (session.userId === undefined ||
      (session.signal.aborted &&
        session.userId === useAuthStore.getState().auth.user?.id))
  ) {
    return
  }
  try {
    for (const baseKey of Object.values(STORAGE_KEYS)) {
      const key = getUserStorageKey(baseKey, session?.userId)
      if (key) localStorage.removeItem(key)
    }
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('Failed to clear playground data:', error)
  }
}
