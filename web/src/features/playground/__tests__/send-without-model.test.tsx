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
import { QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  RouterProvider,
} from '@tanstack/react-router'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { toast } from 'sonner'
import { SSE } from 'sse.js'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'
import { createAppQueryClient } from '@/lib/query-client'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { Playground } from '..'
import { chatModelsKey } from '../api'
import { savedConversationsQueryKey } from '../hooks/use-saved-conversations'
import {
  createUserMessage,
  loadActiveConversationId,
  prepareMessagesForStorage,
  saveConfig,
} from '../lib'
import { ChatRuntimeBoundary } from '../runtime-boundary'
import type { SavedConversationInput } from '../types'

const createSource = vi.hoisted(() =>
  vi.fn(() =>
    Object.assign(new EventTarget(), { stream: vi.fn(), close: vi.fn() })
  )
)

// The stream request boundary: a constructed source is a chat request sent.
vi.mock('sse.js', () => ({
  SSE: vi.fn(function () {
    return createSource()
  }),
}))

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.mocked(SSE).mockClear()
  createSource.mockClear()
  useAuthStore.getState().auth.reset()
})

async function renderChat(options: {
  stream?: boolean
  initialPath?: string
  role: number
  models: string[]
  unavailableModels?: string[]
  savedChat?: boolean
  savedRejection?: { requestedModel: string; requestedGroup?: string }
  laterExchange?: boolean
  savedImage?: boolean
  savedAnswer?: () => string
  secondChat?: boolean
  delayOpen?: Promise<void>
  charge?: Promise<number>
  otherGroups?: Record<string, string[]>
  failModelsFor?: string
}) {
  // A fresh access token, so the chat request needs no refresh first.
  useAuthStore.setState((state) => ({
    auth: {
      ...state.auth,
      user: { id: 1, username: 'alice', role: options.role },
      accessToken: 'access-token',
      accessExpiresAt: Math.floor(Date.now() / 1000) + 600,
    },
  }))
  if (options.stream !== undefined) saveConfig({ stream: options.stream })
  const stored = {
    id: 17,
    revision: 1,
    title: 'Question',
    messages: [],
  } as SavedConversationInput & { id: number; revision: number }
  const put = vi.spyOn(api, 'put').mockImplementation(async (_, input) => {
    Object.assign(stored, structuredClone(input))
    stored.revision++
    return { data: { success: true, data: { ...stored } } }
  })
  vi.spyOn(api, 'get').mockImplementation(async (url, config) => {
    if (url === '/api/playground/conversations/8') await options.delayOpen
    if (url === '/api/log/self' && options.charge) {
      const quota = await options.charge
      return { data: { success: true, data: { items: [{ quota }] } } }
    }
    const answer = () => {
      if (url === '/api/user/self/groups') {
        return {
          default: { desc: 'Default', ratio: 1 },
          ...Object.fromEntries(
            Object.keys(options.otherGroups ?? {}).map((name) => [
              name,
              { desc: name, ratio: 2 },
            ])
          ),
        }
      }
      if (url === '/api/user/models') {
        const { group } = (config as { params: { group: string } }).params
        if (group === options.failModelsFor) {
          throw Object.assign(new Error('Cannot list models'), { status: 500 })
        }
        // No group: the models of every group the account can use.
        if (group === '') {
          return [
            ...options.models,
            ...Object.values(options.otherGroups ?? {}).flat(),
          ]
        }
        return group === 'default'
          ? options.models
          : (options.otherGroups?.[group] ?? [])
      }
      if (url === '/api/playground/conversations') {
        return {
          items: options.savedChat
            ? [
                {
                  id: 8,
                  title: 'Earlier',
                  revision: 1,
                  created_at: 1,
                  updated_at: 1,
                },
                ...(options.secondChat
                  ? [
                      {
                        id: 9,
                        title: 'Other',
                        revision: 1,
                        created_at: 1,
                        updated_at: 1,
                      },
                    ]
                  : []),
              ]
            : [],
        }
      }
      if (url === '/api/playground/conversations/17') {
        return structuredClone(stored)
      }
      if (url === '/api/playground/conversations/9') {
        return { id: 9, title: 'Other', revision: 1, messages: [] }
      }
      if (url === '/api/playground/conversations/8') {
        return {
          id: 8,
          revision: 1,
          title: 'Earlier',
          messages: [
            {
              ...(options.savedImage
                ? prepareMessagesForStorage([
                    createUserMessage('Earlier question', 1, [
                      'data:image/png;base64,AA==',
                    ]),
                  ])[0]
                : {}),
              key: 'q',
              from: 'user',
              versions: [{ id: 'v', content: 'Earlier question' }],
              status: 'complete',
            },
            {
              key: 'a',
              from: 'assistant',
              versions: [
                {
                  id: 'r',
                  content: options.savedAnswer?.() ?? 'Earlier answer',
                },
              ],
              status: options.savedRejection ? 'error' : 'complete',
              errorCode: options.savedRejection ? 'model_not_found' : undefined,
              ...options.savedRejection,
              requestId: options.charge ? 'req-8' : undefined,
            },
            ...(options.laterExchange
              ? [
                  {
                    key: 'q2',
                    from: 'user',
                    versions: [{ id: 'u2', content: 'Later question' }],
                    status: 'complete',
                  },
                  {
                    key: 'a2',
                    from: 'assistant',
                    versions: [{ id: 'v2', content: 'Later answer' }],
                    status: 'complete',
                  },
                ]
              : []),
          ],
        }
      }
      throw new Error(`unexpected read of ${url}`)
    }
    if (url === '/api/user/models' && options.unavailableModels) {
      return {
        data: {
          success: true,
          data: answer(),
          unavailable_models: options.unavailableModels,
        },
      }
    }
    return { data: { success: true, data: answer() } }
  })
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: { id: 17, revision: 1, title: 'Question' } },
  })

  const root = createRootRoute()
  const chat = createRoute({
    getParentRoute: () => root,
    path: '/chat',
    component: () => (
      <>
        <Playground />
        <Link to='/channels'>Channels</Link>
      </>
    ),
  })
  const channels = createRoute({
    getParentRoute: () => root,
    path: '/channels',
    component: () => <h1>Channels</h1>,
  })
  const router = createRouter({
    routeTree: root.addChildren([chat, channels]),
    history: createMemoryHistory({
      initialEntries: [options.initialPath ?? '/chat'],
    }),
  })
  await router.load()
  const redirect = vi.fn()
  const client = createAppQueryClient(redirect)
  client.setDefaultOptions({
    queries: { ...client.getDefaultOptions().queries, retry: false },
  })
  function Account() {
    const id = useAuthStore((state) => state.auth.user?.id)
    return (
      <ChatRuntimeBoundary key={id}>
        <RouterProvider router={router} />
      </ChatRuntimeBoundary>
    )
  }
  render(
    <StrictMode>
      <QueryClientProvider client={client}>
        <Account />
      </QueryClientProvider>
    </StrictMode>
  )
  return { post, put, stored, redirect, router, client }
}

test('switching conversations waits for a decision and never transfers an image', async () => {
  const user = userEvent.setup()
  await renderChat({ role: ROLE.USER, models: ['gpt-a'], savedChat: true })
  const history = within(
    await screen.findByRole('complementary', { name: 'Conversations' })
  )
  const earlier = await history.findByRole('button', { name: /^Earlier/ })
  const prompt = () => screen.getByRole('textbox', { name: 'Ask anything' })
  await vi.waitFor(() => expect(prompt()).toBeEnabled())
  await user.upload(
    screen.getByTitle('Upload files'),
    new File(['x'], 'draft.png', { type: 'image/png' })
  )
  await user.click(earlier)
  const confirmation = await screen.findByRole('alertdialog')
  expect(confirmation).toHaveAccessibleName('Unsent message')
  expect(confirmation).toHaveTextContent(
    'Your draft and any attachments will be lost.'
  )
  expect(confirmation).not.toHaveTextContent('Unsaved changes')
  await user.click(within(confirmation).getByRole('button', { name: 'Stay' }))
  expect(screen.getByAltText('draft.png')).toBeInTheDocument()
  expect(api.get).not.toHaveBeenCalledWith(
    '/api/playground/conversations/8',
    expect.anything()
  )
  await user.type(prompt(), 'private')
  await user.click(earlier)
  await user.click(await screen.findByRole('button', { name: 'Discard draft' }))
  await screen.findByText('Earlier question')
  expect(prompt()).toHaveValue('')
  expect(screen.queryByAltText('draft.png')).not.toBeInTheDocument()
  expect(SSE).not.toHaveBeenCalled()
  await user.type(prompt(), 'another draft')
  await user.click(earlier)
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  expect(prompt()).toHaveValue('another draft')
})

test.each(['open', 'delete'])(
  'the same conversation cannot open and be deleted while %s is pending',
  async (operation) => {
    const user = userEvent.setup()
    let release!: () => void
    const pending = new Promise<void>((done) => {
      release = done
    })
    await renderChat({
      role: ROLE.USER,
      models: ['gpt-a'],
      savedChat: true,
      delayOpen: pending,
    })
    const remove = vi.spyOn(api, 'delete').mockImplementation(async () => {
      await pending
      return { data: { success: true } }
    })
    const history = within(
      await screen.findByRole('complementary', { name: 'Conversations' })
    )
    const open = await history.findByRole('button', { name: /^Earlier/ })
    const trash = history.getByRole('button', {
      name: 'Delete conversation: Earlier',
    })
    await vi.waitFor(() => expect(open).toBeEnabled())
    if (operation === 'open') {
      await user.click(open)
      expect(trash).toBeDisabled()
      await act(async () => release())
      await screen.findByText('Earlier question')
      expect(trash).toBeEnabled()
      expect(remove).not.toHaveBeenCalled()
    } else {
      await user.click(trash)
      const dialog = within(await screen.findByRole('alertdialog'))
      await user.click(dialog.getByRole('button', { name: 'Delete' }))
      expect(open).toBeDisabled()
      expect(
        screen.getByRole('textbox', { name: 'Ask anything' })
      ).toBeEnabled()
      await act(async () => release())
      await vi.waitFor(() => expect(open).not.toBeInTheDocument())
      expect(screen.queryByText('Earlier question')).not.toBeInTheDocument()
    }
  }
)

test.each(['delete', 'edit', 'charge', 'model'])(
  'an image request keeps the submitted model and current history after a %s change',
  async (change) => {
    const user = userEvent.setup()
    let receiveCharge!: (quota: number) => void
    const charge = new Promise<number>((resolve) => {
      receiveCharge = resolve
    })
    await renderChat({
      role: ROLE.USER,
      models: ['gpt-a', 'gpt-b'],
      savedChat: true,
      charge: change === 'charge' ? charge : undefined,
    })
    vi.spyOn(api, 'put').mockResolvedValue({
      data: { success: true, data: { id: 8, revision: 2, title: 'Earlier' } },
    })
    const earlier = await screen.findByRole('button', { name: /^Earlier/ })
    await vi.waitFor(() => expect(earlier).toBeEnabled())
    await user.click(earlier)
    await screen.findByText('Earlier question')
    const image = new File(['x'], 'image.png', { type: 'image/png' })
    let finishRead!: (file: Blob) => void
    const content = new Promise<Blob>((resolve) => {
      finishRead = resolve
    })
    const read = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      blob: () => content,
    } as Response)
    await user.upload(screen.getByTitle('Upload files'), image)
    await user.type(
      screen.getByRole('textbox', { name: 'Ask anything' }),
      'Next'
    )
    await user.keyboard('{Enter}')
    expect(read).toHaveBeenCalled()
    expect(SSE).not.toHaveBeenCalled()
    const log = within(screen.getByRole('log'))
    if (change === 'delete') {
      await user.click(log.getAllByRole('button', { name: 'Delete' })[0])
      expect(log.queryByText('Earlier question')).not.toBeInTheDocument()
    } else if (change === 'edit') {
      await user.click(log.getAllByRole('button', { name: 'Edit' })[0])
      const editor = log.getByRole('textbox', { name: 'Edit' })
      await user.click(within(editor).getByRole('textbox'))
      await user.keyboard('{Control>}a{/Control}')
      await user.paste('Revised')
      await vi.waitFor(() =>
        expect(log.getByRole('button', { name: 'Save' })).toBeEnabled()
      )
      await user.click(log.getByRole('button', { name: 'Save' }))
      await log.findByText('Revised')
    } else if (change === 'model') {
      const selector = screen.getAllByRole('combobox', {
        name: 'Select model',
      })[0]
      expect(selector).toHaveTextContent('gpt-a')
      expect(selector).not.toHaveTextContent(/default|Main group/)
      await user.click(selector)
      expect(screen.queryByText('Model Group')).not.toBeInTheDocument()
      await user.click(await screen.findByRole('option', { name: /gpt-b/ }))
      expect(selector).toHaveTextContent('gpt-b')
    } else {
      await act(async () => receiveCharge(5000))
      await log.findByText(/^Cost:/)
    }
    await act(async () => finishRead(image))
    await vi.waitFor(() => expect(SSE).toHaveBeenCalledOnce())
    const request = vi.mocked(SSE).mock.calls[0][1] as { payload: string }
    const { model, messages } = JSON.parse(request.payload)
    expect(model).toBe('gpt-a')
    expect(messages.at(-1).content).toContainEqual({
      type: 'text',
      text: 'Next',
    })
    if (change === 'charge') {
      expect(log.getByText(/^Cost:/)).toBeVisible()
    } else if (change !== 'model') {
      expect(request.payload).not.toContain('Earlier question')
      expect(messages[0].content).toBe(
        change === 'edit' ? 'Revised' : 'Earlier answer'
      )
      expect(log.queryByText('Earlier question')).not.toBeInTheDocument()
    }
  }
)

test.each(['Other', 'New chat', 'Edit', 'Channels', 'Regenerate'])(
  'a changed message waits for Stay or Leave before %s',
  async (action) => {
    const user = userEvent.setup()
    await renderChat({
      role: ROLE.USER,
      models: ['gpt-a'],
      savedChat: true,
      secondChat: true,
    })
    const history = within(
      await screen.findByRole('complementary', { name: 'Conversations' })
    )
    const earlier = await history.findByRole('button', { name: /^Earlier/ })
    await vi.waitFor(() => expect(earlier).toBeEnabled())
    await user.click(earlier)
    await screen.findByText('Earlier question')
    const log = within(screen.getByRole('log'))
    const editButtons = log.getAllByRole('button', { name: 'Edit' })
    await user.click(editButtons[action === 'Regenerate' ? 1 : 0])
    const editor = log.getByRole('textbox', { name: 'Edit' })
    await user.click(within(editor).getByRole('textbox'))
    await user.keyboard('{Control>}a{/Control}')
    await user.paste('Unpublished')
    await vi.waitFor(() =>
      expect(log.getByRole('button', { name: 'Save' })).toBeEnabled()
    )
    if (action === 'Other' || action === 'Regenerate') {
      vi.spyOn(api, 'put').mockResolvedValue({
        data: { success: true, data: { id: 8, revision: 2, title: 'Earlier' } },
      })
    }
    if (action === 'Other') {
      // Removing the other message leaves this edit in place.
      await user.click(log.getByRole('button', { name: 'Delete' }))
      expect(log.queryByText('Earlier answer')).not.toBeInTheDocument()
      expect(editor).toHaveTextContent('Unpublished')
    }
    const prompt = screen.getByRole('textbox', { name: 'Ask anything' })
    if (action === 'New chat' || action === 'Edit') {
      await user.type(prompt, 'Composer draft')
    }
    const request = async () => {
      if (action === 'Channels') {
        await user.click(screen.getByRole('link', { name: 'Channels' }))
      } else {
        const target =
          action === 'Edit' || action === 'Regenerate'
            ? log.getByRole('button', { name: action })
            : history.getByRole('button', { name: new RegExp(`^${action}`) })
        await user.click(target)
      }
    }
    await request()
    await user.click(await screen.findByRole('button', { name: 'Stay' }))
    expect(SSE).not.toHaveBeenCalled()
    if (action === 'Regenerate') expect(api.put).not.toHaveBeenCalled()
    expect(editor).toHaveTextContent('Unpublished')
    await vi.waitFor(() =>
      expect(within(editor).getByRole('textbox')).toHaveFocus()
    )
    if (action === 'New chat' || action === 'Edit') {
      expect(prompt).toHaveValue('Composer draft')
    }
    await request()
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: action === 'Regenerate' ? 'Regenerate' : 'Leave',
      })
    )
    await vi.waitFor(() => expect(editor).not.toBeInTheDocument())
    if (action === 'Regenerate') {
      await vi.waitFor(() => expect(SSE).toHaveBeenCalledTimes(1))
      expect(api.put).toHaveBeenCalledExactlyOnceWith(
        '/api/playground/conversations/17',
        expect.objectContaining({ revision: 1, title: 'Earlier question' }),
        expect.anything()
      )
      expect(log.getByText('Earlier question')).toBeInTheDocument()
      expect(log.queryByText('Unpublished')).not.toBeInTheDocument()
      return
    }
    if (action === 'Edit') {
      expect(log.getByRole('textbox', { name: 'Edit' })).toHaveTextContent(
        'Earlier answer'
      )
      expect(prompt).toHaveValue('Composer draft')
    } else if (action === 'Channels') {
      expect(
        await screen.findByRole('heading', { name: 'Channels' })
      ).toBeVisible()
    } else {
      await screen.findByRole('region', { name: 'Start a new chat' })
      expect(earlier).not.toHaveAttribute('aria-current', 'true')
      expect(screen.getByRole('textbox', { name: 'Ask anything' })).toHaveValue(
        ''
      )
    }
    expect(SSE).not.toHaveBeenCalled()
  }
)

test('New chat confirms a text draft even before the first conversation is saved', async () => {
  const user = userEvent.setup()
  await renderChat({ role: ROLE.USER, models: ['gpt-a'] })
  const history = within(
    await screen.findByRole('complementary', { name: 'Conversations' })
  )
  const next = history.getByRole('button', { name: 'New chat' })
  const prompt = () => screen.getByRole('textbox', { name: 'Ask anything' })
  await vi.waitFor(() => expect(prompt()).toBeEnabled())
  await user.type(prompt(), 'unsent')
  await user.click(next)
  const confirmation = await screen.findByRole('alertdialog')
  expect(confirmation).toHaveAccessibleName('Unsent message')
  expect(confirmation).toHaveTextContent(
    'Your draft and any attachments will be lost.'
  )
  expect(confirmation).not.toHaveTextContent('Unsaved changes')
  await user.click(within(confirmation).getByRole('button', { name: 'Stay' }))
  expect(prompt()).toHaveValue('unsent')
  await user.click(next)
  await user.click(await screen.findByRole('button', { name: 'Discard draft' }))
  await vi.waitFor(() => expect(prompt()).toHaveValue(''))
  expect(SSE).not.toHaveBeenCalled()
})

test('a client whose group has no model is told to ask an administrator, with no prompts to click', async () => {
  await renderChat({ role: ROLE.USER, models: [] })

  const emptyChat = within(
    await screen.findByRole('region', { name: 'Start a new chat' })
  )
  const notice = await emptyChat.findByRole('alert')
  expect(notice).toHaveTextContent('No models available')
  expect(notice).toHaveTextContent('Ask your administrator to add one.')
  expect(
    within(notice).queryByRole('link', { name: 'Open Channels' })
  ).not.toBeInTheDocument()
  expect(
    emptyChat.queryByRole('button', { name: 'Code' })
  ).not.toBeInTheDocument()
})

test('an admin whose group has no model gets a link to the channels', async () => {
  await renderChat({ role: ROLE.ADMIN, models: [] })

  const notice = await screen.findByRole('alert')
  expect(notice).toHaveTextContent(
    'No enabled channel offers a model to the chosen group.'
  )
  expect(
    within(notice).getByRole('link', { name: 'Open Channels' })
  ).toHaveAttribute('href', '/channels')
})

test('another group is suggested only when one of them has models', async () => {
  await renderChat({
    role: ROLE.USER,
    models: [],
    otherGroups: { vip: ['gpt-b'] },
  })
  const notice = await screen.findByRole('alert')
  await vi.waitFor(() =>
    expect(notice).toHaveTextContent(
      'You can also choose another group in the model selector.'
    )
  )
  cleanup()
  vi.mocked(api.get).mockClear()

  await renderChat({ role: ROLE.USER, models: [], otherGroups: { vip: [] } })
  const emptyNotice = await screen.findByRole('alert')
  await vi.waitFor(() =>
    expect(api.get).toHaveBeenCalledWith('/api/user/models', {
      params: { group: '', for_chat: true },
    })
  )
  expect(emptyNotice).not.toHaveTextContent('another group')
})

test('without a model the whole composer is locked, so nothing looks usable', async () => {
  const { post } = await renderChat({ role: ROLE.USER, models: [] })
  await screen.findByRole('alert')
  const field = screen.getByRole('textbox', { name: 'Ask anything' })
  await vi.waitFor(() => expect(field).toBeDisabled())

  expect(screen.getByRole('button', { name: 'Attach images' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Web search' })).toBeDisabled()
  expect(
    screen.getByRole('button', { name: /^Parameters, \d+ enabled$/ })
  ).toBeDisabled()
  expect(
    screen.getByRole('button', { name: 'Expand message field' })
  ).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
  expect(screen.getByRole('combobox', { name: 'Select model' })).toBeDisabled()
  expect(SSE).not.toHaveBeenCalled()
  expect(post).not.toHaveBeenCalled()
})

test('the model selector stays open when another group has models to switch to', async () => {
  await renderChat({
    role: ROLE.USER,
    models: [],
    otherGroups: { vip: ['gpt-b'] },
  })
  const notice = await screen.findByRole('alert')
  await vi.waitFor(() =>
    expect(notice).toHaveTextContent('choose another group')
  )
  expect(screen.getByRole('textbox', { name: 'Ask anything' })).toBeDisabled()
  for (const selector of screen.getAllByRole('combobox')) {
    expect(selector).toBeEnabled()
  }
})

test('a failed group switch keeps the draft but cannot send with the previous model', async () => {
  const user = userEvent.setup()
  const notify = vi.spyOn(toast, 'error').mockReturnValue('error')
  const { redirect } = await renderChat({
    role: ROLE.USER,
    models: ['gpt-a'],
    otherGroups: { vip: ['gpt-b'] },
    failModelsFor: 'vip',
  })
  await screen.findByRole('region', { name: 'Start a new chat' })
  const [selector] = screen.getAllByRole('combobox', { name: 'Select model' })
  await vi.waitFor(() => expect(selector).toHaveTextContent('gpt-a'))
  const field = screen.getByRole('textbox', { name: 'Ask anything' })
  await user.type(field, 'My draft')
  await user.click(selector)
  await user.click(await screen.findByRole('button', { name: 'vip' }))
  await vi.waitFor(() => expect(notify).toHaveBeenCalled())

  expect(
    screen.queryByRole('option', { name: 'gpt-a' })
  ).not.toBeInTheDocument()
  await user.keyboard('{Escape}')
  expect(selector).not.toHaveTextContent('gpt-a')
  expect(redirect).not.toHaveBeenCalled()
  expect(screen.queryByText('No models available')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Code' })).toBeDisabled()
  for (const send of screen.getAllByRole('button', { name: /Send/ })) {
    expect(send).toBeDisabled()
  }
  await user.click(field)
  await user.keyboard('{Enter}')
  expect(SSE).not.toHaveBeenCalled()
  expect(field).toHaveValue('My draft')

  await user.click(selector)
  await user.click(await screen.findByRole('button', { name: 'Main group' }))
  await user.keyboard('{Escape}')
  await vi.waitFor(() => expect(selector).toHaveTextContent('gpt-a'))
  expect(screen.getByRole('button', { name: 'Code' })).toBeEnabled()
})

test.each([
  { route: 'the last one in the group', available: false, last: true },
  { route: 'gone', available: false },
  {
    route: 'removed from the channel while sending',
    available: false,
    removed: true,
  },
  {
    route: 'removed before returning to an active stream',
    available: false,
    removed: true,
    revisit: true,
  },
  { route: 'still available on another channel', available: true },
])(
  'model_not_found refreshes the group when the model is $route',
  async ({ available, last, removed, revisit }) => {
    const user = userEvent.setup()
    const options = {
      role: ROLE.USER,
      models: ['claude-opus-4-8'],
      unavailableModels: [] as string[],
    }
    const { router } = await renderChat(options)
    const prompt = await screen.findByRole('button', { name: 'Code' })
    await vi.waitFor(() => expect(prompt).toBeEnabled())
    await user.click(prompt)
    await vi.waitFor(() => expect(SSE).toHaveBeenCalledTimes(1))

    options.models = last ? [] : ['gpt-b']
    if (available) options.models.push('claude-opus-4-8')
    options.unavailableModels = available || removed ? [] : ['claude-opus-4-8']
    if (revisit) {
      await act(() => router.navigate({ to: '/channels' }))
      await act(() => router.navigate({ to: '/chat' }))
      await vi.waitFor(() =>
        expect(
          screen.getAllByRole('combobox', { name: 'Select model' })[0]
        ).not.toHaveTextContent('claude-opus-4-8')
      )
    }
    vi.mocked(api.get).mockClear()
    const error = {
      code: 'model_not_found',
      message: 'Unknown model: claude-opus-4-8',
    }
    act(() => {
      createSource.mock.results[0].value.dispatchEvent(
        new MessageEvent('error', { data: JSON.stringify({ error }) })
      )
    })
    await vi.waitFor(() =>
      expect(api.get).toHaveBeenCalledWith('/api/user/models', {
        params: { group: 'default', for_chat: true },
      })
    )
    const [selector] = screen.getAllByRole('combobox', { name: 'Select model' })
    if (available) {
      await user.click(selector)
      await screen.findByRole('option', { name: 'gpt-b' })
      await user.keyboard('{Escape}')
      expect(selector).toHaveTextContent('claude-opus-4-8')
      await user.click(screen.getByRole('button', { name: 'Retry' }))
    } else {
      const field = screen.getByRole('textbox', { name: 'Ask anything' })
      await vi.waitFor(() => expect(field).toBeEnabled())
      await user.type(field, 'My draft{Enter}')
      if (last) {
        expect(selector).toBeDisabled()
        const chat = within(screen.getByRole('log'))
        for (const name of ['Edit', 'Delete']) {
          const actions = chat.getAllByRole('button', { name })
          // Both the original prompt and the failed reply keep these actions.
          expect(actions).toHaveLength(2)
          for (const action of actions) expect(action).toBeEnabled()
        }
      }
      expect(
        screen.queryByRole('button', { name: 'Retry' })
      ).not.toBeInTheDocument()
      expect(SSE).toHaveBeenCalledTimes(1)
      expect(field).toHaveValue('My draft')
      const [send] = screen.getAllByRole('button', { name: 'Send' })
      expect(send).toBeDisabled()
      if (last) return
      await user.click(selector)
      const replacement = await screen.findByRole('option', { name: 'gpt-b' })
      expect(
        screen.queryByRole('option', { name: 'claude-opus-4-8' })
      ).not.toBeInTheDocument()
      await user.click(replacement)
      expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled()
      expect(field).toHaveValue('My draft')
      await user.click(send)
    }
    await vi.waitFor(() => expect(SSE).toHaveBeenCalledTimes(2))
    const request = vi.mocked(SSE).mock.calls[1][1] as { payload: string }
    expect(JSON.parse(request.payload)).toMatchObject({
      model: available ? 'claude-opus-4-8' : 'gpt-b',
      group: 'default',
    })
  }
)

test('a background request still requires an explicit replacement after the catalog removes its model', async () => {
  const user = userEvent.setup()
  const options = { role: ROLE.USER, models: ['gpt-a'], savedChat: true }
  const { client } = await renderChat(options)
  const history = within(
    await screen.findByRole('complementary', { name: 'Conversations' })
  )
  const field = () => screen.getByRole('textbox', { name: 'Ask anything' })
  await vi.waitFor(() => expect(field()).toBeEnabled())
  await user.type(field(), 'Question{Enter}')
  await history.findByRole('button', { name: /^Question/ })
  await user.click(history.getByRole('button', { name: /^Earlier/ }))
  await screen.findByText('Earlier answer')
  options.models = ['gpt-b']
  await act(() =>
    client.invalidateQueries({ queryKey: chatModelsKey(1, 'default') })
  )
  const [selector] = screen.getAllByRole('combobox', { name: 'Select model' })
  await vi.waitFor(() => expect(selector).not.toHaveTextContent('gpt-a'))
  await user.type(field(), 'Draft')
  expect(screen.getAllByRole('button', { name: 'Send' })[0]).toBeDisabled()
  await user.clear(field())
  const error = { code: 'model_not_found', message: 'Unknown model: gpt-a' }
  act(() => {
    createSource.mock.results[0].value.dispatchEvent(
      new MessageEvent('error', { data: JSON.stringify({ error }) })
    )
  })
  await user.click(history.getByRole('button', { name: /^Question/ }))
  await screen.findByText('Choose another model or try again later.')
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  await user.click(screen.getAllByRole('combobox', { name: 'Select model' })[0])
  await user.click(await screen.findByRole('option', { name: 'gpt-b' }))
  await user.click(await screen.findByRole('button', { name: 'Retry' }))
  expect(SSE).toHaveBeenCalledTimes(2)
  const request = vi.mocked(SSE).mock.calls[1][1] as { payload: string }
  expect(JSON.parse(request.payload).model).toBe('gpt-b')
})

test.each(['choose a replacement', 'restore the original group'])(
  'a rejected group that disappeared must wait to %s',
  async (decision) => {
    const user = userEvent.setup()
    const options = {
      role: ROLE.USER,
      models: ['backup', 'original'],
      otherGroups: { special: ['original'] } as Record<string, string[]>,
    }
    const { client } = await renderChat(options)
    const selector = () =>
      screen.getAllByRole('combobox', { name: 'Select model' })[0]
    await vi.waitFor(() => expect(selector()).toHaveTextContent('backup'))
    await user.click(selector())
    await user.click(await screen.findByRole('button', { name: 'special' }))
    await user.keyboard('{Escape}')
    await vi.waitFor(() => expect(selector()).toHaveTextContent('original'))
    await user.click(screen.getByRole('button', { name: 'Code' }))
    await vi.waitFor(() => expect(SSE).toHaveBeenCalledOnce())
    delete options.otherGroups.special
    if (decision === 'restore the original group') {
      await act(() =>
        client.invalidateQueries({ queryKey: ['playground-groups', 1] })
      )
    }
    act(() => {
      const error = { code: 'model_not_found', message: 'Unknown model' }
      createSource.mock.results[0].value.dispatchEvent(
        new MessageEvent('error', { data: JSON.stringify({ error }) })
      )
    })
    await screen.findByText('Choose another model or try again later.')
    await vi.waitFor(() => expect(selector()).toBeEnabled())
    await user.click(selector())
    await screen.findByRole('option', { name: 'backup' })
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()

    if (decision === 'choose a replacement') {
      await user.click(selector())
      await user.click(await screen.findByRole('option', { name: 'backup' }))
    } else {
      options.otherGroups.special = ['original']
      await act(() =>
        client.invalidateQueries({ queryKey: ['playground-groups', 1] })
      )
      await act(() =>
        client.invalidateQueries({ queryKey: chatModelsKey(1, 'special') })
      )
    }
    await user.click(await screen.findByRole('button', { name: 'Retry' }))
    await vi.waitFor(() => expect(SSE).toHaveBeenCalledTimes(2))
    const request = vi.mocked(SSE).mock.calls[1][1] as { payload: string }
    expect(JSON.parse(request.payload)).toMatchObject(
      decision === 'choose a replacement'
        ? { group: 'default', model: 'backup' }
        : { group: 'special', model: 'original' }
    )
  }
)

test.each([
  { model: 'replacement', selectInOtherChat: false },
  { model: 'original', selectInOtherChat: false },
  { model: 'replacement', selectInOtherChat: true },
  { model: 'original', selectInOtherChat: true },
])(
  'a different group needs confirmation in the rejected chat (model $model, picked elsewhere $selectInOtherChat)',
  async ({ model, selectInOtherChat }) => {
    const user = userEvent.setup()
    await renderChat({
      role: ROLE.USER,
      savedChat: true,
      models: ['original'],
      otherGroups: { premium: [model] },
    })
    const history = within(
      await screen.findByRole('complementary', { name: 'Conversations' })
    )
    const picker = () =>
      screen.getAllByRole('combobox', { name: 'Select model' })[0]
    await vi.waitFor(() => expect(picker()).toHaveTextContent('original'))
    await user.type(
      screen.getByRole('textbox', { name: 'Ask anything' }),
      'Question{Enter}'
    )
    const first = await history.findByRole('button', { name: /^Question/ })
    await user.click(history.getByRole('button', { name: /^Earlier/ }))
    await screen.findByText('Earlier answer')
    await user.click(picker())
    await user.click(await screen.findByRole('button', { name: 'premium' }))
    if (selectInOtherChat) {
      await user.click(await screen.findByRole('option', { name: model }))
    } else {
      await user.keyboard('{Escape}')
    }
    await vi.waitFor(() => expect(picker()).toHaveTextContent('premium'))
    await vi.waitFor(() => expect(picker()).toHaveTextContent(model))

    act(() => {
      const error = { code: 'model_not_found', message: 'Unknown model' }
      createSource.mock.results[0].value.dispatchEvent(
        new MessageEvent('error', { data: JSON.stringify({ error }) })
      )
    })
    expect(picker()).toHaveTextContent(model)
    await user.click(first)
    await screen.findByText('Choose another model or try again later.')
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
    expect(SSE).toHaveBeenCalledOnce()
    await user.click(picker())
    await user.click(await screen.findByRole('option', { name: model }))
    await user.click(await screen.findByRole('button', { name: 'Retry' }))
    await vi.waitFor(() => expect(SSE).toHaveBeenCalledTimes(2))
    const request = vi.mocked(SSE).mock.calls[1][1] as { payload: string }
    expect(JSON.parse(request.payload)).toMatchObject({
      group: 'premium',
      model,
    })
  }
)

test('a group named any-group cannot use the combined list of models', async () => {
  const user = userEvent.setup()
  await renderChat({
    role: ROLE.USER,
    models: [],
    otherGroups: { 'any-group': [], vip: ['gpt-b'] },
  })
  await screen.findByText(/choose another group/)
  const [selector] = screen.getAllByRole('combobox', { name: 'Select model' })
  await user.click(selector)
  await user.click(await screen.findByRole('button', { name: 'any-group' }))
  await vi.waitFor(() =>
    expect(api.get).toHaveBeenCalledWith('/api/user/models', {
      params: { group: 'any-group', for_chat: true },
    })
  )
  await user.keyboard('{Escape}')
  await vi.waitFor(() => expect(selector).toBeEnabled())
  expect(selector).not.toHaveTextContent('gpt-b')
  expect(screen.getByRole('textbox', { name: 'Ask anything' })).toBeDisabled()
})

test('a failed check for other models still lets the user try another group', async () => {
  const user = userEvent.setup()
  const { redirect } = await renderChat({
    role: ROLE.USER,
    models: [],
    otherGroups: { vip: ['gpt-b'] },
    failModelsFor: '',
  })
  const notice = await screen.findByRole('alert')
  const [selector] = screen.getAllByRole('combobox', { name: 'Select model' })
  await vi.waitFor(() => expect(selector).toBeEnabled())
  expect(notice).not.toHaveTextContent('choose another group')
  expect(redirect).not.toHaveBeenCalled()
  await user.click(selector)
  await user.click(await screen.findByRole('button', { name: 'vip' }))
  await user.keyboard('{Escape}')
  await vi.waitFor(() => expect(selector).toHaveTextContent('gpt-b'))
  expect(screen.getByRole('textbox', { name: 'Ask anything' })).toBeEnabled()
})

test('a starter prompt sends once the group has a model', async () => {
  const user = userEvent.setup()
  await renderChat({ role: ROLE.USER, models: ['gpt-a'] })

  const prompt = await screen.findByRole('button', { name: 'Code' })
  await vi.waitFor(() => expect(prompt).toBeEnabled())
  await user.click(prompt)

  expect(screen.queryByText('No models available')).not.toBeInTheDocument()
  expect(
    screen.queryByRole('region', { name: 'Start a new chat' })
  ).not.toBeInTheDocument()
  await vi.waitFor(() => expect(SSE).toHaveBeenCalledTimes(1))
  const request = vi.mocked(SSE).mock.calls[0][1] as { payload: string }
  expect(JSON.parse(request.payload)).toMatchObject({ model: 'gpt-a' })
})

function writeAnswer(source: EventTarget, content: string, done = false) {
  const data = JSON.stringify({ choices: [{ delta: { content } }] })
  source.dispatchEvent(new MessageEvent('message', { data }))
  if (done) {
    source.dispatchEvent(new MessageEvent('message', { data: '[DONE]' }))
  }
}

test('opening another conversation keeps both replies live and Stop affects only the visible one', async () => {
  const user = userEvent.setup()
  const options = {
    role: ROLE.USER,
    models: ['gpt-a'],
    savedChat: true,
    otherGroups: { vip: ['gpt-vip'] },
  }
  const { put, post, client } = await renderChat(options)
  put.mockImplementation(async (url, input) => {
    const id = Number(url.split('/').at(-1))
    const { revision, title } = input as { revision: number; title: string }
    return {
      data: { success: true, data: { id, title, revision: revision + 1 } },
    }
  })
  const history = within(
    await screen.findByRole('complementary', { name: 'Conversations' })
  )
  const prompt = () => screen.getByRole('textbox', { name: 'Ask anything' })
  await vi.waitFor(() => expect(prompt()).toBeEnabled())
  await user.type(prompt(), 'Question{Enter}')
  const first = await history.findByRole('button', { name: /^Question/ })
  const earlier = history.getByRole('button', { name: /^Earlier/ })
  expect(earlier).toBeEnabled()
  await user.click(earlier)
  await screen.findByText('Earlier answer')
  expect(prompt()).toBeEnabled()
  expect(
    history.queryByRole('button', { name: 'Delete conversation: Question' })
  ).toBeNull()
  expect(
    history.getByRole('button', { name: 'Stop response in Question' })
  ).toBeEnabled()
  await user.type(prompt(), 'Another{Enter}')
  await vi.waitFor(() => expect(SSE).toHaveBeenCalledTimes(2))
  const [a, b] = createSource.mock.results.map((result) => result.value)
  act(() => {
    writeAnswer(a, 'First part')
    writeAnswer(b, 'Other part')
  })
  const log = () => screen.getByRole('log')
  await vi.waitFor(() => expect(log()).toHaveTextContent('Other part'))
  expect(log()).not.toHaveTextContent('First part')
  await user.click(first)
  await vi.waitFor(() => expect(log()).toHaveTextContent('First part'))
  expect(log()).not.toHaveTextContent('Other part')
  await user.click(screen.getAllByRole('button', { name: 'Stop' })[0])
  expect(a.close).toHaveBeenCalledOnce()
  expect(b.close).not.toHaveBeenCalled()
  await user.click(history.getByRole('button', { name: 'New chat' }))
  await vi.waitFor(() => expect(prompt()).toBeEnabled())
  await user.type(prompt(), 'Unsent draft')
  // Stopping the first of two requests for the same model must not release
  // the second one's selection. A different group can use its own fallback.
  options.models = ['gpt-b']
  await act(() =>
    client.invalidateQueries({ queryKey: chatModelsKey(1, 'default') })
  )
  const [selector] = screen.getAllByRole('combobox', { name: 'Select model' })
  await vi.waitFor(() => expect(selector).not.toHaveTextContent('gpt-a'))
  expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
  await user.click(selector)
  await user.click(await screen.findByRole('button', { name: 'vip' }))
  await user.keyboard('{Escape}')
  await vi.waitFor(() => expect(selector).toHaveTextContent('gpt-vip'))
  expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled()
  act(() => writeAnswer(b, ' completed', true))
  await vi.waitFor(() =>
    expect(put).toHaveBeenCalledWith(
      '/api/playground/conversations/8',
      expect.objectContaining({
        messages: expect.arrayContaining([
          expect.objectContaining({
            status: 'complete',
            versions: [
              expect.objectContaining({ content: 'Other part completed' }),
            ],
          }),
        ]),
      }),
      expect.anything()
    )
  )
  expect(prompt()).toHaveValue('Unsent draft')
  expect(loadActiveConversationId()).toBeNull()
  expect(SSE).toHaveBeenCalledTimes(2)
  expect(post).toHaveBeenCalledOnce()
})

test('a failed first save cannot strand a live reply in another chat', async () => {
  const user = userEvent.setup()
  const { put, post } = await renderChat({
    role: ROLE.USER,
    models: ['gpt-a'],
    savedChat: true,
  })
  const history = within(
    await screen.findByRole('complementary', { name: 'Conversations' })
  )
  const prompt = () => screen.getByRole('textbox', { name: 'Ask anything' })
  await vi.waitFor(() => expect(prompt()).toBeEnabled())
  await user.type(prompt(), 'Question{Enter}')
  await history.findByRole('button', { name: /^Question/ })
  await user.click(history.getByRole('button', { name: 'New chat' }))
  post.mockRejectedValue({
    response: { status: 409, data: { code: 'PLAYGROUND_CONVERSATION_LIMIT' } },
  })
  await user.type(prompt(), 'Another{Enter}')
  await screen.findByText('This conversation is not saved.')
  await vi.waitFor(() => expect(SSE).toHaveBeenCalledTimes(2))
  const [a, b] = createSource.mock.results.map((result) => result.value)
  expect(history.getByRole('button', { name: /^Question/ })).toBeDisabled()
  const stop = history.getByRole('button', {
    name: 'Stop response in Question',
  })
  act(() => writeAnswer(a, 'A partial'))
  const row = stop.closest('li')
  await user.click(stop)
  expect(row).toHaveFocus()
  expect(a.close).toHaveBeenCalledOnce()
  expect(b.close).not.toHaveBeenCalled()
  act(() => {
    writeAnswer(a, ' ignored', true)
    writeAnswer(b, 'B retained', true)
  })
  await vi.waitFor(() =>
    expect(put).toHaveBeenCalledWith(
      '/api/playground/conversations/17',
      expect.objectContaining({
        messages: expect.arrayContaining([
          expect.objectContaining({
            stoppedByUser: true,
            versions: [expect.objectContaining({ content: 'A partial' })],
          }),
        ]),
      }),
      expect.anything()
    )
  )
  const log = screen.getByRole('log')
  expect(log).toHaveTextContent('B retained')
  expect(log).not.toHaveTextContent('A partial')
  expect(loadActiveConversationId()).toBeNull()
  expect(screen.getByText('This conversation is not saved.')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled()
})

async function startConflictingReplies(status: number, code: string) {
  const user = userEvent.setup()
  const { put } = await renderChat({
    role: ROLE.USER,
    models: ['gpt-a'],
    savedChat: true,
    secondChat: true,
  })
  put.mockImplementation(async (url, input) => {
    if (url.endsWith('/8')) throw { response: { status, data: { code } } }
    const { revision, title } = input as { revision: number; title: string }
    return {
      data: {
        success: true,
        data: { id: 17, title, revision: revision + 1 },
      },
    }
  })
  const history = within(
    await screen.findByRole('complementary', { name: 'Conversations' })
  )
  const prompt = () => screen.getByRole('textbox', { name: 'Ask anything' })
  await vi.waitFor(() => expect(prompt()).toBeEnabled())
  await user.type(prompt(), 'Question{Enter}')
  const first = await history.findByRole('button', { name: /^Question/ })
  await user.click(history.getByRole('button', { name: /^Earlier/ }))
  await screen.findByText('Earlier answer')
  await user.type(
    screen.getByRole('textbox', { name: 'Ask anything' }),
    'Second{Enter}'
  )
  await screen.findByText('This conversation is not saved.')
  await vi.waitFor(() => expect(createSource).toHaveBeenCalledTimes(2))
  const [a, b] = createSource.mock.results.map((result) => result.value)
  return { user, history, prompt, first, a, b }
}

test.each([
  [409, 'PLAYGROUND_CONVERSATION_STALE'],
  [404, 'PLAYGROUND_CONVERSATION_NOT_FOUND'],
] as const)(
  'a %i save conflict permits returning to a live reply',
  async (status, code) => {
    const { user, history, first, a, b } = await startConflictingReplies(
      status,
      code
    )
    expect(history.getByRole('button', { name: 'New chat' })).toBeDisabled()
    expect(history.getByRole('button', { name: /^Other/ })).toBeDisabled()
    expect(first).toBeEnabled()
    act(() => writeAnswer(a, 'A partial'))
    await user.click(first)
    await vi.waitFor(() =>
      expect(screen.getByRole('log')).toHaveTextContent('A partial')
    )
    await user.click(screen.getAllByRole('button', { name: 'Stop' })[0])
    expect(a.close).toHaveBeenCalledOnce()
    expect(b.close).not.toHaveBeenCalled()
    expect(
      history.queryByRole('button', { name: 'Delete conversation: Earlier' })
    ).toBeNull()
    expect(
      history.getByRole('button', { name: 'Stop response in Earlier' })
    ).toBeEnabled()
    act(() => writeAnswer(b, 'B retained', true))
    await user.click(history.getByRole('button', { name: /^Earlier/ }))
    await vi.waitFor(() =>
      expect(screen.getByRole('log')).toHaveTextContent('B retained')
    )
    expect(
      screen.getByRole('button', { name: 'Save as a new conversation' })
    ).toBeEnabled()
    expect(
      history.getByRole('button', { name: 'Delete conversation: Earlier' })
    ).toBeDisabled()
    expect(history.getByRole('button', { name: /^Question/ })).toBeDisabled()
    expect(
      vi.mocked(api.get).mock.calls.filter(([url]) => url.endsWith('/8'))
    ).toHaveLength(1)
    expect(
      vi.mocked(api.get).mock.calls.filter(([url]) => url.endsWith('/17'))
    ).toHaveLength(0)
  }
)

test('a finished background reply cannot replace a conflicted chat during draft confirmation', async () => {
  const { user, history, prompt, first, a, b } = await startConflictingReplies(
    409,
    'PLAYGROUND_CONVERSATION_STALE'
  )
  act(() => writeAnswer(b, 'Keep local answer', true))
  await vi.waitFor(() => expect(prompt()).toBeEnabled())
  await user.type(prompt(), 'Keep my draft')
  await user.click(first)
  const discard = await screen.findByRole('button', { name: 'Discard draft' })
  expect(discard).toBeEnabled()
  act(() => writeAnswer(a, 'A done', true))
  await vi.waitFor(() => expect(discard).toBeDisabled())
  await user.click(screen.getByRole('button', { name: 'Stay' }))
  expect(prompt()).toHaveValue('Keep my draft')
  expect(screen.getByRole('log')).toHaveTextContent('Keep local answer')
  expect(history.getByRole('button', { name: /^Question/ })).toBeDisabled()
  expect(loadActiveConversationId()).toBe(8)
  expect(
    vi.mocked(api.get).mock.calls.filter(([url]) => url.endsWith('/17'))
  ).toHaveLength(0)
})

async function startBackgroundReply(charge?: Promise<number>) {
  const user = userEvent.setup()
  const chat = await renderChat({ role: ROLE.USER, models: ['gpt-a'], charge })
  const history = within(
    await screen.findByRole('complementary', { name: 'Conversations' })
  )
  const prompt = () => screen.getByRole('textbox', { name: 'Ask anything' })
  await vi.waitFor(() => expect(prompt()).toBeEnabled())
  await user.type(prompt(), 'Question{Enter}')
  await history.findByRole('button', { name: /^Question/ })
  const source = createSource.mock.results[0].value
  await user.click(history.getByRole('button', { name: 'New chat' }))
  await vi.waitFor(() => expect(prompt()).toBeEnabled())
  return { ...chat, user, history, source, prompt }
}

test('a background reply deleted elsewhere stays available to save as a new chat after list refresh', async () => {
  const { user, history, source, put, post, client, router } =
    await startBackgroundReply()
  const canUnload = () =>
    window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
  expect(canUnload()).toBe(true)
  put.mockRejectedValue({
    response: {
      status: 404,
      data: { code: 'PLAYGROUND_CONVERSATION_NOT_FOUND' },
    },
  })
  act(() => writeAnswer(source, 'Keep this local answer', true))
  await history.findByText('Unsaved changes')
  await user.click(screen.getByRole('link', { name: 'Channels' }))
  await screen.findByRole('heading', { name: 'Channels' })
  expect(canUnload()).toBe(false)
  await act(() => router.navigate({ to: '/chat' }))
  await act(() =>
    client.invalidateQueries({ queryKey: savedConversationsQueryKey(1) })
  )
  const list = within(
    screen.getByRole('complementary', { name: 'Conversations' })
  )
  await user.click(list.getByRole('button', { name: /^Question/ }))
  expect(await screen.findByText('Keep this local answer')).toBeVisible()
  post.mockResolvedValueOnce({
    data: { success: true, data: { id: 21, revision: 1, title: 'Question' } },
  })
  await user.click(
    screen.getByRole('button', { name: 'Save as a new conversation' })
  )
  await vi.waitFor(() => expect(loadActiveConversationId()).toBe(21))
  expect(canUnload()).toBe(true)
  expect(post.mock.lastCall?.[1]).toMatchObject({
    messages: [
      { from: 'user' },
      { versions: [{ content: 'Keep this local answer' }] },
    ],
  })
  expect(SSE).toHaveBeenCalledOnce()
})

test.each(['before', 'after'])(
  'a charge recovered from history %s switching survives resuming and saving a live chat',
  async (timing) => {
    const user = userEvent.setup()
    let recover!: (quota: number) => void
    const charge = new Promise<number>((resolve) => {
      recover = resolve
    })
    const { put } = await renderChat({
      role: ROLE.USER,
      models: ['gpt-a'],
      savedChat: true,
      secondChat: true,
      charge,
    })
    put.mockImplementation(async (url, input) => {
      const { revision, title } = input as { revision: number; title: string }
      return {
        data: {
          success: true,
          data: {
            id: Number(url.split('/').at(-1)),
            revision: revision + 1,
            title,
          },
        },
      }
    })
    const history = within(
      await screen.findByRole('complementary', { name: 'Conversations' })
    )
    await user.click(await history.findByRole('button', { name: /^Earlier/ }))
    await screen.findByText('Earlier answer')
    await user.type(
      screen.getByRole('textbox', { name: 'Ask anything' }),
      'Follow-up{Enter}'
    )
    await vi.waitFor(() => expect(createSource).toHaveBeenCalledOnce())
    if (timing === 'before') {
      await act(async () => recover(5000))
      expect(await screen.findByText(/^Cost:/)).toBeVisible()
    }
    await user.click(history.getByRole('button', { name: /^Other/ }))
    await vi.waitFor(() => expect(loadActiveConversationId()).toBe(9))
    if (timing === 'after') await act(async () => recover(5000))
    expect(screen.queryByText(/^Cost:/)).toBeNull()
    await user.click(history.getByRole('button', { name: /^Earlier/ }))
    await screen.findByText('Follow-up')
    expect(screen.queryByText(/^Cost:/)).toBeVisible()
    const source = createSource.mock.results[0].value
    act(() => writeAnswer(source, 'New answer', true))
    await vi.waitFor(() =>
      expect(put.mock.lastCall).toMatchObject([
        '/api/playground/conversations/8',
        {
          messages: [
            { versions: [{ content: 'Earlier question' }] },
            { requestId: 'req-8', quota: 5000 },
            { versions: [{ content: 'Follow-up' }] },
            { versions: [{ content: 'New answer' }] },
          ],
        },
        expect.anything(),
      ])
    )
  }
)

test('a delayed charge reaches the saved background reply without changing the open draft', async () => {
  let resolve!: (value: number) => void
  const promise = new Promise<number>((done) => {
    resolve = done
  })
  const { user, source, prompt, stored } = await startBackgroundReply(promise)
  await user.type(prompt(), 'Still typing')
  act(() => {
    source.dispatchEvent(
      Object.assign(new Event('open'), {
        headers: { 'x-oneapi-request-id': ['finished-later'] },
      })
    )
    writeAnswer(source, 'Background reply', true)
  })
  await vi.waitFor(() =>
    expect(stored.messages[1]?.versions[0].content).toBe('Background reply')
  )
  await act(async () => resolve(73))
  await vi.waitFor(() => expect(stored.messages[1]?.quota).toBe(73))
  expect(prompt()).toHaveValue('Still typing')
  expect(loadActiveConversationId()).toBeNull()
})

test.each(['during switch', 'after reopening'])(
  'the saved answer gets its delayed cost when it finishes %s',
  async (timing) => {
    let finishOpen!: () => void
    let finishCharge!: (amount: number) => void
    const delayOpen = new Promise<void>((done) => {
      finishOpen = done
    })
    const charge = new Promise<number>((done) => {
      finishCharge = done
    })
    const user = userEvent.setup()
    const { stored } = await renderChat({
      role: ROLE.USER,
      models: ['gpt-a'],
      savedChat: true,
      delayOpen,
      charge,
    })
    const history = within(
      await screen.findByRole('complementary', { name: 'Conversations' })
    )
    const prompt = () => screen.getByRole('textbox', { name: 'Ask anything' })
    await vi.waitFor(() => expect(prompt()).toBeEnabled())
    await user.type(prompt(), 'Question{Enter}')
    await history.findByRole('button', { name: /^Question/ })
    const source = createSource.mock.results[0].value
    await user.click(history.getByRole('button', { name: /^Earlier/ }))
    await vi.waitFor(() =>
      expect(api.get).toHaveBeenCalledWith(
        '/api/playground/conversations/8',
        expect.anything()
      )
    )
    if (timing === 'after reopening') {
      await act(async () => finishOpen())
      await screen.findByText('Earlier question')
    }
    act(() => {
      source.dispatchEvent(
        Object.assign(new Event('open'), {
          headers: { 'x-oneapi-request-id': ['late-cost'] },
        })
      )
      writeAnswer(source, 'Original answer', true)
    })
    await vi.waitFor(() =>
      expect(stored.messages[1]?.versions[0].content).toBe('Original answer')
    )
    if (timing === 'during switch') {
      await act(async () => finishOpen())
      await screen.findByText('Earlier question')
    } else {
      await user.click(history.getByRole('button', { name: /^Question/ }))
      await screen.findByText('Original answer')
      await user.click(screen.getByRole('link', { name: 'Channels' }))
      await screen.findByRole('heading', { name: 'Channels' })
    }
    await act(async () => finishCharge(83))
    await vi.waitFor(() => expect(stored.messages[1]?.quota).toBe(83))
    expect(stored.messages[1]?.requestId).toBe('late-cost')
    expect(SSE).toHaveBeenCalledOnce()
  }
)

test('chat finishes and saves its stream on another route', async () => {
  const user = userEvent.setup()
  const { router, post, put, stored } = await renderChat({
    role: ROLE.USER,
    models: ['gpt-a'],
    initialPath: '/channels',
  })
  expect(api.get).not.toHaveBeenCalled()
  const saved = { id: 17, revision: 1, title: 'Question' }
  post.mockResolvedValue({ data: { success: true, data: saved } })
  await act(() => router.navigate({ to: '/chat' }))
  const prompt = await screen.findByRole('button', { name: 'Code' })
  await vi.waitFor(() => expect(prompt).toBeEnabled())
  await user.click(prompt)
  await vi.waitFor(() => expect(SSE).toHaveBeenCalledTimes(1))
  const source = createSource.mock.results[0].value
  const onMessage = (data: string) =>
    source.dispatchEvent(new MessageEvent('message', { data }))
  await user.click(screen.getByRole('link', { name: 'Channels' }))
  await screen.findByRole('heading', { name: 'Channels' })
  expect(source.close).not.toHaveBeenCalled()
  act(() => {
    onMessage(
      JSON.stringify({
        choices: [{ delta: { content: 'Finished elsewhere' } }],
      })
    )
    onMessage('[DONE]')
  })
  await vi.waitFor(() =>
    expect(put.mock.calls.at(-1)?.[1]).toMatchObject({
      messages: expect.arrayContaining([
        expect.objectContaining({
          status: 'complete',
          versions: expect.arrayContaining([
            expect.objectContaining({ content: 'Finished elsewhere' }),
          ]),
        }),
      ]),
    })
  )
  stored.messages.push({
    ...stored.messages[0],
    key: 'other-tab',
    versions: [{ id: 'later', content: 'Added in another tab' }],
  })
  stored.revision++
  await act(() => router.navigate({ to: '/chat' }))
  await screen.findByText('Finished elsewhere')
  await screen.findByText('Added in another tab')
  expect(SSE).toHaveBeenCalledTimes(1)
  expect(post.mock.calls.map(([url]) => url)).toEqual([
    '/api/playground/conversations',
  ])
})

test('an administrator can check the rejected ID after a non-streaming failure', async () => {
  const user = userEvent.setup()
  const name = 'claude-opus-4-8'
  const options = {
    role: ROLE.ADMIN,
    models: [name],
    unavailableModels: [] as string[],
    stream: false,
  }
  const { post } = await renderChat(options)
  post.mockImplementation(async (url) => {
    if (url === '/pg/chat/completions') {
      options.models = ['another-model']
      options.unavailableModels = [name]
      const error = {
        code: 'model_not_found',
        message: `Unknown model: ${name}`,
      }
      throw Object.assign(new Error(error.message), {
        response: { data: { error } },
      })
    }
    return {
      data: { success: true, data: { id: 17, revision: 1, title: 'Question' } },
    }
  })
  const prompt = await screen.findByRole('button', { name: 'Code' })
  await vi.waitFor(() => expect(prompt).toBeEnabled())
  await user.click(prompt)
  const alert = await screen.findByRole('alert')
  expect(alert).toHaveTextContent(name)
  await user.click(screen.getByRole('button', { name: 'Details' }))
  expect(
    await screen.findByRole('link', { name: 'Open Channels' })
  ).toHaveAttribute('href', `/channels?model=${name}`)
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  expect(SSE).not.toHaveBeenCalled()
})

test('the picker refreshes after a catalog check even on an immediate return to chat', async () => {
  const options = {
    role: ROLE.ADMIN,
    models: ['old-id'],
    unavailableModels: [] as string[],
  }
  const { router } = await renderChat(options)
  const selector = () =>
    screen.getAllByRole('combobox', { name: 'Select model' })[0]
  await vi.waitFor(() => expect(selector()).toHaveTextContent('old-id'))
  await act(() => router.navigate({ to: '/channels' }))
  options.models = ['active-id']
  options.unavailableModels = ['old-id']
  await act(() => router.navigate({ to: '/chat' }))
  await vi.waitFor(() => expect(selector()).toHaveTextContent('Select model'))
  expect(selector()).not.toHaveTextContent('old-id')
  expect(SSE).not.toHaveBeenCalled()
})

test.each(['finish', 'stop', 'switch account', 'save conflict'])(
  'a non-streaming request survives navigation until %s',
  async (end) => {
    const user = userEvent.setup()
    const { router, post, put } = await renderChat({
      role: ROLE.USER,
      models: ['gpt-a'],
      stream: false,
    })
    let finish!: () => void
    let signal: AbortSignal | undefined
    const saved = { id: 17, revision: 1, title: 'Question' }
    post.mockImplementation(async (url, _, config) => {
      if (url === '/pg/chat/completions') {
        signal = config?.signal as AbortSignal
        await new Promise<void>((resolve) => {
          finish = resolve
        })
        return {
          data: {
            choices: [
              { message: { role: 'assistant', content: 'Final answer' } },
            ],
          },
        }
      }
      return { data: { success: true, data: saved } }
    })
    let rejectSave!: (error: unknown) => void
    if (end === 'save conflict') {
      put.mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            rejectSave = reject
          })
      )
    }
    const prompt = await screen.findByRole('button', { name: 'Code' })
    await vi.waitFor(() => expect(prompt).toBeEnabled())
    await user.click(prompt)
    await vi.waitFor(() => expect(signal?.aborted).toBe(false))
    if (end === 'save conflict') {
      await vi.waitFor(() =>
        expect(post).toHaveBeenCalledWith(
          '/api/playground/conversations',
          expect.anything(),
          expect.anything()
        )
      )
      await act(async () => finish())
      await screen.findByText('Final answer')
      await vi.waitFor(() => expect(put).toHaveBeenCalled())
    }
    await user.click(screen.getByRole('link', { name: 'Channels' }))
    await screen.findByRole('heading', { name: 'Channels' })
    if (end !== 'save conflict') expect(signal?.aborted).toBe(false)
    if (end === 'save conflict') {
      await act(async () =>
        rejectSave({
          response: {
            status: 409,
            data: { code: 'PLAYGROUND_CONVERSATION_STALE' },
          },
        })
      )
      await act(() => router.navigate({ to: '/chat' }))
      await screen.findByText('Final answer')
      expect(
        await screen.findByRole('button', {
          name: 'Save as a new conversation',
        })
      ).toBeEnabled()
    } else if (end === 'switch account') {
      act(() =>
        useAuthStore
          .getState()
          .auth.setUser({ id: 2, username: 'bob', role: ROLE.USER })
      )
      expect(signal?.aborted).toBe(true)
      await act(async () => finish())
      expect(put).not.toHaveBeenCalled()
      await act(() => router.navigate({ to: '/chat' }))
      await screen.findByRole('button', { name: 'Code' })
      expect(screen.queryByText('Final answer')).not.toBeInTheDocument()
    } else if (end === 'stop') {
      await act(() => router.navigate({ to: '/chat' }))
      const [stop] = await screen.findAllByRole('button', { name: 'Stop' })
      await user.click(stop)
      expect(signal?.aborted).toBe(true)
      await act(async () => finish())
      expect(screen.queryByText('Final answer')).not.toBeInTheDocument()
    } else {
      await act(async () => finish())
      await vi.waitFor(() =>
        expect(put.mock.calls.at(-1)?.[1]).toMatchObject({
          messages: expect.arrayContaining([
            expect.objectContaining({
              status: 'complete',
              versions: expect.arrayContaining([
                expect.objectContaining({ content: 'Final answer' }),
              ]),
            }),
          ]),
        })
      )
      await act(() => router.navigate({ to: '/chat' }))
      await screen.findByText('Final answer')
    }
    expect(post.mock.calls.map(([url]) => url).sort()).toEqual([
      '/api/playground/conversations',
      '/pg/chat/completions',
    ])
  }
)

test.each([false, true])(
  'returning to an idle chat opens the current server revision (background reply: %s)',
  async (backgroundReply) => {
    const user = userEvent.setup()
    let answer = 'First revision'
    const { router, stored } = await renderChat({
      role: ROLE.USER,
      models: ['gpt-a'],
      savedChat: true,
      savedAnswer: () => answer,
    })
    const history = within(
      await screen.findByRole('complementary', { name: 'Conversations' })
    )
    const open = await history.findByRole('button', { name: /^Earlier/ })
    await vi.waitFor(() => expect(open).toBeEnabled())
    if (backgroundReply) {
      const field = screen.getByRole('textbox', { name: 'Ask anything' })
      await user.type(field, 'Question{Enter}')
      await history.findByRole('button', { name: /^Question/ })
    }
    await user.click(open)
    await screen.findByText('First revision')
    await user.click(screen.getByRole('link', { name: 'Channels' }))
    answer = 'Edited elsewhere'
    await act(() => router.navigate({ to: '/chat' }))
    await screen.findByText('Edited elsewhere')
    expect(screen.queryByText('First revision')).not.toBeInTheDocument()
    expect(SSE).toHaveBeenCalledTimes(backgroundReply ? 1 : 0)
    if (backgroundReply) {
      const source = createSource.mock.results[0].value
      act(() => writeAnswer(source, 'Background answer', true))
      await vi.waitFor(() =>
        expect(stored.messages[1]?.versions[0].content).toBe(
          'Background answer'
        )
      )
      expect(screen.queryByText('Background answer')).not.toBeInTheDocument()
    }
  }
)

test('leaving the chat prompts for a private composer draft', async () => {
  const user = userEvent.setup()
  await renderChat({ role: ROLE.USER, models: ['gpt-a'] })
  const prompt = () => screen.getByRole('textbox', { name: 'Ask anything' })
  await vi.waitFor(() => expect(prompt()).toBeEnabled())
  await user.type(prompt(), 'Private question')
  expect(prompt()).toHaveValue('Private question')
  await user.click(screen.getByRole('link', { name: 'Channels' }))
  const confirmation = await screen.findByRole('alertdialog')
  expect(confirmation).toHaveAccessibleName('Unsent message')
  expect(confirmation).toHaveTextContent(
    'Your draft and any attachments will be lost.'
  )
  expect(confirmation).not.toHaveTextContent('Unsaved changes')
  await user.click(within(confirmation).getByRole('button', { name: 'Stay' }))
  expect(prompt()).toHaveValue('Private question')
  expect(JSON.stringify(localStorage)).not.toContain('Private question')
  await user.click(screen.getByRole('link', { name: 'Channels' }))
  await user.click(await screen.findByRole('button', { name: 'Discard draft' }))
  expect(await screen.findByRole('heading', { name: 'Channels' })).toBeVisible()
})

async function openTwoExchanges() {
  const user = userEvent.setup()
  const chat = await renderChat({
    role: ROLE.USER,
    models: ['gpt-a'],
    savedChat: true,
    laterExchange: true,
  })
  const history = within(
    await screen.findByRole('complementary', { name: 'Conversations' })
  )
  const original = await history.findByRole('button', { name: /^Earlier/ })
  await vi.waitFor(() => expect(original).toBeEnabled())
  await user.click(original)
  await screen.findByText('Later answer')
  const log = within(screen.getByRole('log'))
  return { ...chat, user, original, log }
}

async function editFirstQuestion() {
  const chat = await openTwoExchanges()
  await chat.user.click(chat.log.getAllByRole('button', { name: 'Edit' })[0])
  const editor = chat.log.getByRole('textbox', { name: 'Edit' })
  await chat.user.click(within(editor).getByRole('textbox'))
  await chat.user.keyboard('{Control>}a{/Control}')
  await chat.user.paste('Changed question')
  await vi.waitFor(() =>
    expect(chat.log.getByRole('button', { name: 'Save' })).toBeEnabled()
  )
  return {
    ...chat,
    prompt: screen.getByRole('textbox', { name: 'Ask anything' }),
  }
}

test('resubmitting an edit protects both drafts until a new chat is saved', async () => {
  const { user, log, prompt, post, put } = await editFirstQuestion()
  await user.type(prompt, 'My next prompt')
  const submit = () =>
    user.click(log.getByRole('button', { name: 'Save & Submit' }))
  const decision = async (name: string) => {
    const dialog = within(await screen.findByRole('alertdialog'))
    await user.click(dialog.getByRole('button', { name }))
  }

  await submit()
  await decision('Stay')
  expect(post).not.toHaveBeenCalled()
  expect(put).not.toHaveBeenCalled()
  expect(SSE).not.toHaveBeenCalled()
  post.mockRejectedValueOnce(new Error('Storage full'))
  await submit()
  await decision('Send')
  await vi.waitFor(() => expect(post).toHaveBeenCalledOnce())
  expect(await log.findByRole('textbox', { name: 'Edit' })).toHaveTextContent(
    'Changed question'
  )
  expect(log.getByText('Later answer')).toBeVisible()
  expect(prompt).toHaveValue('My next prompt')
  expect(put).not.toHaveBeenCalled()
  expect(SSE).not.toHaveBeenCalled()

  await submit()
  await decision('Send')
  await vi.waitFor(() => expect(SSE).toHaveBeenCalledOnce())
  expect(post.mock.lastCall?.[1]).toMatchObject({
    messages: [{ from: 'user', versions: [{ content: 'Changed question' }] }],
  })
  const request = vi.mocked(SSE).mock.calls[0][1] as { payload: string }
  expect(JSON.parse(request.payload).messages).toEqual([
    { role: 'user', content: 'Changed question' },
  ])
  expect(put.mock.calls.map(([url]) => url)).not.toContain(
    '/api/playground/conversations/8'
  )
  expect(screen.getByRole('textbox', { name: 'Ask anything' })).toHaveValue('')
})

test('an edit stays protected while the server is reserving a new conversation', async () => {
  const { user, log, post, put } = await editFirstQuestion()
  let reject!: (error: Error) => void
  post.mockImplementationOnce(
    () =>
      new Promise((_, fail) => {
        reject = fail
      })
  )
  await user.click(log.getByRole('button', { name: 'Save & Submit' }))
  await user.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', {
      name: 'Send',
    })
  )
  await screen.findByText('Loading conversation...')
  await user.click(screen.getByRole('link', { name: 'Channels' }))
  await user.click(await screen.findByRole('button', { name: 'Stay' }))
  await act(async () => reject(new Error('Storage full')))
  expect(await log.findByRole('textbox', { name: 'Edit' })).toHaveTextContent(
    'Changed question'
  )
  expect(log.getByText('Later answer')).toBeVisible()
  expect(put).not.toHaveBeenCalled()
  expect(SSE).not.toHaveBeenCalled()
})

test('reloading a conflicted conversation asks before discarding a separate draft', async () => {
  const { user, log, prompt, put } = await editFirstQuestion()
  put.mockRejectedValueOnce({
    response: { status: 409, data: { code: 'PLAYGROUND_CONVERSATION_STALE' } },
  })
  await user.click(log.getByRole('button', { name: 'Save' }))
  const reload = await screen.findByRole('button', { name: 'Reload' })
  expect(put.mock.lastCall?.[0]).toBe('/api/playground/conversations/8')
  expect(log.getByText('Later answer')).toBeVisible()
  await user.type(prompt, 'Unsent')
  await user.click(reload)
  await user.click(await screen.findByRole('button', { name: 'Stay' }))
  expect(prompt).toHaveValue('Unsent')
  expect(log.getByText('Changed question')).toBeVisible()
  await user.click(reload)
  await user.click(
    await screen.findByRole('button', { name: 'Discard changes' })
  )
  expect(await log.findByText('Earlier question')).toBeVisible()
  expect(screen.getByRole('textbox', { name: 'Ask anything' })).toHaveValue('')
  expect(put).toHaveBeenCalledOnce()
  expect(SSE).not.toHaveBeenCalled()
})

test('submitting an open editor cannot interrupt a reply already in progress', async () => {
  const { user, log, prompt } = await editFirstQuestion()
  await user.type(prompt, 'Another question{Enter}')
  await vi.waitFor(() => expect(SSE).toHaveBeenCalledOnce())
  const editor = log.getByRole('textbox', { name: 'Edit' })
  expect(log.getByRole('button', { name: 'Save & Submit' })).toBeDisabled()
  await user.click(within(editor).getByRole('textbox'))
  await user.keyboard('{Control>}{Enter}{/Control}')
  expect(editor).toHaveTextContent('Changed question')
  expect(screen.queryByRole('alertdialog')).toBeNull()
  expect(SSE).toHaveBeenCalledOnce()
  expect(log.getByText('Another question')).toBeVisible()
})

test('confirming regeneration never approves a competing navigation', async () => {
  const { user, log, router } = await openTwoExchanges()
  await user.type(
    screen.getByRole('textbox', { name: 'Ask anything' }),
    'Unsent'
  )
  await user.click(log.getAllByRole('button', { name: 'Regenerate' })[1])
  const dialog = within(await screen.findByRole('alertdialog'))
  await act(async () => {
    void router.navigate({ to: '/channels' })
  })
  await user.click(dialog.getByRole('button', { name: 'Regenerate' }))
  await vi.waitFor(() => expect(SSE).toHaveBeenCalledOnce())
  expect(router.state.location.pathname).toBe('/chat')
})

test.each(['navigate', 'switch account'])(
  'a confirmed branch still waiting for storage respects the account when leaving to %s',
  async (action) => {
    const { user, log, post, put, stored } = await openTwoExchanges()
    let release!: () => void
    post.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        release = resolve
      })
      return { data: { success: true, data: stored } }
    })
    await user.click(log.getAllByRole('button', { name: 'Regenerate' })[1])
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Regenerate',
      })
    )
    await vi.waitFor(() => expect(release).toBeDefined())
    await user.click(screen.getByRole('link', { name: 'Channels' }))
    await screen.findByRole('heading', { name: 'Channels' })
    expect(SSE).not.toHaveBeenCalled()
    if (action === 'switch account') {
      act(() =>
        useAuthStore
          .getState()
          .auth.setUser({ id: 2, username: 'bob', role: ROLE.USER })
      )
    }
    await act(async () => release())
    if (action === 'switch account') {
      expect(SSE).not.toHaveBeenCalled()
      expect(put).not.toHaveBeenCalled()
      return
    }
    await vi.waitFor(() => expect(SSE).toHaveBeenCalledTimes(1))
    const source = createSource.mock.results[0].value
    act(() => {
      source.dispatchEvent(
        new MessageEvent('message', {
          data: '{"choices":[{"delta":{"content":"Background reply"}}]}',
        })
      )
      source.dispatchEvent(new MessageEvent('message', { data: '[DONE]' }))
    })
    await vi.waitFor(() =>
      expect(stored.messages[1]).toMatchObject({
        status: 'complete',
        versions: [expect.objectContaining({ content: 'Background reply' })],
      })
    )
    expect(put.mock.calls.map(([url]) => url)).not.toContain(
      '/api/playground/conversations/8'
    )
  }
)

test('a saved rejection without a group requires a choice even for the same model ID', async () => {
  const user = userEvent.setup()
  await renderChat({
    role: ROLE.USER,
    models: ['shared'],
    savedChat: true,
    savedRejection: { requestedModel: 'shared' },
  })
  const history = within(
    await screen.findByRole('complementary', { name: 'Conversations' })
  )
  await user.click(await history.findByRole('button', { name: /^Earlier/ }))
  await screen.findByText('Choose another model or try again later.')
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  await user.click(screen.getAllByRole('combobox', { name: 'Select model' })[0])
  await user.click(await screen.findByRole('option', { name: 'shared' }))
  await user.click(await screen.findByRole('button', { name: 'Retry' }))
  await vi.waitFor(() => expect(SSE).toHaveBeenCalledOnce())
  const request = vi.mocked(SSE).mock.calls[0][1] as { payload: string }
  expect(JSON.parse(request.payload)).toMatchObject({
    model: 'shared',
    group: 'default',
  })
})

test.each(['Retry', 'Save & Submit'])(
  '%s discloses the destination of an earlier rejected question before opening a new chat',
  async (action) => {
    const user = userEvent.setup()
    const { post } = await renderChat({
      role: ROLE.USER,
      models: ['original'],
      otherGroups: { premium: ['premium-model'] },
      savedChat: true,
      laterExchange: true,
      savedRejection: { requestedModel: 'original', requestedGroup: 'default' },
    })
    const history = within(
      await screen.findByRole('complementary', { name: 'Conversations' })
    )
    const picker = () =>
      screen.getAllByRole('combobox', { name: 'Select model' })[0]
    await vi.waitFor(() => expect(picker()).toHaveTextContent('original'))
    await user.click(picker())
    await user.click(await screen.findByRole('button', { name: 'premium' }))
    await user.click(
      await screen.findByRole('option', { name: 'premium-model' })
    )
    await user.click(await history.findByRole('button', { name: /^Earlier/ }))
    await screen.findByText('Later answer')
    const log = within(screen.getByRole('log'))
    if (action === 'Save & Submit') {
      await user.click(log.getAllByRole('button', { name: 'Edit' })[0])
      const editor = log.getByRole('textbox', { name: 'Edit' })
      await user.click(within(editor).getByRole('textbox'))
      await user.keyboard('{Control>}a{/Control}')
      await user.paste('Changed question')
    }
    await user.click(log.getByRole('button', { name: action }))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent('premium-model')
    expect(dialog).toHaveTextContent('group “premium”')
    await user.click(within(dialog).getByRole('button', { name: 'Stay' }))
    expect(post).not.toHaveBeenCalled()
    expect(SSE).not.toHaveBeenCalled()
    await user.click(log.getByRole('button', { name: action }))
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: action === 'Retry' ? 'Regenerate' : 'Send',
      })
    )
    await vi.waitFor(() => expect(SSE).toHaveBeenCalledOnce())
    const request = vi.mocked(SSE).mock.calls[0][1] as { payload: string }
    expect(JSON.parse(request.payload)).toMatchObject({
      model: 'premium-model',
      group: 'premium',
      messages: [
        {
          role: 'user',
          content: action === 'Retry' ? 'Earlier question' : 'Changed question',
        },
      ],
    })
  }
)

test('losing a model while confirming a fork leaves the decision with the user', async () => {
  const { user, log, post, client } = await openTwoExchanges()
  await user.click(log.getAllByRole('button', { name: 'Regenerate' })[1])
  const dialog = within(await screen.findByRole('alertdialog'))
  await act(async () => {
    client.setQueryData(chatModelsKey(1, 'default'), {
      models: [{ label: 'gpt-new', value: 'gpt-new' }],
      unavailableModels: [],
    })
  })
  await dialog.findByText('Choose another model or try again later.')
  expect(dialog.getByRole('button', { name: 'Regenerate' })).toBeDisabled()
  await user.click(dialog.getByRole('button', { name: 'Stay' }))
  await vi.waitFor(() =>
    expect(
      screen.getAllByRole('combobox', { name: 'Select model' })[0]
    ).toHaveTextContent('gpt-new')
  )
  expect(log.getByText('Later answer')).toBeVisible()
  expect(post).not.toHaveBeenCalled()
  expect(SSE).not.toHaveBeenCalled()
})

test('revoking a group blocks a fork even when its model catalog is still cached', async () => {
  const { user, log, post, client } = await openTwoExchanges()
  await user.click(log.getAllByRole('button', { name: 'Regenerate' })[1])
  const dialog = within(await screen.findByRole('alertdialog'))
  await act(async () => {
    client.setQueryData(
      ['playground-groups', 1],
      [{ label: 'other', value: 'other' }]
    )
  })
  await vi.waitFor(() =>
    expect(dialog.getByRole('button', { name: 'Regenerate' })).toBeDisabled()
  )
  await user.click(dialog.getByRole('button', { name: 'Stay' }))
  expect(log.getByText('Later answer')).toBeVisible()
  expect(post).not.toHaveBeenCalled()
  expect(SSE).not.toHaveBeenCalled()
})

test('a catalog refresh while reserving a new chat cannot change the confirmed model', async () => {
  const { user, log, post, stored, client } = await openTwoExchanges()
  let release!: () => void
  post.mockImplementationOnce(async () => {
    await new Promise<void>((resolve) => {
      release = resolve
    })
    return { data: { success: true, data: stored } }
  })
  await user.click(log.getAllByRole('button', { name: 'Regenerate' })[1])
  await user.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', {
      name: 'Regenerate',
    })
  )
  await screen.findByText('Loading conversation...')
  const picker = screen.getAllByRole('combobox', { name: 'Select model' })[0]
  expect(picker).toHaveTextContent('gpt-a')
  await act(async () => {
    client.setQueryData(chatModelsKey(1, 'default'), {
      models: [{ label: 'gpt-new', value: 'gpt-new' }],
      unavailableModels: [],
    })
  })
  await vi.waitFor(() => expect(picker).not.toHaveTextContent('gpt-a'))
  expect(SSE).not.toHaveBeenCalled()
  await act(async () => release())
  await vi.waitFor(() => expect(SSE).toHaveBeenCalledOnce())
  const request = vi.mocked(SSE).mock.calls[0][1] as { payload: string }
  expect(JSON.parse(request.payload).model).toBe('gpt-a')
})

test.each(['success', '429', 'stop', 'save failure'])(
  'regenerating an older answer preserves the original history on %s',
  async (outcome) => {
    const { user, log, original, put, post, stored } = await openTwoExchanges()
    const retry = log.getAllByRole('button', { name: 'Regenerate' })[1]
    await user.click(retry)
    await user.click(await screen.findByRole('button', { name: 'Stay' }))
    expect(SSE).not.toHaveBeenCalled()
    expect(post).not.toHaveBeenCalled()
    if (outcome === 'save failure') {
      post.mockRejectedValueOnce(new Error('Storage full'))
    }
    await user.click(retry)
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Regenerate',
      })
    )
    await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(1))
    if (outcome === 'save failure') {
      await screen.findByText('Later answer')
      expect(put).not.toHaveBeenCalled()
      expect(SSE).not.toHaveBeenCalled()
      return
    }
    await vi.waitFor(() => expect(SSE).toHaveBeenCalledTimes(1))
    const request = vi.mocked(SSE).mock.calls[0][1] as { payload: string }
    expect(JSON.parse(request.payload).messages).toEqual([
      { role: 'user', content: 'Earlier question' },
    ])
    const source = createSource.mock.results[0].value
    if (outcome === 'stop') {
      await user.click(screen.getAllByRole('button', { name: 'Stop' })[0])
    } else if (outcome === '429') {
      act(() => {
        source.dispatchEvent(
          Object.assign(new Event('open'), {
            headers: { 'retry-after': ['Sun, 01 Jan 2090 12:00:00 GMT'] },
          })
        )
        source.dispatchEvent(
          Object.assign(new Event('error'), {
            responseCode: 429,
            data: '{"error":{"code":"rate_limit_exceeded","message":"Please retry later"}}',
          })
        )
      })
      await screen.findByText('Too many requests')
    } else {
      act(() => {
        source.dispatchEvent(
          new MessageEvent('message', {
            data: '{"choices":[{"delta":{"content":"New answer"}}]}',
          })
        )
        source.dispatchEvent(new MessageEvent('message', { data: '[DONE]' }))
      })
      await screen.findByText('New answer')
    }
    await vi.waitFor(() =>
      expect(stored.messages[1]).toMatchObject(
        outcome === 'stop'
          ? { stoppedByUser: true }
          : { status: outcome === '429' ? 'error' : 'complete' }
      )
    )
    if (outcome === '429') {
      expect(stored.messages[1].retryAt).toBe(Date.UTC(2090, 0, 1, 12))
    }
    expect(
      put.mock.calls.every(
        ([url]) => url === '/api/playground/conversations/17'
      )
    ).toBe(true)
    await user.click(original)
    for (const text of [
      'Earlier question',
      'Earlier answer',
      'Later question',
      'Later answer',
    ]) {
      expect(
        await within(screen.getByRole('log')).findByText(text)
      ).toBeVisible()
    }
    expect(SSE).toHaveBeenCalledTimes(1)
  }
)

test('retries a saved image question only after explicit consent to omit the image', async () => {
  const user = userEvent.setup()
  const { client } = await renderChat({
    role: ROLE.USER,
    models: ['gpt-a'],
    savedChat: true,
    savedImage: true,
  })
  const history = within(
    await screen.findByRole('complementary', { name: 'Conversations' })
  )
  const open = await history.findByRole('button', { name: /^Earlier/ })
  await vi.waitFor(() => expect(open).toBeEnabled())
  await user.click(open)
  const log = within(screen.getByRole('log'))
  expect(
    await log.findByText('Attached images are unavailable in saved chats.')
  ).toBeVisible()
  expect(log.queryByRole('img')).not.toBeInTheDocument()
  const retry = async () => {
    const button = log.getAllByRole('button', { name: 'Regenerate' }).at(-1)
    if (!button) throw new Error('Missing retry action')
    await user.click(button)
  }
  await retry()
  const firstDecision = within(await screen.findByRole('alertdialog'))
  const modelKey = chatModelsKey(1, 'default')
  const original = client.getQueryData(modelKey)
  const send = firstDecision.getByRole('button', {
    name: 'Send without images',
  })
  await act(async () => {
    client.setQueryData(modelKey, { models: [], unavailableModels: ['gpt-a'] })
  })
  await vi.waitFor(() => expect(send).toBeDisabled())
  expect(
    firstDecision.getByText('Choose another model or try again later.')
  ).toBeVisible()
  await act(async () => {
    client.setQueryData(modelKey, original)
  })
  await vi.waitFor(() => expect(send).toBeEnabled())
  expect(SSE).not.toHaveBeenCalled()
  await user.click(firstDecision.getByRole('button', { name: 'Stay' }))
  expect(log.getByText('Earlier answer')).toBeVisible()
  await retry()
  const decision = within(await screen.findByRole('alertdialog'))
  await user.click(
    decision.getByRole('button', { name: 'Send without images' })
  )
  await vi.waitFor(() => expect(SSE).toHaveBeenCalledOnce())
  const request = vi.mocked(SSE).mock.calls[0][1] as { payload: string }
  expect(JSON.parse(request.payload).messages).toEqual([
    { role: 'user', content: 'Earlier question' },
  ])
})
