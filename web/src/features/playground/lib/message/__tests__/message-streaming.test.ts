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
import { describe, expect, test } from 'vitest'

import {
  DEFAULT_CONFIG,
  DEFAULT_PARAMETER_ENABLED,
  MESSAGE_STATUS,
} from '../../../constants'
import { normalizeParameterNumberValue } from '../../parameters/playground-parameters'
import { buildChatCompletionPayload } from '../../streaming/payload-builder'
import { parseStreamMessageUpdates } from '../../streaming/stream-utils'
import { getMessageContentState } from '../message-content-utils'
import {
  addMessageSources,
  applyChatCompletionResponse,
  applyStreamingChunk,
  completeAssistantMessage,
  interruptAssistantMessage,
  sanitizeMessagesOnLoad,
  settleArrivingMessages,
} from '../message-streaming-utils'
import { failAssistantMessage } from '../message-update-utils'
import {
  createLoadingAssistantMessage,
  createUserMessage,
} from '../message-utils'

const reasoningCases = [
  ...['  ', { signature: 'fixture' }].map((primary: unknown) => ({
    name: `selects alternate text for primary ${JSON.stringify(primary)}`,
    fields: { reasoning_content: primary as string, reasoning: 'Summary' },
    expected: 'Summary',
  })),
  {
    name: 'discards whitespace-only reasoning',
    fields: { reasoning_content: '  \n ' },
    expected: undefined,
  },
  {
    name: 'keeps tagged summary when reasoning field is blank',
    fields: { reasoning_content: ' ', content: '<think>Summary</think>Answer' },
    expected: 'Summary',
  },
  {
    name: 'preserves reasoning_content',
    fields: { reasoning_content: 'Thought' },
    expected: 'Thought',
  },
  {
    name: 'accepts reasoning when reasoning_content is absent',
    fields: { reasoning: 'Thought' },
    expected: 'Thought',
  },
  {
    name: 'accepts reasoning when reasoning_content is null',
    fields: { reasoning_content: null, reasoning: 'Thought' },
    expected: 'Thought',
  },
  {
    name: 'prefers reasoning_content without appending reasoning',
    fields: { reasoning_content: 'Thought', reasoning: 'Other thought' },
    expected: 'Thought',
  },
  {
    name: 'uses the alternative when the primary field is empty',
    fields: { reasoning_content: '', reasoning: 'Other thought' },
    expected: 'Other thought',
  },
  {
    name: 'keeps content-only responses free of reasoning',
    fields: {},
    expected: undefined,
  },
  {
    name: 'ignores null reasoning fields',
    fields: { reasoning_content: null, reasoning: null },
    expected: undefined,
  },
  {
    name: 'preserves think-tag extraction without reasoning fields',
    fields: { content: '<think>Thought</think>Answer' },
    expected: 'Thought',
  },
]

describe('chat completion reasoning', () => {
  test('keeps waiting through whitespace-only content before the first visible token', () => {
    const pending = applyStreamingChunk(
      createLoadingAssistantMessage(),
      'content',
      '  \n'
    )
    expect(
      getMessageContentState(pending, pending.versions[0].content)
    ).toMatchObject({
      showLoader: true,
      showMessageContent: false,
    })
  })

  test('shows progress for blank streaming chunks and hides blank history', () => {
    const pending = applyStreamingChunk(
      createLoadingAssistantMessage(0),
      'reasoning',
      ' '
    )
    expect(getMessageContentState(pending, '')).toMatchObject({
      hasReasoning: false,
      showLoader: true,
    })
    expect(
      getMessageContentState(
        {
          ...pending,
          status: MESSAGE_STATUS.COMPLETE,
          isReasoningStreaming: false,
        },
        'Answer'
      )
    ).toMatchObject({ hasReasoning: false, displayContent: 'Answer' })
  })

  test.each(reasoningCases)('streaming: $name', ({ fields, expected }) => {
    const updates = parseStreamMessageUpdates(
      JSON.stringify({
        choices: [{ delta: { content: 'Answer', ...fields } }],
      })
    )
    let message = createLoadingAssistantMessage(0)

    for (const update of updates) {
      if (update.type === 'error') throw new Error(update.error.errorMessage)
      if (update.type === 'sources' || update.type === 'usage') continue
      message = applyStreamingChunk(message, update.type, update.chunk)
    }
    const completed = completeAssistantMessage(message)

    expect(completed.reasoning?.content).toBe(expected)
    expect(completed.versions[0].content).toBe('Answer')
    expect(completed.status).toBe('complete')
    expect(completed.isReasoningStreaming).toBe(false)
  })

  test.each(reasoningCases)('non-streaming: $name', ({ fields, expected }) => {
    const completed = applyChatCompletionResponse(
      createLoadingAssistantMessage(0),
      {
        id: 'chatcmpl-test',
        object: 'chat.completion',
        created: 0,
        model: 'test-model',
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: 'Answer', ...fields },
            finish_reason: 'stop',
          },
        ],
      }
    )

    expect(completed).not.toBeNull()
    expect(completed?.reasoning?.content).toBe(expected)
    expect(completed?.versions[0].content).toBe('Answer')
    expect(completed?.status).toBe('complete')
    expect(completed?.isReasoningStreaming).toBe(false)
  })

  test('preserves a space-only delta between two words', () => {
    let message = createLoadingAssistantMessage(0)
    for (const reasoning of ['First', ' ', 'second']) {
      const updates = parseStreamMessageUpdates(
        JSON.stringify({
          choices: [{ delta: { reasoning_content: '', reasoning } }],
        })
      )
      for (const update of updates) {
        if (update.type === 'reasoning') {
          message = applyStreamingChunk(message, update.type, update.chunk)
        }
      }
    }
    expect(completeAssistantMessage(message).reasoning?.content).toBe(
      'First second'
    )
  })

  test('keeps visible answers when pending reasoning has no text', () => {
    const message = {
      ...createLoadingAssistantMessage(0),
      isReasoningStreaming: true,
      reasoning: {
        duration: 1,
        content: { signature: 'fixture' } as unknown as string,
      },
    }
    expect(getMessageContentState(message, 'Answer')).toMatchObject({
      hasReasoning: false,
      showLoader: false,
      showMessageContent: true,
    })
    expect(getMessageContentState(message, '')).toMatchObject({
      hasReasoning: false,
      showLoader: true,
    })
  })

  test('ignores non-text stream metadata', () => {
    expect(
      parseStreamMessageUpdates(
        JSON.stringify({
          choices: [
            {
              delta: { reasoning: { signature: 'fixture' }, content: 'Answer' },
            },
          ],
        })
      )
    ).toEqual([{ type: 'content', chunk: 'Answer' }])
  })

  test('shows progress for a bare opening marker and restores tagged history', () => {
    const pending = applyStreamingChunk(
      createLoadingAssistantMessage(0),
      'content',
      '<think>'
    )
    expect(getMessageContentState(pending, '<think>')).toMatchObject({
      hasReasoning: false,
      showLoader: true,
    })
    expect(
      getMessageContentState(
        {
          ...pending,
          status: MESSAGE_STATUS.COMPLETE,
          isReasoningStreaming: false,
        },
        '<think>Summary</think>Answer'
      )
    ).toMatchObject({
      reasoningContent: 'Summary',
      displayContent: 'Answer',
    })
  })

  test('emits reasoning before content when both occur in one delta', () => {
    const updates = parseStreamMessageUpdates(
      JSON.stringify({
        choices: [{ delta: { reasoning: 'Thought', content: 'Answer' } }],
      })
    )

    expect(updates).toEqual([
      { type: 'reasoning', chunk: 'Thought' },
      { type: 'content', chunk: 'Answer' },
    ])
  })
})

describe('web search citations', () => {
  const annotations = [
    {
      type: 'url_citation',
      url_citation: { url: 'https://a.example/x', title: 'A' },
    },
    { type: 'url_citation', url_citation: { url: 'https://a.example/x' } },
    { type: 'url_citation', url_citation: { url: 'https://b.example/' } },
    { type: 'url_citation', url_citation: { url: 'javascript:alert(1)' } },
    { type: 'file_citation', url_citation: { url: 'https://c.example/' } },
  ]
  const expected = [
    { href: 'https://a.example/x', title: 'A' },
    { href: 'https://b.example/', title: 'https://b.example/' },
  ]

  test('streaming: collects unique http sources from delta annotations', () => {
    const [update] = parseStreamMessageUpdates(
      JSON.stringify({ choices: [{ delta: { annotations } }] })
    )
    if (update?.type !== 'sources') throw new Error('expected sources')

    const message = addMessageSources(
      addMessageSources(createLoadingAssistantMessage(0), update.sources),
      update.sources
    )

    expect(message.sources).toEqual(expected)
  })

  test('non-streaming: collects sources from message annotations', () => {
    const completed = applyChatCompletionResponse(
      createLoadingAssistantMessage(0),
      {
        id: 'chatcmpl-test',
        object: 'chat.completion',
        created: 0,
        model: 'test-model',
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: 'Answer', annotations },
            finish_reason: 'stop',
          },
        ],
      }
    )

    expect(completed?.sources).toEqual(expected)
  })
})

describe('applyStreamingChunk', () => {
  test('appends deltas that repeat or extend the current text verbatim', () => {
    let message = createLoadingAssistantMessage(0)

    for (const chunk of ['ha', 'ha!', ' no', ' no']) {
      message = applyStreamingChunk(message, 'content', chunk)
      message = applyStreamingChunk(message, 'reasoning', chunk)
    }

    expect(message.versions[0].content).toBe('haha! no no')
    expect(message.reasoning?.content).toBe('haha! no no')
  })
})

describe('interruptAssistantMessage', () => {
  test('marks a stopped reply without output as interrupted', () => {
    const stopped = interruptAssistantMessage(createLoadingAssistantMessage())

    expect(stopped).toMatchObject({
      status: MESSAGE_STATUS.COMPLETE,
      interrupted: true,
    })
    expect(stopped.stoppedByUser).toBeUndefined()
    expect(stopped.versions[0].content).toBe('')
  })

  test('keeps partial output of a stopped reply', () => {
    const partial = applyStreamingChunk(
      createLoadingAssistantMessage(),
      'content',
      'Hel'
    )
    const stopped = interruptAssistantMessage(partial)

    expect(stopped.status).toBe(MESSAGE_STATUS.COMPLETE)
    expect(stopped.versions[0].content).toBe('Hel')
    expect(stopped.interrupted).toBe(true)
  })
})

describe('settleArrivingMessages', () => {
  test('settles the answer like a reload, without an end time', () => {
    const question = createUserMessage('Question')
    const arriving = applyStreamingChunk(
      createLoadingAssistantMessage(),
      'content',
      'Hel'
    )

    const settled = settleArrivingMessages([question, arriving])

    expect(settled[0]).toBe(question)
    expect(settled[1].status).toBe(MESSAGE_STATUS.COMPLETE)
    expect(settled[1].versions[0].content).toBe('Hel')
    expect(settled[1].startedAt).toBe(arriving.startedAt)
    expect(settled[1].completedAt).toBeUndefined()
    expect(settled[1].durationMs).toBeUndefined()
    // A reload still records when the answer stopped.
    expect(sanitizeMessagesOnLoad([question, arriving])[1].durationMs).toEqual(
      expect.any(Number)
    )
  })

  test('marks an answer with nothing yet as interrupted', () => {
    const settled = settleArrivingMessages([
      createUserMessage('Question'),
      createLoadingAssistantMessage(),
    ])

    expect(settled[1].status).toBe(MESSAGE_STATUS.COMPLETE)
    expect(settled[1].interrupted).toBe(true)
    expect(settled[1].versions[0].content).toBe('')
    expect(settled[1].durationMs).toBeUndefined()
  })

  test('returns messages with no answer arriving unchanged', () => {
    const messages = [createUserMessage('Question')]

    expect(settleArrivingMessages(messages)).toBe(messages)
  })
})

describe('buildChatCompletionPayload', () => {
  test('sends attached images as content parts and web search when enabled', () => {
    const image = 'data:image/png;base64,AAAA'
    const payload = buildChatCompletionPayload(
      [createUserMessage('Plain'), createUserMessage('Look', 1, [image])],
      { ...DEFAULT_CONFIG, webSearch: true },
      DEFAULT_PARAMETER_ENABLED
    )

    expect(payload.messages).toEqual([
      { role: 'user', content: 'Plain' },
      {
        role: 'user',
        content: [
          { type: 'text', text: 'Look' },
          { type: 'image_url', image_url: { url: image } },
        ],
      },
    ])
    expect(payload.web_search_options).toEqual({})
  })

  test('omits web search and all six parameter overrides by default', () => {
    const payload = buildChatCompletionPayload(
      [createUserMessage('Hi')],
      { ...DEFAULT_CONFIG, seed: 0 },
      DEFAULT_PARAMETER_ENABLED
    )

    expect(payload).toStrictEqual({
      model: DEFAULT_CONFIG.model,
      group: DEFAULT_CONFIG.group,
      stream: DEFAULT_CONFIG.stream,
      messages: [{ role: 'user', content: 'Hi' }],
    })
  })

  test('never asks the upstream for a limit of 0 tokens', () => {
    const enabled = { ...DEFAULT_PARAMETER_ENABLED, max_tokens: true }
    const user = [createUserMessage('Hi')]

    expect(
      buildChatCompletionPayload(
        user,
        { ...DEFAULT_CONFIG, max_tokens: 0 },
        enabled
      )
    ).not.toHaveProperty('max_tokens')
    expect(
      buildChatCompletionPayload(
        user,
        { ...DEFAULT_CONFIG, max_tokens: 1 },
        enabled
      ).max_tokens
    ).toBe(1)
    expect(normalizeParameterNumberValue('max_tokens', '')).toBe(1)
    expect(normalizeParameterNumberValue('max_tokens', 0)).toBe(1)
  })

  test('leaves failed assistant turns out of the history', () => {
    const failed = [
      createUserMessage('Hi'),
      failAssistantMessage(createLoadingAssistantMessage(), 'quota exceeded'),
    ]
    const payload = buildChatCompletionPayload(
      [...failed, createUserMessage('Again')],
      DEFAULT_CONFIG,
      DEFAULT_PARAMETER_ENABLED
    )

    expect(payload.messages).toEqual([
      { role: 'user', content: 'Hi' },
      { role: 'user', content: 'Again' },
    ])
  })
})
