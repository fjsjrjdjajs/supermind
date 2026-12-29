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
// Message types
export type MessageRole = 'user' | 'assistant' | 'system'

export type MessageStatus = 'loading' | 'streaming' | 'complete' | 'error'

export type PlaygroundMessageLayoutMode = 'alternating' | 'left'

export interface MessageSource {
  href: string
  title: string
}

// OpenAI chat annotations; the relay emits url_citation for web search results
export interface ChatCompletionAnnotation {
  type?: string
  url_citation?: { url?: string; title?: string }
}

/** What the relay reported for one answer. */
export interface MessageUsage {
  model?: string
  promptTokens: number
  completionTokens: number
}

export interface MessageVersion {
  id: string
  content: string
}

export interface Message {
  key: string
  from: MessageRole
  versions: MessageVersion[]
  // Image data URLs stay in memory only; stored history would exceed the storage limit.
  images?: string[]
  hadImages?: boolean
  createdAt?: number
  startedAt?: number
  completedAt?: number
  durationMs?: number
  sources?: MessageSource[]
  reasoning?: {
    content: string
    duration: number
    startedAt?: number
    completedAt?: number
    durationMs?: number
  }
  isReasoningStreaming?: boolean
  isReasoningComplete?: boolean
  isContentComplete?: boolean
  status?: MessageStatus
  stoppedByUser?: boolean
  interrupted?: boolean
  errorMessage?: string
  errorCode?: string | null
  retryAt?: number
  requestedModel?: string
  requestedGroup?: string
  usage?: MessageUsage
  // The relay's id for the request, which names the answer's usage log.
  requestId?: string
  // The amount the usage log charged, in quota units.
  quota?: number
}

// API payload types
export interface ChatCompletionMessage {
  role: MessageRole
  content: string | ContentPart[]
}

export interface ContentPart {
  type: 'text' | 'image_url'
  text?: string
  image_url?: {
    url: string
  }
}

export interface ChatCompletionRequest {
  model: string
  group?: string
  messages: ChatCompletionMessage[]
  stream: boolean
  temperature?: number
  top_p?: number
  max_tokens?: number
  frequency_penalty?: number
  presence_penalty?: number
  seed?: number
  web_search_options?: Record<string, never>
}

export interface ChatCompletionChunk {
  id: string
  object: string
  created: number
  model: string
  choices: Array<{
    index: number
    delta: {
      role?: MessageRole
      content?: string
      reasoning_content?: string | null
      reasoning?: string | null
      annotations?: ChatCompletionAnnotation[] | null
    }
    finish_reason: string | null
  }>
  // The relay sends the usage in a last chunk that has no choices.
  usage?: ChatCompletionUsage | null
}

export interface ChatCompletionResponse {
  id: string
  object: string
  created: number
  model: string
  choices: Array<{
    index: number
    message: {
      role: MessageRole
      content: string
      reasoning_content?: string | null
      reasoning?: string | null
      annotations?: ChatCompletionAnnotation[] | null
    }
    finish_reason: string
  }>
  usage?: ChatCompletionUsage
}

export interface ChatCompletionUsage {
  prompt_tokens: number
  completion_tokens: number
  total_tokens: number
}

// Configuration types
export interface PlaygroundConfig {
  model: string
  group: string
  /** Do not choose a different model automatically after a rejected request. */
  keepRejectedModel?: boolean
  temperature: number
  top_p: number
  max_tokens: number
  frequency_penalty: number
  presence_penalty: number
  seed: number | null
  stream: boolean
  webSearch: boolean
}

export interface ParameterEnabled {
  temperature: boolean
  top_p: boolean
  max_tokens: boolean
  frequency_penalty: boolean
  presence_penalty: boolean
  seed: boolean
}

// Model and group options
export interface ModelOption {
  label: string
  value: string
}

export interface GroupOption {
  label: string
  value: string
  ratio: number | string
  desc?: string
}

/** A conversation saved on the server, as the list returns it. */
export interface SavedConversation {
  id: number
  title: string
  revision: number
  created_at: number
  updated_at: number
}

/** A saved conversation with its message list, not yet checked. */
export interface SavedConversationDetail extends SavedConversation {
  messages: unknown
}

export interface SavedConversationInput {
  title: string
  messages: Message[]
}
