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
import { CancelledError, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import {
  AxiosError,
  AxiosHeaders,
  CanceledError,
  type AxiosAdapter,
  type InternalAxiosRequestConfig,
} from 'axios'
import i18next from 'i18next'
import { createElement, type ReactNode } from 'react'
import { toast } from 'sonner'
import { afterEach, expect, it, vi } from 'vitest'

import { logout, register } from '@/features/auth/api'
import { saveModelPricing } from '@/features/model-pricing/api'
import { useUpdateOption } from '@/features/system-settings/hooks/use-update-option'
import { api, applyAuthBundle, getFreshAuthHeaders } from '@/lib/api'
import { handleServerError } from '@/lib/handle-server-error'
import { createAppQueryClient } from '@/lib/query-client'
import { AuthOperationError } from '@/lib/secure-verification'
import {
  createServerError,
  getServerErrorMessage,
} from '@/lib/server-error-message'
import { useAuthStore, type AuthBundle } from '@/stores/auth-store'

const originalAdapter = api.defaults.adapter

afterEach(() => {
  api.defaults.adapter = originalAdapter
  vi.restoreAllMocks()
  useAuthStore.getState().auth.reset()
  window.history.replaceState({}, '', '/')
})

it('reports the pricing rejection once when the request error reaches multiple handlers', async () => {
  const message = 'model_pricing: unknown name fixed (1:16)'
  const notify = vi.spyOn(toast, 'error').mockReturnValue('pricing-error')
  const adapter: AxiosAdapter = async (config) => {
    throw new AxiosError(
      'Request failed with status code 400',
      'ERR_BAD_REQUEST',
      config,
      undefined,
      {
        data: { success: false, message },
        status: 400,
        statusText: 'Bad Request',
        headers: {},
        config,
      }
    )
  }
  api.defaults.adapter = adapter
  await saveModelPricing([
    { model_name: 'example', expected_version: 'v1', pricing: {}, reset: true },
  ]).catch((error) => {
    handleServerError(error)
    handleServerError(error)
  })
  expect(notify.mock.calls.map(([message]) => message)).toEqual([message])
})

it('uses an ordinary Error message and reports identical independent failures separately', () => {
  const notify = vi.spyOn(toast, 'error').mockReturnValue('error')
  handleServerError(new Error('The expression is invalid'))
  handleServerError(new Error('The expression is invalid'))
  expect(notify.mock.calls.map(([message]) => message)).toEqual([
    'The expression is invalid',
    'The expression is invalid',
  ])
})

it('keeps unsuccessful business responses resolved and silent until a caller handles them', async () => {
  const notify = vi.spyOn(toast, 'error').mockReturnValue('error')
  const payload = { success: false, message: 'Invalid expression' }
  api.defaults.adapter = async (config) => ({
    data: payload,
    status: 200,
    statusText: 'OK',
    headers: {},
    config,
  })
  const response = await api.patch('/api/option/model_pricing', {})
  expect(response.data).toEqual(payload)
  expect(notify).not.toHaveBeenCalled()
  handleServerError(response.data)
  handleServerError(createServerError(response.data))
  expect(notify.mock.calls.map(([message]) => message)).toEqual([
    'Invalid expression',
  ])
})

it('uses production mutation callbacks to report nested pricing failures only once per operation', async () => {
  const client = createAppQueryClient()
  const notify = vi.spyOn(toast, 'error').mockReturnValue('error')
  api.defaults.adapter = async (config) => ({
    data: { success: false, message: 'Invalid expression' },
    status: 200,
    statusText: 'OK',
    headers: {},
    config,
  })
  for (const name of ['first attempt', 'second attempt']) {
    const inner = client
      .getMutationCache()
      .build(client, { mutationFn: saveModelPricing })
    const outer = client.getMutationCache().build(client, {
      mutationFn: () =>
        inner.execute([
          {
            model_name: name,
            expected_version: 'v1',
            pricing: {},
            reset: true,
          },
        ]),
      onError: (error) => handleServerError(error),
    })
    await outer.execute(undefined).catch((error) => handleServerError(error))
  }
  expect(notify.mock.calls.map(([message]) => message)).toEqual([
    'Invalid expression',
    'Invalid expression',
  ])
  client.clear()
})

it('only reports a query failure after retries are exhausted and stays silent when a retry succeeds', async () => {
  const client = createAppQueryClient()
  const notify = vi.spyOn(toast, 'error').mockReturnValue('error')
  let attempts = 0
  api.defaults.adapter = async (config) => {
    attempts++
    if (attempts <= 2) throw new AxiosError('Offline', 'ERR_NETWORK', config)
    return {
      data: { success: true },
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    }
  }
  await client.fetchQuery({
    queryKey: ['retry success'],
    queryFn: () => api.get('/retry-success'),
    retry: 2,
    retryDelay: 0,
  })
  expect(attempts).toBe(3)
  expect(notify).not.toHaveBeenCalled()
  api.defaults.adapter = async (config) => {
    throw new AxiosError('Offline', 'ERR_NETWORK', config)
  }
  await client
    .fetchQuery({
      queryKey: ['retry failure'],
      queryFn: () => api.get('/retry-failure'),
      retry: 2,
      retryDelay: 0,
    })
    .catch(handleServerError)
  expect(notify.mock.calls.map(([message]) => message)).toEqual([
    'Cannot reach the server. Check your connection and try again.',
  ])
  client.clear()
})

it('lets a local handler own notifications when automatic error toasts are disabled', async () => {
  const redirect = vi.fn()
  const client = createAppQueryClient(redirect)
  const notify = vi.spyOn(toast, 'error').mockReturnValue('error')
  const failure = new Error('Inline error')
  const mutation = client.getMutationCache().build(client, {
    mutationFn: async () => {
      throw failure
    },
    meta: { errorToast: false },
  })
  await expect(mutation.execute(undefined)).rejects.toBe(failure)
  expect(notify).not.toHaveBeenCalled()
  handleServerError(failure)
  expect(notify.mock.calls.map(([message]) => message)).toEqual([
    'Inline error',
  ])
  const queryError = { response: { status: 500 } }
  await expect(
    client.fetchQuery({
      queryKey: ['silent'],
      queryFn: async () => {
        throw queryError
      },
      retry: false,
      meta: { errorToast: false },
    })
  ).rejects.toBe(queryError)
  expect(notify).toHaveBeenCalledTimes(1)
  expect(redirect).toHaveBeenCalledOnce()
  client.clear()
})

it('keeps cancellations silent even after wrapping them in another error', () => {
  const notify = vi.spyOn(toast, 'error').mockReturnValue('error')
  for (const error of [
    new CanceledError(),
    new DOMException('Aborted', 'AbortError'),
    new CancelledError(),
  ]) {
    handleServerError(new Error('Request failed', { cause: error }))
  }
  expect(notify).not.toHaveBeenCalled()
})

it.each([
  [
    { response: { data: { message: 'Backend detail' } }, message: 'HTTP 400' },
    'Backend detail',
  ],
  [
    { response: { data: { error: { message: 'Nested detail' } } } },
    'Nested detail',
  ],
  [{ error: 'String error' }, 'String error'],
  [{ title: 'Response title' }, 'Response title'],
  [{ response: { status: 304, data: {} } }, 'Content not modified!'],
  [{ message: ' ' }, 'Operation failed'],
  [null, 'Operation failed'],
  [{ response: { data: '<html>proxy error</html>' } }, 'Operation failed'],
])('extracts a useful message or fallback from %j', (error, expected) => {
  expect(getServerErrorMessage(error, 'Operation failed')).toBe(expected)
})

it.each([
  [{ 'retry-after': '30' }, 'Too many requests. Try again in 30 s.'],
  [{}, 'Too many requests. Please try again later.'],
] as const)(
  'shows retry guidance for a registration 429 with headers %j',
  async (headers, message) => {
    api.defaults.adapter = async (config) => {
      throw new AxiosError(
        'Request failed with status code 429',
        'ERR_BAD_REQUEST',
        config,
        undefined,
        {
          data: '',
          status: 429,
          statusText: 'Too Many Requests',
          headers,
          config,
        }
      )
    }
    const notify = vi.spyOn(toast, 'error').mockReturnValue('error')
    await register({ username: 'sample', password: 'test-password' }).catch(
      (error) => {
        handleServerError(
          AuthOperationError.from(error, 'Failed to create account')
        )
      }
    )
    expect(notify).toHaveBeenCalledExactlyOnceWith(message, expect.anything())
  }
)

it('preserves safe authentication messages and recognizes their original failure without exposing its payload', () => {
  const notify = vi.spyOn(toast, 'error').mockReturnValue('error')
  const original = new AxiosError(
    'HTTP 500',
    'ERR_BAD_RESPONSE',
    undefined,
    undefined,
    {
      data: { message: 'private server detail' },
      status: 500,
      statusText: 'Error',
      headers: {},
      config: { headers: new AxiosHeaders() },
    }
  )
  const safe = AuthOperationError.from(original)
  const wrapper = new Error('Operation failed', { cause: safe })
  expect(getServerErrorMessage(wrapper)).toBe('Please try again later.')
  handleServerError(wrapper)
  handleServerError(original)
  expect(notify.mock.calls.map(([message]) => message)).toEqual([
    'Please try again later.',
  ])
})

it('handles circular error causes and prioritizes translated stable error codes', () => {
  const error = new Error('Raw error')
  error.cause = { code: 'AUTH_INTERNAL_ERROR', cause: error }
  expect(getServerErrorMessage(error)).toBe('Please try again later.')
  const notify = vi.spyOn(toast, 'error').mockReturnValue('error')
  handleServerError(error)
  handleServerError(error.cause)
  expect(notify).toHaveBeenCalledTimes(1)
})

function sessionBundle(
  id: number,
  sid: string,
  access = 'test-access'
): AuthBundle {
  return {
    access_token: access,
    token_type: 'Bearer',
    access_expires_at: 2_000_000_000,
    user: { id, username: `test-user-${id}`, role: 1 },
    session: {
      sid,
      current: true,
      login_method: 'password',
      ip: '',
      user_agent: '',
      created_at: 1,
      last_active_at: 1,
      expires_at: 2_000_000_000,
    },
  }
}

function refreshResponses(
  ...responses: Array<{
    status: number
    data?: AuthBundle
    code?: string
    onSend?: () => void
  }>
) {
  const open = vi.spyOn(XMLHttpRequest.prototype, 'open')
  vi.spyOn(XMLHttpRequest.prototype, 'send').mockImplementation(function (
    this: XMLHttpRequest
  ) {
    const { status, data, code, onSend } = responses.shift() ?? { status: 500 }
    onSend?.()
    Object.defineProperties(this, {
      status: { value: status, configurable: true },
      statusText: { value: 'Refresh response', configurable: true },
      responseText: {
        value: JSON.stringify({ success: status === 200, data, code }),
        configurable: true,
      },
      readyState: { value: 4, configurable: true },
    })
    this.onloadend?.(new ProgressEvent('loadend'))
  })
  return open
}

function unauthorized(config: InternalAxiosRequestConfig) {
  return new AxiosError('HTTP 401', 'ERR_BAD_REQUEST', config, undefined, {
    data: { message: 'Access token expired' },
    status: 401,
    statusText: 'Unauthorized',
    headers: {},
    config,
  })
}

it.each(['account', 'same user', 'signed out', 'anonymous', 'restored'])(
  'discards a late 401 after the originating session changed (%s)',
  async (change) => {
    window.history.replaceState({}, '', '/sign-in')
    const original = sessionBundle(1, 'first')
    const next =
      change === 'restored'
        ? original
        : sessionBundle(change === 'same user' ? 1 : 2, 'next')
    const auth = useAuthStore.getState().auth
    if (change !== 'anonymous') auth.setBundle(original)
    const open = refreshResponses({ status: 200, data: next })
    const notify = vi.spyOn(toast, 'error').mockReturnValue('error')
    const request = vi.fn<AxiosAdapter>(async (config) => {
      auth.reset()
      if (change !== 'signed out') auth.setBundle(next)
      throw unauthorized(config)
    })
    api.defaults.adapter = request
    const response =
      change === 'anonymous'
        ? api.get('/announcements')
        : api.put('/preferences', { enabled: true })
    await expect(response).rejects.toBeInstanceOf(CanceledError)
    expect(request).toHaveBeenCalledOnce()
    expect(open).not.toHaveBeenCalled()
    expect(notify).not.toHaveBeenCalled()
    expect(useAuthStore.getState().auth.session).toEqual(
      change === 'signed out' ? null : next.session
    )
  }
)

it('cancels a write queued before a session switch, before dispatch', async () => {
  const auth = useAuthStore.getState().auth
  auth.setBundle(sessionBundle(1, 'first'))
  const send = vi.fn<AxiosAdapter>(async (config) => ({
    config,
    data: { success: true },
    status: 200,
    statusText: 'OK',
    headers: {},
  }))
  api.defaults.adapter = send
  const pending = api.post('/preferences', { enabled: true })
  auth.setBundle(sessionBundle(2, 'next'))
  await expect(pending).rejects.toBeInstanceOf(CanceledError)
  expect(send).not.toHaveBeenCalled()
})

it('keeps the active session when a retried request fails after sign-in', async () => {
  window.history.replaceState({}, '', '/sign-in')
  const auth = useAuthStore.getState().auth
  auth.setBundle(sessionBundle(1, 'first'))
  const next = sessionBundle(2, 'next')
  const open = refreshResponses({
    status: 200,
    data: sessionBundle(1, 'first', 'fresh'),
  })
  const notify = vi.spyOn(toast, 'error').mockReturnValue('error')
  const send = vi.fn<AxiosAdapter>(async (config) => {
    if (config.authRetry) auth.setBundle(next)
    throw unauthorized(config)
  })
  api.defaults.adapter = send
  await expect(
    api.put('/preferences', { enabled: true })
  ).rejects.toBeInstanceOf(CanceledError)
  expect(open).toHaveBeenCalledOnce()
  expect(send).toHaveBeenCalledTimes(2)
  expect(useAuthStore.getState().auth.session).toEqual(next.session)
  expect(notify).not.toHaveBeenCalled()
})

it.each([false, true])(
  'does not dispatch under a different session recovered by refresh (single use: %s)',
  async (singleUseAuthorization) => {
    const auth = useAuthStore.getState().auth
    auth.setBundle({ ...sessionBundle(1, 'first'), access_expires_at: 1 })
    const next = sessionBundle(2, 'next')
    const open = refreshResponses(
      { status: 409, code: 'AUTH_SESSION_MISMATCH' },
      { status: 200, data: next }
    )
    const send = vi.fn<AxiosAdapter>(async (config) => {
      if (!config.authRetry && !singleUseAuthorization) {
        throw unauthorized(config)
      }
      return {
        config,
        data: { success: true },
        status: 200,
        statusText: 'OK',
        headers: {},
      }
    })
    api.defaults.adapter = send
    await expect(
      api.post('/preferences', { enabled: true }, { singleUseAuthorization })
    ).rejects.toBeInstanceOf(CanceledError)
    expect(open).toHaveBeenCalledTimes(2)
    expect(send).toHaveBeenCalledTimes(singleUseAuthorization ? 0 : 1)
    expect(useAuthStore.getState().auth.session).toEqual(next.session)
  }
)

it('keeps concurrent GETs separate across sign-out and re-entry to an anonymous view', async () => {
  const auth = useAuthStore.getState().auth
  const send = vi.fn<AxiosAdapter>(async (config) => ({
    config,
    data: { success: true },
    status: 200,
    statusText: 'OK',
    headers: {},
  }))
  api.defaults.adapter = send
  const first = api.get('/public-notice')
  auth.setBundle(sessionBundle(1, 'first'))
  auth.reset()
  const second = api.get('/public-notice')
  const result = await Promise.allSettled([
    first,
    second,
    api.get('/public-notice'),
  ])
  expect(result[0]).toMatchObject({
    status: 'rejected',
    reason: expect.any(CanceledError),
  })
  expect(result.slice(1).map((r) => r.status)).toEqual([
    'fulfilled',
    'fulfilled',
  ])
  expect(send).toHaveBeenCalledOnce()
})

it('does not retry a cancelled query in production or show a failure notification', async () => {
  vi.stubEnv('DEV', false)
  const notify = vi.spyOn(toast, 'error').mockReturnValue('error')
  const queryFn = vi.fn().mockRejectedValue(new CanceledError())
  const client = createAppQueryClient()
  try {
    await expect(
      client.fetchQuery({ queryKey: ['cancelled'], queryFn, retryDelay: 0 })
    ).rejects.toBeInstanceOf(CanceledError)
    expect(queryFn).toHaveBeenCalledOnce()
    expect(notify).not.toHaveBeenCalled()
  } finally {
    client.clear()
    vi.unstubAllEnvs()
  }
})

it.each([200, 401, 503])(
  'a request cancelled during refresh has no retry or error toast (refresh HTTP %i)',
  async (status) => {
    window.history.replaceState({}, '', '/sign-in')
    const auth = useAuthStore.getState().auth
    auth.setBundle(sessionBundle(1, 'first'))
    const controller = new AbortController()
    const open = refreshResponses({
      status,
      data: sessionBundle(1, 'first', 'fresh'),
      onSend: () => controller.abort(),
    })
    const notify = vi.spyOn(toast, 'error').mockReturnValue('error')
    const send = vi.fn<AxiosAdapter>(async (config) => {
      throw unauthorized(config)
    })
    api.defaults.adapter = send
    await expect(
      api.get('/cancelled', { signal: controller.signal })
    ).rejects.toBeInstanceOf(CanceledError)
    expect(open).toHaveBeenCalledOnce()
    expect(send).toHaveBeenCalledOnce()
    expect(notify).not.toHaveBeenCalled()
    const current = useAuthStore.getState().auth
    if (status === 401) expect(current.session).toBeNull()
    if (status === 200) expect(current.accessToken).toBe('fresh')
  }
)

it.each(['mismatch', 'changed', 'restored'])(
  'never gives a direct fetch credentials from a superseding session (%s)',
  async (change) => {
    const auth = useAuthStore.getState().auth
    const original = sessionBundle(1, 'first')
    const next = change === 'restored' ? original : sessionBundle(2, 'next')
    auth.setBundle({ ...original, access_expires_at: 1 })
    if (change === 'mismatch') {
      refreshResponses(
        { status: 409, code: 'AUTH_SESSION_MISMATCH' },
        { status: 200, data: next }
      )
    } else {
      refreshResponses({
        status: 503,
        onSend: () => {
          auth.reset()
          auth.setBundle(next)
        },
      })
    }

    await expect(getFreshAuthHeaders()).rejects.toBeInstanceOf(CanceledError)
    expect(useAuthStore.getState().auth.session).toEqual(next.session)
  }
)

it.each([
  { status: 401, active: true, redirect: true },
  { status: 401, active: false, redirect: false },
  { status: 503, active: true, redirect: false },
])(
  'returns to sign-in only on confirmed expiry (HTTP $status, signed in $active)',
  async ({ status, active, redirect }) => {
    if (active) {
      useAuthStore
        .getState()
        .auth.setBundle({ ...sessionBundle(1, 'first'), access_expires_at: 1 })
    }
    const replace = vi.fn()
    vi.stubGlobal('window', {
      location: { pathname: '/usage-logs/common', replace },
    })
    try {
      refreshResponses({ status })
      await expect(getFreshAuthHeaders()).rejects.toThrow(
        status === 401 ? 'Session expired!' : 'Request failed'
      )
      if (redirect) {
        expect(replace).toHaveBeenCalledExactlyOnceWith('/sign-in')
      } else {
        expect(replace).not.toHaveBeenCalled()
      }
      expect(useAuthStore.getState().auth.session?.sid).toBe(
        status === 503 ? 'first' : undefined
      )
    } finally {
      vi.unstubAllGlobals()
    }
  }
)

it('keeps usable headers for a temporary refresh failure in the same session', async () => {
  useAuthStore.getState().auth.setBundle({
    ...sessionBundle(1, 'first'),
    access_expires_at: Math.floor(Date.now() / 1000) + 45,
  })
  const open = refreshResponses({ status: 503 })
  await expect(getFreshAuthHeaders()).resolves.toMatchObject({
    Authorization: 'Bearer test-access',
  })
  expect(open).toHaveBeenCalledOnce()
})

it.each(['same owner', 'other owner', 'changed before recovery', 'expired'])(
  'only continues a logout after a matching session recovery (%s)',
  async (mode) => {
    const auth = useAuthStore.getState().auth
    auth.setBundle(sessionBundle(1, 'first'))
    const next = sessionBundle(mode === 'same owner' ? 1 : 2, 'next')
    const open = refreshResponses(
      { status: 409, code: 'AUTH_SESSION_MISMATCH' },
      { status: mode === 'expired' ? 401 : 200, data: next }
    )
    const request = vi
      .spyOn(api, 'post')
      .mockImplementationOnce(async () => {
        if (mode === 'changed before recovery') auth.setBundle(next)
        throw Object.assign(new Error('Session mismatch'), {
          isAxiosError: true,
          response: { status: 409, data: { code: 'AUTH_SESSION_MISMATCH' } },
        })
      })
      .mockResolvedValue({ data: { success: true } })

    if (mode === 'expired' || mode === 'same owner') {
      expect((await logout()).success).toBe(true)
    } else {
      await expect(logout()).rejects.toBeInstanceOf(CanceledError)
    }
    expect(open).toHaveBeenCalledTimes(
      mode === 'changed before recovery' ? 0 : 2
    )
    expect(request).toHaveBeenCalledTimes(mode === 'same owner' ? 2 : 1)
    if (mode === 'same owner') {
      expect(request.mock.calls[1][2]?.headers).toMatchObject({
        'X-Auth-Session': 'next',
      })
    }
    expect(useAuthStore.getState().auth.session).toEqual(
      mode === 'expired' ? null : next.session
    )
  }
)

it.each(['superseded', 'terminal', 'temporary', 'temporary after mismatch'])(
  'keeps logout recovery bound to its session (%s)',
  async (mode) => {
    const auth = useAuthStore.getState().auth
    const original = sessionBundle(1, 'first')
    const next = sessionBundle(2, 'next')
    auth.setBundle(original)
    const mismatch = Object.assign(new Error('Session mismatch'), {
      isAxiosError: true,
      response: { status: 409, data: { code: 'AUTH_SESSION_MISMATCH' } },
    })
    const post = vi.spyOn(api, 'post').mockRejectedValue(mismatch)
    const replace = vi.fn()
    vi.stubGlobal('window', {
      location: { pathname: '/profile', replace },
    })
    try {
      if (mode === 'temporary after mismatch') {
        refreshResponses(
          { status: 409, code: 'AUTH_SESSION_MISMATCH' },
          { status: 503 }
        )
      } else {
        refreshResponses({
          status: mode === 'terminal' ? 400 : 503,
          onSend: () => {
            if (mode === 'superseded') applyAuthBundle(next, false)
          },
        })
      }
      if (mode === 'temporary') {
        await expect(logout()).rejects.toBe(mismatch)
        expect(useAuthStore.getState().auth.session).toEqual(original.session)
        expect(replace).not.toHaveBeenCalled()
      } else {
        await expect(logout()).rejects.toBeInstanceOf(CanceledError)
        if (mode === 'superseded') {
          expect(useAuthStore.getState().auth.session).toEqual(next.session)
          expect(replace).not.toHaveBeenCalled()
        } else {
          expect(useAuthStore.getState().auth.session).toBeNull()
          expect(replace).toHaveBeenCalledExactlyOnceWith('/sign-in')
        }
      }
      expect(post).toHaveBeenCalledOnce()
    } finally {
      vi.unstubAllGlobals()
    }
  }
)

it('reports expiry before a one-time action without spending its authorization', async () => {
  window.history.replaceState({}, '', '/sign-in')
  useAuthStore
    .getState()
    .auth.setBundle({ ...sessionBundle(1, 'first'), access_expires_at: 1 })
  const open = refreshResponses({ status: 401 })
  const send = vi.fn<AxiosAdapter>()
  api.defaults.adapter = send
  const notify = vi.spyOn(toast, 'error').mockReturnValue('error')
  await api
    .post('/operation', {}, { singleUseAuthorization: true })
    .catch(handleServerError)
  expect(open).toHaveBeenCalledOnce()
  expect(send).not.toHaveBeenCalled()
  expect(useAuthStore.getState().auth.session).toBeNull()
  expect(notify.mock.calls.map(([message]) => message)).toEqual([
    'Session expired!',
  ])
})

it('shares a successful refresh across concurrent requests in the same session', async () => {
  const auth = useAuthStore.getState().auth
  auth.setBundle(sessionBundle(1, 'first'))
  const open = refreshResponses({
    status: 200,
    data: sessionBundle(1, 'first', 'fresh'),
  })
  const sent: string[] = []
  api.defaults.adapter = async (config) => {
    if (!config.authRetry) throw unauthorized(config)
    expect(config.headers.get('Authorization')).toBe('Bearer fresh')
    sent.push(config.url ?? '')
    return {
      config,
      data: { success: true },
      status: 200,
      statusText: 'OK',
      headers: {},
    }
  }
  await Promise.all([api.get('/first'), api.put('/second', { enabled: true })])
  expect(open).toHaveBeenCalledOnce()
  expect(sent.sort()).toEqual(['/first', '/second'])
})

it.each([false, true])(
  'ends the original session after a second 401 (request aborted on sign-out: %s)',
  async (abortOnSignOut) => {
    window.history.replaceState({}, '', '/sign-in')
    const auth = useAuthStore.getState().auth
    auth.setBundle(sessionBundle(1, 'first'))
    const open = refreshResponses({
      status: 200,
      data: sessionBundle(1, 'first', 'fresh'),
    })
    const notify = vi.spyOn(toast, 'error').mockReturnValue('error')
    const send = vi.fn<AxiosAdapter>(async (config) => {
      throw unauthorized(config)
    })
    api.defaults.adapter = send
    const controller = new AbortController()
    const unsubscribe = useAuthStore.subscribe(({ auth }) => {
      if (abortOnSignOut && !auth.session) controller.abort()
    })
    try {
      const request = api.get('/protected', { signal: controller.signal })
      await expect(request).rejects.toBeInstanceOf(
        abortOnSignOut ? CanceledError : AxiosError
      )
      await request.catch(handleServerError)
    } finally {
      unsubscribe()
    }
    expect(send).toHaveBeenCalledTimes(2)
    expect(open).toHaveBeenCalledOnce()
    expect(useAuthStore.getState().auth.session).toBeNull()
    expect(notify.mock.calls.map(([message]) => message)).toEqual(
      abortOnSignOut ? [] : ['Session expired!']
    )
  }
)

it.each([200, 401])(
  'refreshes a 401 through the real auth client and only reports a terminal failure (refresh HTTP %i)',
  async (refreshStatus) => {
    window.history.replaceState({}, '', '/sign-in')
    const original = {
      ...sessionBundle(1, 'test-session', 'expired-access'),
      access_expires_at: 1,
    }
    useAuthStore.getState().auth.setBundle(original)
    const fresh = sessionBundle(1, 'test-session', 'fresh-access')
    const open = refreshResponses({ status: refreshStatus, data: fresh })
    let requests = 0
    api.defaults.adapter = async (config) => {
      requests++
      if (!config.authRetry) {
        throw unauthorized(config)
      }
      expect(config.headers.get('Authorization')).toBe('Bearer fresh-access')
      return {
        data: { success: true },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      }
    }
    const notify = vi.spyOn(toast, 'error').mockReturnValue('error')
    const client = createAppQueryClient()
    await client
      .fetchQuery({
        queryKey: ['refresh', refreshStatus],
        queryFn: () => api.get('/protected'),
        retry: false,
      })
      .catch(handleServerError)
    expect(open).toHaveBeenCalledTimes(1)
    expect(open.mock.calls[0][1]).toBe('/api/user/auth/refresh')
    if (refreshStatus === 200) {
      expect(requests).toBe(2)
      expect(notify).not.toHaveBeenCalled()
      expect(useAuthStore.getState().auth.accessToken).toBe('fresh-access')
    } else {
      expect(requests).toBe(1)
      expect(notify.mock.calls.map(([message]) => message)).toEqual([
        'Session expired!',
      ])
      expect(useAuthStore.getState().auth.accessToken).toBeNull()
    }
    client.clear()
  }
)

it('never refreshes or replays a failed single-use authorization request', async () => {
  useAuthStore.getState().auth.setBundle({
    access_token: 'access',
    token_type: 'Bearer',
    access_expires_at: 2_000_000_000,
    user: { id: 1, username: 'test-user', role: 1 },
    session: {
      sid: 'proof-session',
      current: true,
      login_method: 'password',
      ip: '',
      user_agent: '',
      created_at: 1,
      last_active_at: 1,
      expires_at: 2_000_000_000,
    },
  })
  const send = vi.spyOn(XMLHttpRequest.prototype, 'send')
  const adapter = vi.fn<AxiosAdapter>(async (config) => {
    throw new AxiosError('Unauthorized', 'ERR_BAD_REQUEST', config, undefined, {
      data: { message: 'Proof rejected' },
      status: 401,
      statusText: 'Unauthorized',
      headers: {},
      config,
    })
  })
  api.defaults.adapter = adapter
  const notify = vi.spyOn(toast, 'error').mockReturnValue('error')
  await api
    .post(
      '/sensitive',
      {},
      {
        singleUseAuthorization: true,
        skipErrorHandler: true,
        headers: { 'X-Security-Proof': 'test-proof' },
      }
    )
    .catch(handleServerError)
  expect(adapter).toHaveBeenCalledTimes(1)
  expect(send).not.toHaveBeenCalled()
  expect(notify.mock.calls.map(([message]) => message)).toEqual([
    'Proof rejected',
  ])
})

it('rejects an unsuccessful setting update so callers cannot proceed as if it saved, with one useful notification', async () => {
  const client = createAppQueryClient()
  const notify = vi.spyOn(toast, 'error').mockReturnValue('setting-error')
  const success = vi.spyOn(toast, 'success').mockReturnValue('saved')
  api.defaults.adapter = async (config) => ({
    data: { success: false, message: 'Setting value is invalid' },
    status: 200,
    statusText: 'OK',
    headers: {},
    config,
  })
  const { result, unmount } = renderHook(() => useUpdateOption(), {
    wrapper: (props: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client }, props.children),
  })
  await act(async () => {
    await expect(
      result.current.mutateAsync({ key: 'QuotaPerUnit', value: 'invalid' })
    ).rejects.toThrow('Setting value is invalid')
  })
  expect(notify.mock.calls.map(([message]) => message)).toEqual([
    'Setting value is invalid',
  ])
  expect(success).not.toHaveBeenCalled()
  unmount()
  client.clear()
})

it('shows one toast, in the interface language, when the server cannot be reached', async () => {
  const client = createAppQueryClient()
  const notify = vi.spyOn(toast, 'error').mockReturnValue('error')
  i18next.addResourceBundle('ru', 'translation', {
    'Cannot reach the server. Check your connection and try again.':
      'Нет связи с сервером. Проверьте подключение и повторите попытку.',
  })
  await i18next.changeLanguage('ru')
  try {
    // The browser answers a dead server with "Network Error" or, for a
    // dropped connection, "Request aborted"; every open query fails at once.
    let call = 0
    api.defaults.adapter = async (config) => {
      call++
      throw call % 2
        ? new AxiosError('Network Error', 'ERR_NETWORK', config)
        : new AxiosError('Request aborted', 'ECONNABORTED', config)
    }
    await Promise.allSettled(
      ['a', 'b', 'c', 'd'].map((name) =>
        client.fetchQuery({
          queryKey: ['offline', name],
          queryFn: () => api.get(`/offline-${name}`),
          retry: false,
        })
      )
    )
    const message =
      'Нет связи с сервером. Проверьте подключение и повторите попытку.'
    expect(notify.mock.calls.map(([text]) => text)).toEqual(
      Array(4).fill(message)
    )
    // One toast id: sonner replaces the toast instead of stacking four.
    const ids = new Set(notify.mock.calls.map(([, options]) => options?.id))
    expect(ids.size).toBe(1)
  } finally {
    await i18next.changeLanguage('en')
    client.clear()
  }
})

it('gives different failures their own toasts', () => {
  const notify = vi.spyOn(toast, 'error').mockReturnValue('error')
  handleServerError(new Error('First failure'))
  handleServerError(new Error('Second failure'))
  const ids = notify.mock.calls.map(([, options]) => options?.id)
  expect(new Set(ids).size).toBe(2)
})
