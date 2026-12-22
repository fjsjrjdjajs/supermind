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
import { afterEach, expect, test, vi } from 'vitest'

import {
  ActivityTimeCell,
  TimestampCell,
} from '@/components/activity-time-cell'
import { formatTimestampToDate } from '@/lib/format'

afterEach(() => {
  vi.useRealTimers()
})

// The tooltip with the date is visual only, so the time carries it too.
test('a relative time tells a screen reader the date its tooltip shows', () => {
  const now = Date.UTC(2026, 11, 10, 12)
  // The cell measures from the `now` it is given, never from the clock: a
  // clock a week away must not change the text.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(now + 7 * 24 * 3600 * 1000)
  const hoursBefore = 23
  const timestamp = now / 1000 - hoursBefore * 3600
  render(
    <TimestampCell timestamp={timestamp} now={now} justNowLabel='Just now' />
  )
  const time = screen.getByRole('time')
  expect(time).toHaveTextContent('23 hours ago')
  expect(time).toHaveTextContent(formatTimestampToDate(timestamp))
})

test('activity since the last clock tick reads as just now while expiry can still be in the future', () => {
  const now = Date.UTC(2026, 11, 10, 12)
  const created = now / 1000 + 18
  const lastUsed = now / 1000 + 25
  render(
    <>
      <ActivityTimeCell
        now={now}
        createdAt={created}
        lastAt={lastUsed}
        lastLabel='Last Used'
      />
      <TimestampCell timestamp={lastUsed} now={now} justNowLabel='Just now' />
    </>
  )

  const [creation, usage, expiry] = screen.getAllByRole('time')
  expect(creation).toHaveTextContent('Just now')
  expect(creation).toHaveTextContent(formatTimestampToDate(created))
  expect(usage).toHaveTextContent('Just now')
  expect(usage).toHaveTextContent(formatTimestampToDate(lastUsed))
  expect(expiry).toHaveTextContent('in 25 seconds')
})

test.each(['rows', 'columns'] as const)(
  'pairs each activity label with its value in the %s layout, including a missing login',
  (layout) => {
    const created = Date.UTC(2026, 11, 10, 12) / 1000
    render(
      <ActivityTimeCell
        createdAt={created}
        lastAt={0}
        lastLabel='Last Login'
        format='absolute'
        layout={layout}
      />
    )

    const [createdLabel, loginLabel] = screen.getAllByRole('term')
    const [creation, login] = screen.getAllByRole('definition')
    expect(createdLabel).toHaveTextContent('Created')
    expect(createdLabel.nextElementSibling).toBe(creation)
    expect(creation).toHaveTextContent(formatTimestampToDate(created))
    expect(loginLabel).toHaveTextContent('Last Login')
    expect(loginLabel.nextElementSibling).toBe(login)
    expect(login).toHaveTextContent('-')
  }
)
