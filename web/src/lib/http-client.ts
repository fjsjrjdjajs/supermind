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
import axios, { CanceledError, type AxiosRequestConfig } from 'axios'
import { t } from 'i18next'

import {
  applyAuthRotation,
  clearAuthentication,
  getCommonHeaders,
  refreshAuthentication,
} from '@/lib/auth-session'
import { handleServerError } from '@/lib/handle-server-error'
import {
  getServerErrorMessage,
  safeServerErrorMessage,
} from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

declare module 'axios' {
  export interface AxiosRequestConfig {
    skipBusinessError?: boolean
    skipErrorHandler?: boolean
    disableDuplicate?: boolean
    skipAuthRefresh?: boolean
    authRetry?: boolean
    sessionGeneration?: number
    acceptAuthRotation?: boolean
    singleUseAuthorization?: boolean
  }
}

export type ApiRequestConfig = AxiosRequestConfig

export const api = axios.create({
  baseURL: '',
  sessionGeneration: 0,
  withCredentials: true,
  headers: {
    // no-store forbids storage; no-cache also revalidates any older cached response.
    'Cache-Control': 'no-cache, no-store',
  },
})

let sessionController = new AbortController()

useAuthStore.subscribe(({ auth }, previous) => {
  if (
    auth.session?.sid !== previous.auth.session?.sid ||
    auth.user?.id !== previous.auth.user?.id
  ) {
    api.defaults.sessionGeneration = (api.defaults.sessionGeneration ?? 0) + 1
    const previousController = sessionController
    sessionController = new AbortController()
    previousController.abort()
  }
})

class AuthSessionExpiredError extends Error {}

function checkRequestSession(generation: number | undefined, expired = false) {
  const current = api.defaults.sessionGeneration
  if (generation === current) return

  const { user, session } = useAuthStore.getState().auth
  if (
    expired &&
    !user &&
    !session &&
    generation !== undefined &&
    generation + 1 === current
  ) {
    return
  }
  throw new CanceledError()
}

export function captureRequestSession() {
  const generation = api.defaults.sessionGeneration
  return {
    userId: useAuthStore.getState().auth.user?.id,
    signal: sessionController.signal,
    checkSession: (expired = false) => checkRequestSession(generation, expired),
  }
}

const inFlightGet = new Map<string, Promise<unknown>>()
const originalGet = api.get.bind(api)

api.get = ((url: string, config: ApiRequestConfig = {}) => {
  if (config.disableDuplicate) return originalGet(url, config)

  const params = config.params ? JSON.stringify(config.params) : '{}'
  const key = `${api.defaults.sessionGeneration}:${url}?${params}`
  const existingRequest = inFlightGet.get(key)
  if (existingRequest) return existingRequest

  const request = originalGet(url, config).finally(() => {
    inFlightGet.delete(key)
  })
  inFlightGet.set(key, request)
  return request
}) as typeof api.get

export function redirectToSignIn(): void {
  if (
    typeof window !== 'undefined' &&
    window.location.pathname !== '/sign-in'
  ) {
    window.location.replace('/sign-in')
  }
}

export async function getFreshAuthHeaders(): Promise<Record<string, string>> {
  const auth = useAuthStore.getState().auth
  const refreshBefore = Math.floor(Date.now() / 1000) + 60
  if (
    auth.accessToken &&
    auth.accessExpiresAt &&
    auth.accessExpiresAt > refreshBefore
  ) {
    return getCommonHeaders()
  }

  const generation = api.defaults.sessionGeneration
  const outcome = await refreshAuthentication()
  const expired = outcome.kind === 'anonymous' || outcome.kind === 'out_of_sync'
  checkRequestSession(generation, expired)
  if (outcome.kind === 'authenticated') return getCommonHeaders()

  const current = useAuthStore.getState().auth
  if (outcome.kind === 'transient_error') {
    if (
      current.accessToken &&
      current.accessExpiresAt &&
      current.accessExpiresAt > Math.floor(Date.now() / 1000)
    ) {
      return getCommonHeaders()
    }
    throw new Error(t('Request failed'), { cause: outcome.error })
  }
  if (auth.session && !current.session && !current.user) redirectToSignIn()
  throw new AuthSessionExpiredError(t('Session expired!'))
}

api.interceptors.response.use(
  (response) => {
    if (response.config.acceptAuthRotation && response.data?.success === true) {
      applyAuthRotation(response.data.data)
    }

    return response
  },
  async (error) => {
    const config = error?.config as ApiRequestConfig | undefined
    if (error?.response?.status === 401) {
      if (config?.signal?.aborted) throw new CanceledError()
      if (config) checkRequestSession(config.sessionGeneration)

      let expired = false
      let notify = !config?.skipErrorHandler
      if (config && !config.skipAuthRefresh && !config.authRetry) {
        config.authRetry = true
        const outcome = await refreshAuthentication()
        expired = outcome.kind === 'anonymous' || outcome.kind === 'out_of_sync'
        checkRequestSession(config.sessionGeneration, expired)
        if (outcome.kind === 'authenticated') {
          if (config.signal?.aborted) throw new CanceledError()
          return api.request(config)
        }
        if (!expired) notify = false
      } else if (config?.authRetry) {
        clearAuthentication(false)
        expired = true
      }

      if (notify && !config?.signal?.aborted) {
        handleServerError({
          message: t('Session expired!'),
          [safeServerErrorMessage]: true,
          cause: error,
        })
      }
      if (expired) redirectToSignIn()
      if (config?.signal?.aborted) throw new CanceledError()
    }
    if (axios.isAxiosError(error)) error.message = getServerErrorMessage(error)
    throw error
  }
)

api.interceptors.request.use(async (config) => {
  if (config.signal?.aborted) throw new CanceledError()
  checkRequestSession(config.sessionGeneration)
  if (config.singleUseAuthorization || config.headers.has('X-Security-Proof')) {
    // Refresh before spending a proof/flow, never by replaying its request.
    config.skipAuthRefresh = true
    let headers: Record<string, string>
    try {
      headers = await getFreshAuthHeaders()
    } catch (error) {
      if (config.signal?.aborted) throw new CanceledError()
      checkRequestSession(
        config.sessionGeneration,
        error instanceof AuthSessionExpiredError
      )
      throw axios.AxiosError.from(error, undefined, config)
    }
    checkRequestSession(config.sessionGeneration)
    for (const [name, value] of Object.entries(headers)) {
      config.headers.set(name, value)
    }
    return config
  }
  const accessToken = useAuthStore.getState().auth.accessToken
  if (accessToken) {
    config.headers.Authorization = `Bearer ${accessToken}`
  }
  return config
})
