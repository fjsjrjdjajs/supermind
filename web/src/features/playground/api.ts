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
import { LOG_TYPE_ENUM } from '@/features/usage-logs/constants'
import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

import { API_ENDPOINTS, RELAY_REQUEST_ID_HEADER } from './constants'
import type {
  ChatCompletionRequest,
  ChatCompletionResponse,
  ModelOption,
  GroupOption,
  SavedConversation,
  SavedConversationDetail,
  SavedConversationInput,
} from './types'

/**
 * Send chat completion request (non-streaming)
 */
export async function sendChatCompletion(
  payload: ChatCompletionRequest,
  signal?: AbortSignal
): Promise<{ completion: ChatCompletionResponse; requestId?: string }> {
  const res = await api.post(API_ENDPOINTS.CHAT_COMPLETIONS, payload, {
    signal,
    skipErrorHandler: true,
  } as Record<string, unknown>)
  const requestId = res.headers?.[RELAY_REQUEST_ID_HEADER]
  return {
    completion: res.data,
    requestId: typeof requestId === 'string' ? requestId : undefined,
  }
}

/**
 * Read the amount the usage log charged for one request, in quota units.
 * Resolves undefined while the log is not written, or when the server
 * keeps no usage logs.
 */
export async function getRequestQuota(
  requestId: string
): Promise<number | undefined> {
  const res = await api.get(API_ENDPOINTS.SELF_LOGS, {
    params: {
      request_id: requestId,
      type: LOG_TYPE_ENUM.CONSUME,
      p: 1,
      page_size: 1,
    },
    skipErrorHandler: true,
  })
  const quota: unknown = res.data?.data?.items?.[0]?.quota
  return typeof quota === 'number' ? quota : undefined
}

export interface ChatModelList {
  models: ModelOption[]
  unavailableModels: string[]
}

export function chatModelsKey(
  userId: number | undefined,
  group: string | null
) {
  return ['playground-models', userId, group] as const
}

export async function getUserModels(group: string): Promise<ChatModelList> {
  const res = await api.get(API_ENDPOINTS.USER_MODELS, {
    params: { group, for_chat: true },
  })
  const { data } = res
  requireServerSuccess(data)

  if (!data.success || !Array.isArray(data.data)) {
    return { models: [], unavailableModels: [] }
  }

  return {
    models: data.data.map((model: string) => ({ label: model, value: model })),
    unavailableModels: Array.isArray(data.unavailable_models)
      ? data.unavailable_models
      : [],
  }
}

/**
 * Get user groups
 */
export async function getUserGroups(): Promise<GroupOption[]> {
  const res = await api.get(API_ENDPOINTS.USER_GROUPS)
  const { data } = res
  requireServerSuccess(data)

  if (!data.success || !data.data) {
    return []
  }

  const groupData = data.data as Record<
    string,
    { desc: string; ratio: number | string }
  >

  // label is for button display (name only); desc is for dropdown content
  return Object.entries(groupData).map(([group, info]) => ({
    label: group,
    value: group,
    ratio: info.ratio,
    desc: info.desc,
  }))
}

/**
 * List the signed-in user's saved conversations, most recently saved first.
 */
export async function listSavedConversations(): Promise<SavedConversation[]> {
  const res = await api.get(API_ENDPOINTS.CONVERSATIONS)
  const items: unknown = requireServerSuccess(res.data)?.data?.items
  return Array.isArray(items) ? (items as SavedConversation[]) : []
}

export async function getSavedConversation(
  id: number
): Promise<SavedConversationDetail> {
  const res = await api.get(`${API_ENDPOINTS.CONVERSATIONS}/${id}`, {
    skipErrorHandler: true,
  })
  return requireServerSuccess(res.data).data as SavedConversationDetail
}

export async function createSavedConversation(
  input: SavedConversationInput
): Promise<SavedConversation> {
  const res = await api.post(API_ENDPOINTS.CONVERSATIONS, input, {
    skipErrorHandler: true,
  } as Record<string, unknown>)
  return requireServerSuccess(res.data).data as SavedConversation
}

/**
 * Save a conversation over the given revision. The server refuses a save
 * based on an older revision with PLAYGROUND_CONVERSATION_STALE.
 */
export async function updateSavedConversation(
  id: number,
  revision: number,
  input: SavedConversationInput
): Promise<SavedConversation> {
  const res = await api.put(
    `${API_ENDPOINTS.CONVERSATIONS}/${id}`,
    { ...input, revision },
    { skipErrorHandler: true } as Record<string, unknown>
  )
  return requireServerSuccess(res.data).data as SavedConversation
}

export async function deleteSavedConversation(id: number): Promise<void> {
  const res = await api.delete(`${API_ENDPOINTS.CONVERSATIONS}/${id}`, {
    skipErrorHandler: true,
  } as Record<string, unknown>)
  requireServerSuccess(res.data)
}
