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
import { act, renderHook, waitFor } from '@testing-library/react'
import { AxiosError } from 'axios'
import { toast } from 'sonner'
import { afterEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import {
  DEFAULT_CONFIG,
  DEFAULT_PARAMETER_ENABLED,
  MESSAGE_STATUS,
} from '../../constants'
import { appendUserMessagePair } from '../../lib'
import type { Message } from '../../types'
import { useChatHandler } from '../use-chat-handler'

const relayMessage =
  'Insufficient user quota, remaining quota: ＄0.000000 (request id: 20261209170846806461900a7048955utinMGnE)'

const HTTP_FORBIDDEN = 403

// What axios rejects with when the relay answers 403 in the OpenAI shape.
const relayRejection = Object.assign(
  new Error(`Request failed with status code ${HTTP_FORBIDDEN}`),
  {
    response: {
      status: HTTP_FORBIDDEN,
      data: {
        error: {
          message: relayMessage,
          type: 'supermind_error',
          code: 'insufficient_user_quota',
        },
      },
    },
  }
)

afterEach(() => {
  vi.restoreAllMocks()
})

async function sendRejected(
  error: unknown = relayRejection
): Promise<Message | undefined> {
  vi.spyOn(api, 'post').mockRejectedValue(error)
  let messages: Message[] = appendUserMessagePair([], 'Hello')
  const { result } = renderHook(() =>
    useChatHandler({
      config: { ...DEFAULT_CONFIG, model: 'gpt-4o-mini', stream: false },
      parameterEnabled: DEFAULT_PARAMETER_ENABLED,
      onMessageUpdate: (update) => {
        messages = update(messages)
      },
    })
  )

  act(() => result.current.sendChat(messages))

  await waitFor(() => {
    expect(messages.at(-1)?.status).toBe(MESSAGE_STATUS.ERROR)
  })
  return messages.at(-1)
}

test('a failed request is shown in the answer, not repeated in a toast', async () => {
  const toastError = vi.spyOn(toast, 'error')

  const answer = await sendRejected()

  expect(answer?.errorCode).toBe('insufficient_user_quota')
  expect(toastError).not.toHaveBeenCalled()
})

test("the answer carries the relay's message, not the HTTP status", async () => {
  const answer = await sendRejected()

  expect(answer?.versions.at(-1)?.content).toContain(relayMessage)
})

test('a non-streaming network failure gets the same recovery advice as a stream', async () => {
  const message = await sendRejected(
    new AxiosError('Network Error', 'ERR_NETWORK')
  )
  expect(message?.errorCode).toBe('network_error')
})

test('a proxy timeout keeps its HTML out of the saved answer', async () => {
  const message = await sendRejected({
    response: { status: 504, data: '<html>gateway timeout</html>' },
  })
  expect(message?.errorCode).toBe('request_timeout')
  expect(message?.versions.at(-1)?.content).not.toContain('<html>')
})

test.each([
  '',
  { error: { code: 'too_many_requests', message: 'Please retry later.' } },
])(
  'HTTP 429 keeps the server retry time with the answer for %j',
  async (data) => {
    const retryDate = 'Wed, 21 Oct 2037 07:28:00 GMT'
    const message = await sendRejected({
      response: { status: 429, headers: { 'retry-after': retryDate }, data },
    })
    expect(message).toMatchObject({
      errorCode: 'rate_limit_exceeded',
      retryAt: Date.parse(retryDate),
    })
  }
)

test('a provider quota error keeps its specific code even with status 429', async () => {
  const message = await sendRejected({
    response: {
      status: 429,
      data: { error: { code: 'insufficient_quota', message: 'No balance' } },
    },
  })
  expect(message?.errorCode).toBe('insufficient_quota')
})
