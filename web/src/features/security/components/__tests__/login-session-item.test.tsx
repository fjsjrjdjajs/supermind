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
import { act, render, screen } from '@testing-library/react'
import i18next from 'i18next'
import { afterEach, expect, test } from 'vitest'

import type { LoginSession } from '@/stores/auth-store'

import { LoginSessionItem } from '../login-session-item'

const TWO_HOURS_AGO = Math.floor(Date.now() / 1000) - 2 * 60 * 60

const session: LoginSession = {
  sid: 's1',
  current: false,
  login_method: 'password',
  ip: '1.1.1.1',
  user_agent:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
  created_at: TWO_HOURS_AGO,
  last_active_at: TWO_HOURS_AGO,
  expires_at: TWO_HOURS_AGO + 86_400,
}

async function setInterfaceLanguage(language: string) {
  if (!i18next.hasResourceBundle(language, 'translation')) {
    i18next.addResourceBundle(language, 'translation', {})
  }
  await act(() => i18next.changeLanguage(language))
}

afterEach(async () => {
  await act(() => i18next.changeLanguage('en'))
})

test('renders last-active relative time in ru and fr instead of English ago', async () => {
  await setInterfaceLanguage('ru')
  const { rerender } = render(
    <LoginSessionItem session={session} onRevoke={() => undefined} />
  )
  const russian = screen.getByText(/назад/).textContent ?? ''
  expect(russian).not.toMatch(/ago/i)

  await setInterfaceLanguage('fr')
  rerender(<LoginSessionItem session={session} onRevoke={() => undefined} />)
  const french = screen.getByText(/heure/).textContent ?? ''
  expect(french).not.toMatch(/ago/i)
})

test.each([
  ['active this second', 0],
  // The server's clock can run a few seconds ahead of the browser's.
  ['active "in 3 seconds" by the browser clock', -3],
  ['active 59 seconds ago', 59],
])('writes "just now" for a session %s', (_case, secondsAgo) => {
  const now = Math.floor(Date.now() / 1000)
  render(
    <LoginSessionItem
      session={{ ...session, last_active_at: now - secondsAgo }}
      onRevoke={() => undefined}
    />
  )
  expect(screen.getByText('Last active').nextElementSibling).toHaveTextContent(
    'Just now'
  )
  expect(screen.getByText('Expires').nextElementSibling).toHaveTextContent(
    /\d{4}-\d{2}-\d{2} \d{2}:\d{2}/
  )
  expect(screen.queryByText(/seconds? ago|in \d+ seconds?/)).toBeNull()
})

test('writes how long ago a session was active once a minute has passed', () => {
  const fiveMinutesAgo = Math.floor(Date.now() / 1000) - 5 * 60
  render(
    <LoginSessionItem
      session={{ ...session, last_active_at: fiveMinutesAgo }}
      onRevoke={() => undefined}
    />
  )
  expect(screen.getByText('Last active').nextElementSibling).toHaveTextContent(
    '5 minutes ago'
  )
  expect(screen.getByText('Expires').nextElementSibling).toBeVisible()
})
