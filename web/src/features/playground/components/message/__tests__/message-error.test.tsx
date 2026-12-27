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
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'

import en from '@/i18n/locales/en.json'
import ru from '@/i18n/locales/ru.json'

import type { Message } from '../../../types'
import { MessageError } from '../message-error'

const { visibility } = vi.hoisted(() => ({
  visibility: { wallet: true },
}))
vi.mock('@/hooks/use-sidebar-config', () => ({
  useSidebarModuleVisibility: () => (url?: string) =>
    url !== '/wallet' || visibility.wallet,
}))

// What the chat stores when the relay answers 403 insufficient_user_quota.
const serverText =
  'Request error occurred: Insufficient user quota, remaining quota: ＄0.000000 (request id: 20261209170846806461900a7048955utinMGnE)'

function errorMessage(errorCode: string | null): Message {
  return {
    key: 'a1',
    from: 'assistant',
    versions: [{ id: 'v1', content: serverText }],
    status: 'error',
    errorCode,
  }
}

beforeAll(() => {
  Object.defineProperty(Element.prototype, 'getAnimations', {
    configurable: true,
    value: () => [],
  })
})

afterEach(() => {
  visibility.wallet = true
})

async function renderError(message: Message, lng = 'en') {
  const i18n = createInstance()
  await i18n.init({
    lng,
    fallbackLng: 'en',
    resources: { en, ru },
    interpolation: { escapeValue: false },
  })
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <I18nextProvider i18n={i18n}>
          <MessageError message={message} />
        </I18nextProvider>
      ),
    }),
    history: createMemoryHistory({ initialEntries: ['/chat'] }),
  })
  await router.load()
  render(<RouterProvider router={router} />)
}

test('a request the balance or plan cannot cover links to the wallet', async () => {
  await renderError(errorMessage('insufficient_user_quota'))

  expect(
    await screen.findByText('Your balance or plan does not cover this request')
  ).toBeVisible()
  expect(screen.getByRole('link', { name: 'Wallet' })).toHaveAttribute(
    'href',
    '/wallet'
  )
  expect(screen.queryByText(serverText)).not.toBeInTheDocument()
})

test('the server text and its request id stay under Details', async () => {
  const user = userEvent.setup()
  await renderError(errorMessage('insufficient_user_quota'))

  const details = await screen.findByRole('button', { name: 'Details' })
  expect(details).toHaveAttribute('aria-expanded', 'false')
  await user.click(details)

  expect(details).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByText(serverText)).toBeVisible()
})

test('without the wallet page the client is sent to an administrator', async () => {
  visibility.wallet = false
  await renderError(errorMessage('insufficient_user_quota'))

  expect(
    await screen.findByText(
      'Ask an administrator to add funds or a plan, then retry.'
    )
  ).toBeVisible()
  expect(screen.queryByRole('link')).not.toBeInTheDocument()
})

test('the warning reads in Russian', async () => {
  await renderError(errorMessage('insufficient_user_quota'), 'ru')

  expect(
    await screen.findByText(
      'Баланса или плана подписки не хватает на этот запрос'
    )
  ).toBeVisible()
  expect(screen.getByRole('link', { name: 'Кошелёк' })).toBeInTheDocument()
})

test('another failure still shows the server text', async () => {
  await renderError(errorMessage('bad_request'))

  expect(await screen.findByText(serverText)).toBeVisible()
  expect(screen.queryByRole('link')).not.toBeInTheDocument()
})

test.each(['cpu', 'memory', 'disk'])(
  'explains a %s overload without exposing server measurements in the chat',
  async (resource) => {
    const message = errorMessage(`system_${resource}_overloaded`)
    const detail = `system ${resource} overloaded (current: 94.6%, threshold: 90%)`
    message.versions[0].content = detail
    await renderError(message, 'ru')
    expect(await screen.findByText('Сервер занят')).toBeVisible()
    expect(screen.getByText('Повторите запрос чуть позже.')).toBeVisible()
    expect(screen.queryByText(detail)).toBeNull()
  }
)

test.each([
  ['network_error', 'Соединение прервано'],
  ['stream_interrupted', 'Ответ прерван'],
  ['request_timeout', 'Время ожидания ответа истекло'],
])('explains %s in Russian', async (code, title) => {
  await renderError(errorMessage(code), 'ru')
  expect(await screen.findByText(title)).toBeVisible()
  expect(screen.queryByText(serverText)).toBeNull()
})

test('explains an unavailable model in Russian and keeps the original response in Details', async () => {
  const user = userEvent.setup()
  const msg = errorMessage('model_not_found')
  const detail = 'Unknown model: claude-opus-4-8.'
  msg.versions[0].content = detail
  await renderError(msg, 'ru')
  expect(await screen.findByText('Модель недоступна')).toBeVisible()
  expect(screen.queryByText(detail)).toBeNull()
  await user.click(screen.getByRole('button', { name: ru.translation.Details }))
  expect(screen.getByText(detail)).toBeVisible()
})

test('a rate limit shows the retry time in Russian and preserves provider details', async () => {
  const user = userEvent.setup()
  await renderError(
    {
      ...errorMessage('rate_limit_exceeded'),
      retryAt: new Date(2099, 0, 1, 13, 30).getTime(),
    },
    'ru'
  )
  expect(await screen.findByText('Слишком много запросов')).toBeVisible()
  expect(screen.getByText(/2099-01-01 13:30:00/)).toBeVisible()
  expect(screen.queryByText(serverText)).toBeNull()
  await user.click(screen.getByRole('button', { name: ru.translation.Details }))
  expect(screen.getByText(serverText)).toBeVisible()
})
