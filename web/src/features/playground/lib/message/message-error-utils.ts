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
import { MESSAGE_STATUS } from '../../constants'
import type { Message } from '../../types'
import { getMessageContent } from './message-utils'

export const MODEL_PRICING_SETTINGS_PATH =
  '/system-settings/billing/model-pricing'

const MODEL_PRICE_ERROR_CODE = 'model_price_error'
// The relay's code when the balance or the plan allowance cannot cover a
// request (types.ErrorCodeInsufficientUserQuota).
const INSUFFICIENT_BALANCE_ERROR_CODE = 'insufficient_user_quota'
export const FALLBACK_ERROR_CONTENT = 'An unknown error occurred'

const retryableErrorTitles = new Map([
  ['system_cpu_overloaded', 'Server busy'],
  ['system_memory_overloaded', 'Server busy'],
  ['system_disk_overloaded', 'Server busy'],
  ['network_error', 'Connection interrupted'],
  ['stream_interrupted', 'Response interrupted'],
  ['request_timeout', 'Response timed out'],
])

type MessageErrorKind =
  | 'model-unavailable'
  | 'generic'
  | 'model-price'
  | 'insufficient-balance'

type MessageErrorState = {
  content: string
  kind: MessageErrorKind
  retryTitle?: string
  showSettingsLink: boolean
}

export function isAdminRole(role?: number | null): boolean {
  return role != null && role >= 10
}

export function isErrorMessage(message: Message): boolean {
  return message.status === MESSAGE_STATUS.ERROR
}

export function getMessageErrorState(
  message: Message,
  isAdmin: boolean
): MessageErrorState | null {
  if (!isErrorMessage(message)) {
    return null
  }

  const content =
    message.errorMessage || getMessageContent(message) || FALLBACK_ERROR_CONTENT
  let kind: MessageErrorKind = 'generic'
  if (message.errorCode === 'model_not_found') {
    kind = 'model-unavailable'
  } else if (message.errorCode === MODEL_PRICE_ERROR_CODE) {
    kind = 'model-price'
  } else if (message.errorCode === INSUFFICIENT_BALANCE_ERROR_CODE) {
    kind = 'insufficient-balance'
  }

  return {
    content,
    kind,
    retryTitle: retryableErrorTitles.get(message.errorCode ?? ''),
    showSettingsLink: kind === 'model-price' && isAdmin,
  }
}
