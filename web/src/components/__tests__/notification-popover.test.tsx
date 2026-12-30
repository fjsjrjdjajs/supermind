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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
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
import * as api from '@/lib/api'
import { STATUS_QUERY_KEY } from '@/lib/status-query'
import { formatDateTimeObject } from '@/lib/time'
import { useNotificationStore } from '@/stores/notification-store'

import {
  HeaderNotifications,
  NotificationPopover,
} from '../notification-popover'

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

async function createI18n(language: string) {
  const i18n = createInstance()
  await i18n.use(initReactI18next).init({
    lng: language,
    fallbackLng: false,
    nsSeparator: false,
    resources: { en, ru },
    interpolation: { escapeValue: false },
  })
  return i18n
}

async function renderAnnouncements(language: string) {
  const i18n = await createI18n(language)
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
          {
            id: 5,
            content: 'Archive',
            publishDate: new Date('2022-01-02T03:04:05Z'),
          },
        ]}
      />
    </I18nextProvider>
  )
}

test('keeps announcements and the close action reachable on short screens', async () => {
  await renderAnnouncements('ru')
  const close = await screen.findByRole('button', { name: 'Закрыть' })
  expect(
    screen.getByRole('tab', { name: 'Объявления', selected: true })
  ).toBeVisible()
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
    const absolute = formatDateTimeObject(new Date('2022-01-02T03:04:05Z'))
    await waitFor(() => expect(screen.getByText(absolute)).toBeVisible())
  }
)

async function renderBell(notice?: string) {
  const user = userEvent.setup()
  const client = new QueryClient()
  const i18n = await createI18n('en')
  useNotificationStore.setState(useNotificationStore.getInitialState())
  const setNotice = (data: string) =>
    client.setQueryData(['notice'], { success: true, data })
  const setAnnouncements = (id: number) =>
    client.setQueryData(STATUS_QUERY_KEY, {
      announcements_enabled: true,
      announcements: [{ id, content: `Update ${id}` }],
    })
  if (notice !== undefined) setNotice(notice)
  setAnnouncements(1)
  render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>
        <HeaderNotifications />
      </I18nextProvider>
    </QueryClientProvider>
  )
  const bell = screen.getByRole('button', { name: 'Notifications' })
  return { user, bell, setNotice, setAnnouncements }
}

test('the first open shows announcements when there is no notice', async () => {
  const { user, bell } = await renderBell('')
  expect(bell).toHaveTextContent('1')
  await user.click(bell)
  expect(
    screen.getByRole('tab', { name: 'Announcements', selected: true })
  ).toBeVisible()
  expect(await screen.findByText('Update 1')).toBeVisible()
  expect(bell).not.toHaveTextContent(/\d/)
  await user.click(screen.getByRole('tab', { name: 'Notice' }))
  expect(
    screen.getByRole('tab', { name: 'Notice', selected: true })
  ).toBeVisible()
})

test('reading announcements clears their badge without reloading', async () => {
  const { user, bell, setAnnouncements } = await renderBell('First notice')
  expect(bell).toHaveTextContent('2')
  await user.click(bell)
  expect(await screen.findByText('First notice')).toBeVisible()
  expect(bell).toHaveTextContent('1')
  await user.click(screen.getByRole('tab', { name: 'Announcements' }))
  expect(await screen.findByText('Update 1')).toBeVisible()
  expect(bell).not.toHaveTextContent(/\d/)
  setAnnouncements(2)
  expect(await screen.findByText('Update 2')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Close' }))
  expect(bell).not.toHaveTextContent(/\d/)
  const readKeys = useNotificationStore.getState().readAnnouncementKeys
  expect(readKeys).toEqual(['id:1', 'id:2'])
  await user.click(bell)
  expect(await screen.findByText('Update 2')).toBeVisible()
  expect(useNotificationStore.getState().readAnnouncementKeys).toBe(readKeys)
})

test('a notice delivered while closed stays unread when reopening announcements', async () => {
  const { user, bell, setNotice, setAnnouncements } = await renderBell('')
  await user.click(bell)
  await user.click(screen.getByRole('tab', { name: 'Announcements' }))
  await user.click(screen.getByRole('button', { name: 'Close' }))
  setNotice('Closed arrival')
  await waitFor(() => expect(bell).toHaveTextContent('1'))
  await user.click(bell)
  expect(await screen.findByText('Update 1')).toBeVisible()
  expect(screen.queryByText('Closed arrival')).not.toBeInTheDocument()
  expect(useNotificationStore.getState().lastReadNotice).toBe('')
  expect(bell).toHaveTextContent('1')
  await user.click(screen.getByRole('tab', { name: 'Notice' }))
  expect(await screen.findByText('Closed arrival')).toBeVisible()
  expect(bell).not.toHaveTextContent(/\d/)
  setNotice('Visible arrival')
  expect(await screen.findByText('Visible arrival')).toBeVisible()
  await waitFor(() =>
    expect(useNotificationStore.getState().lastReadNotice).toBe(
      'Visible arrival'
    )
  )
  setAnnouncements(3)
  await waitFor(() => expect(bell).toHaveTextContent('1'))
  expect(screen.queryByText('Update 3')).not.toBeInTheDocument()
  expect(useNotificationStore.getState().readAnnouncementKeys).toEqual(['id:1'])
})

test('announcements hidden by the loading state stay unread until rendered', async () => {
  let deliver!: (data: Awaited<ReturnType<typeof api.getNotice>>) => void
  const request = vi.spyOn(api, 'getNotice').mockImplementation(
    () =>
      new Promise((resolve) => {
        deliver = resolve
      })
  )
  try {
    const { user, bell } = await renderBell()
    await user.click(bell)
    await user.click(screen.getByRole('tab', { name: 'Announcements' }))
    expect(await screen.findByText('Loading...')).toBeVisible()
    expect(useNotificationStore.getState().readAnnouncementKeys).toEqual([])
    deliver({ success: true, data: 'Hidden arrival' })
    expect(await screen.findByText('Update 1')).toBeVisible()
    await waitFor(() =>
      expect(useNotificationStore.getState().readAnnouncementKeys).toEqual([
        'id:1',
      ])
    )
    expect(useNotificationStore.getState().lastReadNotice).toBe('')
    expect(bell).toHaveTextContent('1')
  } finally {
    request.mockRestore()
  }
})

test.each(['Notice', 'Announcements'])(
  '%s arrivals wait for the browser tab to become visible',
  async (tab) => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get')
    try {
      visibility.mockReturnValue('visible')
      const { user, bell, setNotice, setAnnouncements } =
        await renderBell('Old')
      await user.click(bell)
      await user.click(screen.getByRole('tab', { name: tab }))
      visibility.mockReturnValue('hidden')
      fireEvent(document, new Event('visibilitychange'))
      setNotice('New')
      setAnnouncements(2)
      await screen.findByText(tab === 'Notice' ? 'New' : 'Update 2')
      await waitFor(() => expect(bell).toHaveTextContent('2'))
      expect(useNotificationStore.getState().lastReadNotice).toBe('Old')
      expect(
        useNotificationStore.getState().readAnnouncementKeys
      ).not.toContain('id:2')

      visibility.mockReturnValue('visible')
      fireEvent(document, new Event('visibilitychange'))
      await waitFor(() => expect(bell).toHaveTextContent('1'))
      const state = useNotificationStore.getState()
      expect(state.lastReadNotice).toBe(tab === 'Notice' ? 'New' : 'Old')
      expect(state.readAnnouncementKeys.includes('id:2')).toBe(
        tab === 'Announcements'
      )
    } finally {
      visibility.mockRestore()
    }
  }
)

test('closing or switching the panel cancels reads waiting for visibility', async () => {
  const visibility = vi.spyOn(document, 'visibilityState', 'get')
  try {
    visibility.mockReturnValue('visible')
    const { user, bell, setNotice, setAnnouncements } = await renderBell('Old')
    await user.click(bell)
    visibility.mockReturnValue('hidden')
    fireEvent(document, new Event('visibilitychange'))
    setNotice('New')
    await screen.findByText('New')
    await user.click(screen.getByRole('tab', { name: 'Announcements' }))
    setAnnouncements(2)
    await screen.findByText('Update 2')
    await user.click(screen.getByRole('button', { name: 'Close' }))
    visibility.mockReturnValue('visible')
    fireEvent(document, new Event('visibilitychange'))
    expect(useNotificationStore.getState().lastReadNotice).toBe('Old')
    expect(useNotificationStore.getState().readAnnouncementKeys).toEqual([])
    expect(bell).toHaveTextContent('2')
  } finally {
    visibility.mockRestore()
  }
})

test('the notification bell refreshes shared status for successive announcements even when the intervals are equal', async () => {
  const client = new QueryClient()
  const i18n = await createI18n('en')
  useNotificationStore.setState(useNotificationStore.getInitialState())
  vi.useFakeTimers()
  client.setQueryData(['notice'], { success: true, data: '' })
  client.setQueryData(STATUS_QUERY_KEY, {
    announcements_enabled: true,
    announcements: [],
    next_announcement_in_ms: 1000,
  })
  const status = vi
    .spyOn(api, 'getStatus')
    .mockImplementationOnce(async () => {
      // The refresh takes time, then the server returns the same delay.
      await new Promise((resolve) => setTimeout(resolve, 100))
      return {
        announcements_enabled: true,
        announcements: [{ id: 2, content: 'Scheduled' }],
        next_announcement_in_ms: 1000,
      }
    })
    .mockImplementationOnce(async () => {
      // The response was generated while another publication was pending,
      // but it took longer than the remaining delay to reach the browser.
      await new Promise((resolve) => setTimeout(resolve, 1500))
      return {
        announcements_enabled: true,
        announcements: [
          { id: 3, content: 'Second' },
          { id: 2, content: 'Scheduled' },
        ],
        next_announcement_in_ms: 1000,
      }
    })
    .mockResolvedValue({
      announcements_enabled: true,
      announcements: [
        { id: 4, content: 'Third' },
        { id: 3, content: 'Second' },
        { id: 2, content: 'Scheduled' },
      ],
    })
  try {
    render(
      <QueryClientProvider client={client}>
        <I18nextProvider i18n={i18n}>
          <HeaderNotifications />
        </I18nextProvider>
      </QueryClientProvider>
    )
    const bell = screen.getByRole('button', { name: 'Notifications' })
    expect(bell).not.toHaveTextContent(/\d/)
    await act(() => vi.advanceTimersByTimeAsync(999))
    expect(status).not.toHaveBeenCalled()
    await act(() => vi.advanceTimersByTimeAsync(150))
    expect(status).toHaveBeenCalledOnce()
    expect(bell).toHaveTextContent('1')
    await act(() => vi.advanceTimersByTimeAsync(900))
    expect(status).toHaveBeenCalledOnce()
    await act(() => vi.advanceTimersByTimeAsync(100))
    expect(status).toHaveBeenCalledTimes(2)
    await act(() => vi.advanceTimersByTimeAsync(1500))
    await act(() => vi.advanceTimersByTimeAsync(50))
    expect(status).toHaveBeenCalledTimes(3)
    expect(bell).toHaveTextContent('3')
    await act(() => vi.advanceTimersByTimeAsync(2000))
    expect(status).toHaveBeenCalledTimes(3)
  } finally {
    status.mockRestore()
    client.clear()
  }
})
