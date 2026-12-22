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
import { afterEach, beforeEach, expect, test } from 'vitest'

import { useAuthStore } from '@/stores/auth-store'

import { STORAGE_KEYS } from '../../../constants'
import type { Message } from '../../../types'
import {
  clearPlaygroundData,
  loadConfig,
  loadMessages,
  loadParameterEnabled,
  normalizeStoredMessages,
  prepareMessagesForStorage,
  saveConfig,
  saveMessages,
  saveParameterEnabled,
} from '../storage'
import { MAX_LOADED_MESSAGE_CHARS } from '../storage-schema'

test.each(['', 'First paragraph'])(
  'restores a saved interrupted reply %j without changing the model text',
  (content) => {
    const reply: Message = {
      key: 'a',
      from: 'assistant',
      versions: [{ id: 'v', content }],
      status: 'complete',
      interrupted: true,
    }
    expect(normalizeStoredMessages(prepareMessagesForStorage([reply]))).toEqual(
      [reply]
    )
    expect(
      normalizeStoredMessages([
        { ...reply, interrupted: undefined, status: 'streaming' },
      ])[0]
    ).toMatchObject(reply)
  }
)

test.each([
  'Request error occurred: Generation was interrupted',
  'Произошла ошибка запроса: Генерация была прервана',
])('repairs only legacy chat interruption placeholders (%s)', (content) => {
  const snapshot: Message = {
    key: 'a',
    from: 'assistant',
    status: 'error',
    versions: [{ id: 'v', content }],
    isReasoningStreaming: false,
    startedAt: 123,
  }
  const failure = { ...snapshot, errorCode: null, completedAt: 456 }
  const [repaired, original] = normalizeStoredMessages([snapshot, failure])
  expect(repaired).toMatchObject({
    status: 'complete',
    interrupted: true,
    versions: [{ id: 'v', content: '' }],
  })
  expect(original).toEqual(failure)
})

const messages: Message[] = [
  {
    key: 'a-chat',
    from: 'user',
    versions: [{ id: 'a-version', content: 'Account A private chat' }],
  },
]

beforeEach(() => {
  localStorage.clear()
  useAuthStore.getState().auth.reset()
})

afterEach(() => {
  localStorage.clear()
  useAuthStore.getState().auth.reset()
})

test('switching accounts isolates config, messages and parameter toggles and preserves returning account data', () => {
  useAuthStore.getState().auth.setUser({ id: 1, username: 'A', role: 1 })
  saveConfig({ model: 'account-a-model' })
  saveMessages(messages)
  saveParameterEnabled({ temperature: true })

  useAuthStore.getState().auth.reset()
  useAuthStore.getState().auth.setUser({ id: 2, username: 'B', role: 1 })
  expect(loadConfig()).toEqual({})
  expect(loadMessages()).toBeNull()
  expect(loadParameterEnabled()).toEqual({})
  saveConfig({ model: 'account-b-model' })
  saveMessages([])
  saveParameterEnabled({ temperature: false })

  useAuthStore.getState().auth.setUser({ id: 1, username: 'A', role: 1 })
  expect(loadConfig()).toEqual({ model: 'account-a-model' })
  expect(loadMessages()).toEqual(messages)
  expect(loadParameterEnabled()).toEqual({ temperature: true })

  clearPlaygroundData()
  expect(loadMessages()).toBeNull()
  useAuthStore.getState().auth.setUser({ id: 2, username: 'B', role: 1 })
  expect(loadConfig()).toEqual({ model: 'account-b-model' })
  expect(loadMessages()).toEqual([])
  expect(loadParameterEnabled()).toEqual({ temperature: false })
})

test('legacy global data is removed instead of assigned to the first signed-in account', () => {
  localStorage.setItem(
    STORAGE_KEYS.CONFIG,
    JSON.stringify({ model: 'legacy-model' })
  )
  localStorage.setItem(STORAGE_KEYS.MESSAGES, JSON.stringify(messages))
  localStorage.setItem(
    STORAGE_KEYS.PARAMETER_ENABLED,
    JSON.stringify({ temperature: true })
  )
  useAuthStore.getState().auth.setUser({ id: 2, username: 'B', role: 1 })

  expect(loadConfig()).toEqual({})
  expect(loadMessages()).toBeNull()
  expect(loadParameterEnabled()).toEqual({})
  for (const key of Object.values(STORAGE_KEYS)) {
    expect(localStorage.getItem(key)).toBeNull()
  }
})

test('storage calls without a signed-in user do not persist shared data', () => {
  saveConfig({ model: 'signed-out-model' })
  saveMessages(messages)
  saveParameterEnabled({ temperature: true })
  expect(loadConfig()).toEqual({})
  expect(loadMessages()).toBeNull()
  expect(loadParameterEnabled()).toEqual({})
  expect(localStorage.length).toBe(0)
})

test('long history keeps its most recent messages instead of being wiped on load', () => {
  useAuthStore.getState().auth.setUser({ id: 1, username: 'A', role: 1 })
  const longHistory: Message[] = Array.from({ length: 100 }, (_, index) => ({
    key: `m-${index}`,
    from: 'user',
    versions: [{ id: `v-${index}`, content: `${index}:`.padEnd(20_000, 'x') }],
  }))

  saveMessages(longHistory)
  const loaded = loadMessages()

  expect(loaded?.length).toBeGreaterThan(0)
  expect(loaded?.at(-1)?.key).toBe('m-99')
})

test('bounds diagnostics alongside partial text on save and on load', () => {
  const errors: Message[] = ['first', 'second', 'third', 'last'].map((key) => ({
    key,
    from: 'assistant',
    status: 'error',
    versions: [{ id: key, content: 'Part of an answer' }],
    errorMessage: 'x'.repeat(MAX_LOADED_MESSAGE_CHARS + 1),
  }))
  const saved = prepareMessagesForStorage(errors)
  expect(saved.map((message) => message.key)).toEqual(['third', 'last'])
  expect(saved[1].errorMessage).toHaveLength(MAX_LOADED_MESSAGE_CHARS)
  expect(normalizeStoredMessages(errors)).toEqual(saved)
  expect(saved[1].versions[0].content).toBe('Part of an answer')
})

test('keeps the usage and the charged amount of an answer across a reload', () => {
  useAuthStore.getState().auth.setUser({ id: 1, username: 'A', role: 1 })
  const answer: Message = {
    key: 'answer',
    from: 'assistant',
    versions: [{ id: 'answer-version', content: 'Hi' }],
    status: 'complete',
    usage: { model: 'gpt-5-mini', promptTokens: 478, completionTokens: 160 },
    requestId: 'req-1',
    quota: 6390,
  }
  saveMessages([...messages, answer])

  expect(loadMessages()?.at(-1)).toMatchObject({
    usage: { model: 'gpt-5-mini', promptTokens: 478, completionTokens: 160 },
    requestId: 'req-1',
    quota: 6390,
  })
})
