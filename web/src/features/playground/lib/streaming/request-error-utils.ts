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
import { isServerUnreachable } from '@/lib/server-error-message'

import { ERROR_MESSAGES } from '../../constants'

type RequestErrorLike = {
  message?: string
  response?: {
    status?: number
    data?: {
      error?: {
        code?: string
        message?: string
      }
      message?: string
    }
  }
}

export type RequestErrorDetails = {
  errorCode?: string
  errorMessage: string
}

// A proxy may return an empty response or an HTML error page instead of
// the relay's JSON envelope. Do not store that page in the conversation.
export function chatTransportError(status?: number): RequestErrorDetails {
  if (status === 408 || status === 504 || status === 524) {
    return {
      errorCode: 'request_timeout',
      errorMessage: ERROR_MESSAGES.RESPONSE_TIMEOUT,
    }
  }
  if (status && status >= 400) {
    return { errorMessage: `HTTP ${status}` }
  }
  return {
    errorCode: 'network_error',
    errorMessage: ERROR_MESSAGES.NETWORK_ERROR,
  }
}

// The relay answers in the OpenAI shape, { error: { message, code } }; the
// console API answers { message }.
export function parseRequestErrorDetails(error: unknown): RequestErrorDetails {
  const requestError = error as RequestErrorLike
  const response = requestError?.response
  if (isServerUnreachable(error)) return chatTransportError()
  if (response?.status && !response.data?.error && !response.data?.message) {
    return chatTransportError(response.status)
  }

  return {
    errorCode: response?.data?.error?.code || undefined,
    errorMessage:
      response?.data?.error?.message ||
      response?.data?.message ||
      requestError?.message ||
      ERROR_MESSAGES.API_REQUEST_ERROR,
  }
}
