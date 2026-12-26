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
import { EditorView } from '@codemirror/view'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'

import { createLoadingAssistantMessage } from '../../../lib'
import type { Message } from '../../../types'
import { PlaygroundChat } from '../playground-chat'

it.each(['line\n'.repeat(30), 'x'.repeat(2000)])(
  'previews long user prompts and expands the complete original on demand',
  async (prefix) => {
    const user = userEvent.setup()
    const message: Message = {
      key: 'question',
      from: 'user',
      status: 'complete',
      versions: [{ id: 'v1', content: `${prefix}last words` }],
    }
    const { container } = render(<PlaygroundChat messages={[message]} />)
    expect(container).not.toHaveTextContent('last words')
    await user.click(screen.getByRole('button', { name: 'Show full message' }))
    expect(container).toHaveTextContent('last words')
    await user.click(screen.getByRole('button', { name: 'Collapse' }))
    expect(container).not.toHaveTextContent('last words')
  }
)

it('shows a live wait time until text arrives, without timing out a slow answer', () => {
  vi.useFakeTimers()
  try {
    const waiting = createLoadingAssistantMessage()
    const { rerender } = render(<PlaygroundChat messages={[waiting]} />)
    expect(screen.getByText('Waiting for a response…')).toBeVisible()
    act(() => vi.advanceTimersByTime(75_000))
    expect(screen.getByText('Still waiting for a response…')).toBeVisible()
    expect(screen.getByRole('timer')).toHaveTextContent('1m 15s')
    rerender(
      <PlaygroundChat
        messages={[
          {
            ...waiting,
            status: 'streaming',
            versions: [{ id: 'reply', content: 'Received' }],
          },
        ]}
      />
    )
    expect(screen.queryByRole('timer')).toBeNull()
    expect(screen.getByText('Received')).toBeVisible()
  } finally {
    vi.useRealTimers()
  }
})

it.each(['', 'Partial answer'])(
  'shows a neutral stop with a retry action for %j',
  async (content) => {
    const user = userEvent.setup()
    const retry = vi.fn()
    const reply: Message = {
      key: 'reply',
      from: 'assistant',
      status: 'complete',
      stoppedByUser: true,
      versions: [{ id: 'v', content }],
    }
    render(<PlaygroundChat messages={[reply]} onRegenerateMessage={retry} />)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByText('Generation stopped')).toBeVisible()
    if (content) expect(screen.getByText(content)).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Regenerate' }))
    expect(retry).toHaveBeenCalledWith(reply)
  }
)

it.each(['', 'Partial answer'])(
  'can retry an interrupted response after reload %j',
  async (content) => {
    const retry = vi.fn()
    const reply: Message = {
      key: 'reply',
      from: 'assistant',
      status: 'complete',
      interrupted: true,
      versions: [{ id: 'v', content }],
    }
    render(<PlaygroundChat messages={[reply]} onRegenerateMessage={retry} />)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByText('Response incomplete')).toBeVisible()
    expect(screen.queryByText('Generation stopped')).toBeNull()
    if (content) expect(screen.getByText(content)).toBeVisible()
    expect(retry).not.toHaveBeenCalled()
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Regenerate' }))
    expect(retry).toHaveBeenCalledWith(reply)
  }
)

it('shows both the partial answer and a genuine failure without duplicating text', () => {
  render(
    <PlaygroundChat
      messages={[
        {
          key: 'reply',
          from: 'assistant',
          status: 'error',
          versions: [{ id: 'v', content: 'First line' }],
          errorMessage: 'Stream disconnected',
        },
      ]}
    />
  )
  expect(screen.getByText('First line')).toBeVisible()
  expect(screen.getByRole('alert')).toHaveTextContent('Stream disconnected')
})

it('reveals hidden older messages on demand', async () => {
  const user = userEvent.setup()
  const messages: Message[] = Array.from({ length: 30 }, (_, index) => ({
    key: `m${index}`,
    from: index % 2 === 0 ? 'user' : 'assistant',
    versions: [{ id: `v${index}`, content: `message ${index}` }],
    status: 'complete',
  }))
  render(<PlaygroundChat messages={messages} />)

  expect(screen.queryByText('message 0')).not.toBeInTheDocument()
  await user.click(
    screen.getByRole('button', { name: 'Show earlier messages (6)' })
  )
  expect(screen.getByText('message 0')).toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: /Show earlier messages/ })
  ).not.toBeInTheDocument()
})

it('wraps long request IDs inside a failed answer on narrow screens', () => {
  const content = 'Request failed: 20261209170846806461900a7048955utinMGnE'
  const message: Message = {
    key: 'error',
    from: 'assistant',
    versions: [{ id: 'v1', content }],
    status: 'error',
  }
  render(<PlaygroundChat messages={[message]} />)

  const alert = screen.getByRole('alert')
  expect(alert).toHaveTextContent(content)
  expect(alert).toHaveClass('wrap-anywhere')
})

it('keeps the edit draft when the history changes while editing', () => {
  const messages: Message[] = [
    {
      key: 'm0',
      from: 'user',
      versions: [{ id: 'v0', content: 'original' }],
      status: 'complete',
    },
  ]
  const { container, rerender } = render(
    <PlaygroundChat editingKey='m0' messages={messages} />
  )
  const editor = container.querySelector('.cm-content') as HTMLElement
  const view = EditorView.findFromDOM(editor)
  act(() => {
    view?.dispatch({ changes: { from: 8, insert: ' draft' } })
  })
  expect(editor).toHaveTextContent('original draft')

  rerender(
    <PlaygroundChat
      editingKey='m0'
      messages={[
        ...messages,
        {
          key: 'm1',
          from: 'user',
          versions: [{ id: 'v1', content: 'next' }],
          status: 'complete',
        },
      ]}
    />
  )
  expect(editor).toHaveTextContent('original draft')

  const history: Message[] = Array.from({ length: 25 }, (_, index) => ({
    key: `later-${index}`,
    from: index % 2 === 0 ? 'assistant' : 'user',
    versions: [{ id: `later-v${index}`, content: `later message ${index}` }],
    status: 'complete',
  }))
  const updated = [...messages, ...history]
  rerender(<PlaygroundChat editingKey='m0' messages={updated} />)
  expect(editor).toBeInTheDocument()
  expect(editor).toHaveTextContent('original draft')
  expect(screen.getByText('later message 24')).toBeInTheDocument()

  rerender(<PlaygroundChat messages={updated} />)
  expect(editor).not.toBeInTheDocument()
  expect(
    screen.getByRole('button', { name: 'Show earlier messages (2)' })
  ).toBeInTheDocument()
})

it('opens a saved summary again and hides the control for a blank summary', async () => {
  const user = userEvent.setup()
  const message: Message = {
    key: 'summary',
    from: 'assistant',
    versions: [{ id: 'v1', content: 'Answer' }],
    status: 'complete',
    reasoning: { content: 'Public summary', duration: 1 },
  }
  const { rerender } = render(<PlaygroundChat messages={[message]} />)
  const trigger = screen.getByRole('button', { name: /Thought for/ })
  await user.click(trigger)
  expect(screen.getByText('Public summary')).toBeVisible()
  await user.click(trigger)
  await user.click(trigger)
  expect(screen.getByText('Public summary')).toBeVisible()

  await user.click(screen.getByRole('button', { name: 'Show source' }))
  expect(screen.getByText('Public summary')).toBeVisible()
  expect(screen.getByText('Raw response')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Show preview' }))

  rerender(
    <PlaygroundChat
      messages={[
        {
          ...message,
          reasoning: { content: ' \n ', duration: 1 },
        },
      ]}
    />
  )
  expect(screen.queryByRole('button', { name: /Thought for/ })).toBeNull()
  expect(screen.getByText('Answer')).toBeVisible()
})

it('keeps the raw view available for a legacy answer containing only a tagged summary', async () => {
  const user = userEvent.setup()
  const content = '<think>Public tag only</think>'
  render(
    <PlaygroundChat
      messages={[
        {
          key: 'legacy',
          from: 'assistant',
          versions: [{ id: 'v1', content }],
          status: 'complete',
        },
      ]}
    />
  )
  await user.click(screen.getByRole('button', { name: 'Show source' }))
  expect(screen.getByText('Raw response')).toBeVisible()
})
