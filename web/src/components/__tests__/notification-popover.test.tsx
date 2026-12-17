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
import { render, screen } from '@testing-library/react'
import { createInstance } from 'i18next'
import { I18nextProvider, initReactI18next } from 'react-i18next'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
  vi,
} from 'vitest'

import en from '@/i18n/locales/en.json'
import ru from '@/i18n/locales/ru.json'

import { NotificationPopover } from '../notification-popover'

const NOW = new Date('2026-12-08T12:00:00Z')
const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

// jsdom lacks the Web Animations API the scroll area waits on.
const getAnimationsDescriptor = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  'getAnimations'
)

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'getAnimations', {
    configurable: true,
    value: () => [],
  })
})

afterAll(() => {
  if (getAnimationsDescriptor) {
    Object.defineProperty(
      HTMLElement.prototype,
      'getAnimations',
      getAnimationsDescriptor
    )
  } else {
    Reflect.deleteProperty(HTMLElement.prototype, 'getAnimations')
  }
})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})

afterEach(() => {
  vi.useRealTimers()
})

async function renderAnnouncements(language: string) {
  const i18n = createInstance()
  await i18n.use(initReactI18next).init({
    lng: language,
    fallbackLng: false,
    nsSeparator: false,
    resources: { en, ru },
    interpolation: { escapeValue: false },
  })
  render(
    <I18nextProvider i18n={i18n}>
      <NotificationPopover
        open
        onOpenChange={vi.fn()}
        unreadCount={0}
        activeTab='announcements'
        onTabChange={vi.fn()}
        notice=''
        loading={false}
        announcements={[
          {
            id: 1,
            content: 'Now',
            publishDate: new Date(NOW.getTime() - 20_000),
          },
          {
            id: 2,
            content: 'Minutes',
            publishDate: new Date(NOW.getTime() - 3 * MINUTE),
          },
          {
            id: 3,
            content: 'Days',
            publishDate: new Date(NOW.getTime() - 2 * DAY),
          },
          {
            id: 4,
            content: 'Weeks',
            publishDate: new Date(NOW.getTime() - 22 * DAY),
          },
        ]}
      />
    </I18nextProvider>
  )
}

test('keeps announcements and the close action reachable on short screens', async () => {
  await renderAnnouncements('ru')
  const close = await screen.findByRole('button', { name: 'Закрыть' })
  const panel = close.closest('[data-slot=popover-content]')
  expect(panel).toHaveClass(
    'max-h-[var(--available-height)]',
    'overflow-y-auto'
  )
  expect(panel).toContainElement(screen.getByText('Weeks'))
})

test.each([
  ['en', ['Just now', '3 minutes ago', '2 days ago', '3 weeks ago']],
  ['ru', ['Только что', '3 минуты назад', '2 дня назад', '3 недели назад']],
])(
  'announcement ages in %s put the unit in the form its number takes',
  async (language, expected) => {
    await renderAnnouncements(language)

    for (const age of expected) {
      expect(await screen.findByText(new RegExp(`^${age} •`))).toBeVisible()
    }
  }
)
