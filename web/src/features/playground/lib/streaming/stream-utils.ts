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
import { ERROR_MESSAGES } from '../../constants'
import type {
  ChatCompletionAnnotation,
  ChatCompletionChunk,
  ChatCompletionUsage,
  MessageSource,
  MessageUsage,
} from '../../types'

const STREAM_DONE_MESSAGE = '[DONE]'
const STREAM_CLOSED_READY_STATE = 2

export type StreamUpdateType = 'reasoning' | 'content'

export type StreamMessageUpdate =
  | { type: StreamUpdateType; chunk: string }
  | { type: 'sources'; sources: MessageSource[] }
  | { type: 'usage'; usage: MessageUsage }
  | { type: 'error'; error: StreamErrorDetails }

type StreamErrorPayload = {
  error?: {
    code?: string | number | null
    message?: string
  }
}

export type StreamErrorDetails = {
  errorCode?: string
  errorMessage: string
}

export function parseStreamErrorDetails(data?: string): StreamErrorDetails {
  const fallbackMessage = data || ERROR_MESSAGES.API_REQUEST_ERROR

  if (!data) {
    return { errorMessage: fallbackMessage }
  }

  try {
    const parsed = JSON.parse(data) as StreamErrorPayload

    if (!parsed?.error) {
      return { errorMessage: fallbackMessage }
    }

    return {
      errorCode: parsed.error.code ? String(parsed.error.code) : undefined,
      errorMessage: parsed.error.message || fallbackMessage,
    }
  } catch {
    return { errorMessage: fallbackMessage }
  }
}

// Upstream URLs end up in links, so only http(s) citations are kept.
export function parseAnnotationSources(
  annotations?: ChatCompletionAnnotation[] | null
): MessageSource[] {
  const sources: MessageSource[] = []
  for (const annotation of annotations ?? []) {
    const href = annotation.url_citation?.url?.trim()
    if (annotation.type !== 'url_citation' || !href) continue
    if (!/^https?:\/\//i.test(href)) continue
    if (sources.some((source) => source.href === href)) continue
    sources.push({
      href,
      title: annotation.url_citation?.title?.trim() || href,
    })
  }
  return sources
}

/** Read the token counts of a chat completion, if the relay sent them. */
export function toMessageUsage(
  usage: ChatCompletionUsage | null | undefined,
  model: string | undefined
): MessageUsage | undefined {
  if (
    typeof usage?.prompt_tokens !== 'number' ||
    typeof usage.completion_tokens !== 'number'
  ) {
    return undefined
  }
  return {
    model: model || undefined,
    promptTokens: usage.prompt_tokens,
    completionTokens: usage.completion_tokens,
  }
}

export function getPublicReasoningText(
  primary: unknown,
  alternate: unknown
): string | undefined {
  const preferred = typeof primary === 'string' ? primary : undefined
  const fallback = typeof alternate === 'string' ? alternate : undefined
  if (preferred?.trim()) return preferred
  if (fallback?.trim()) return fallback
  // Keep whitespace-only deltas: a space may separate two streamed words.
  return preferred || fallback
}

export function parseStreamMessageUpdates(data: string): StreamMessageUpdate[] {
  const chunk = JSON.parse(data) as ChatCompletionChunk & StreamErrorPayload
  // The relay reports failures after headers are sent as an in-band error chunk.
  if (chunk.error) {
    return [{ type: 'error', error: parseStreamErrorDetails(data) }]
  }

  const updates: StreamMessageUpdate[] = []
  const usage = toMessageUsage(chunk.usage, chunk.model)
  if (usage) {
    updates.push({ type: 'usage', usage })
  }

  const delta = chunk.choices?.[0]?.delta

  if (!delta) {
    return updates
  }
  const reasoning = getPublicReasoningText(
    delta.reasoning_content,
    delta.reasoning
  )

  if (reasoning) {
    updates.push({ type: 'reasoning', chunk: reasoning })
  }

  if (typeof delta.content === 'string' && delta.content) {
    updates.push({ type: 'content', chunk: delta.content })
  }

  const sources = parseAnnotationSources(delta.annotations)
  if (sources.length > 0) {
    updates.push({ type: 'sources', sources })
  }

  return updates
}

export function isStreamDoneMessage(data: string): boolean {
  return data === STREAM_DONE_MESSAGE
}

export function isStreamClosedReadyState(readyState?: number): boolean {
  return readyState === STREAM_CLOSED_READY_STATE
}
