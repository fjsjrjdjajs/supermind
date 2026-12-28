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
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { CompactDateTimeRangePicker } from '../compact-date-time-range-picker'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 9, 15, 30))
})

afterEach(() => vi.useRealTimers())

it.each([
  ['7 days', new Date(2026, 11, 3)],
  ['30 days', new Date(2026, 10, 10)],
])(
  'the %s preset covers today and the days before it, from midnight',
  async (name, start) => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<CompactDateTimeRangePicker onChange={onChange} />)

    await user.click(screen.getByRole('button', { name: 'Date Range' }))
    await user.click(screen.getByRole('button', { name }))

    expect(onChange).toHaveBeenCalledWith({
      start,
      end: new Date(2026, 11, 9, 23, 59, 59, 999),
    })
  }
)

it.each([
  ['America/New_York', '2026-11-01T05:20:00.321Z', '2026-11-01T05:40:00.654Z'],
  ['America/New_York', '2026-11-01T06:20:00.321Z', '2026-11-01T06:40:00.654Z'],
  ['America/New_York', '2026-11-01T04:00:00Z', '2026-11-02T04:59:59.999Z'],
  ['UTC', '2026-11-01T06:20:00.321Z', '2026-11-01T06:40:00.654Z'],
])(
  'preserves both instants in %s starting at %s',
  async (zone, from, until) => {
    vi.stubEnv('TZ', zone)
    try {
      const user = userEvent.setup()
      const onChange = vi.fn()
      const start = new Date(from)
      const end = new Date(until)
      render(
        <CompactDateTimeRangePicker
          start={start}
          end={end}
          onChange={onChange}
        />
      )
      const trigger = screen.getByRole('button', { name: /^2026/ })
      await user.click(trigger)
      await user.click(screen.getByRole('button', { name: 'Confirm' }))
      expect(onChange).toHaveBeenLastCalledWith({ start, end })
      if (zone === 'America/New_York' && from.includes('06:20')) {
        expect(trigger).toHaveAccessibleName(/UTC-05:00/)
        await user.click(trigger)
        fireEvent.change(screen.getByLabelText('Start Time'), {
          target: { value: '2026-11-01T01:25:00' },
        })
        const offset = screen.getByRole('combobox', {
          name: 'Start time UTC offset',
        })
        expect(offset).toHaveValue(String(Date.parse('2026-11-01T06:25:00Z')))
        await user.selectOptions(
          offset,
          String(Date.parse('2026-11-01T05:25:00Z'))
        )
        await user.click(screen.getByRole('button', { name: 'Confirm' }))
        expect(onChange).toHaveBeenLastCalledWith({
          start: new Date('2026-11-01T05:25:00Z'),
          end,
        })
      }
    } finally {
      vi.unstubAllEnvs()
    }
  }
)
