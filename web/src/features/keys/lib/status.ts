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
import { API_KEY_STATUS } from '../constants'
import type { ApiKey } from '../types'

type ApiKeyState = Pick<
  ApiKey,
  'status' | 'expired_time' | 'unlimited_quota' | 'remain_quota'
>

/** Whether a key's expiry, in seconds (-1 for never), has passed at `now` (ms). */
export function isApiKeyExpired(expiredTime: number, now: number): boolean {
  return expiredTime !== -1 && expiredTime < Math.floor(now / 1000)
}

/**
 * The server derives exhaustion from the remaining limit and may only
 * persist expiry when a request uses an expired key without Redis.
 * Match the order of checks in ValidateUserToken, including legacy statuses.
 */
export function getEffectiveApiKeyStatus(
  apiKey: ApiKeyState,
  now: number
): number {
  if (apiKey.status !== API_KEY_STATUS.ENABLED) return apiKey.status
  if (isApiKeyExpired(apiKey.expired_time, now)) return API_KEY_STATUS.EXPIRED
  if (!apiKey.unlimited_quota && apiKey.remain_quota <= 0) {
    return API_KEY_STATUS.EXHAUSTED
  }
  return API_KEY_STATUS.ENABLED
}
