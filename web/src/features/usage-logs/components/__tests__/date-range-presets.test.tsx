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
    fireEvent.change(screen.getByLabelText('Start Time'), {
      target: { value: '2026-12-10T12:00' },
    })
    fireEvent.change(screen.getByLabelText('End Time'), {
      target: { value: '2026-12-09T12:00' },
    })
    expect(screen.getByRole('button', { name: 'Apply' })).toBeDisabled()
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
  ['America/New_York', '2026-11-01T05:30:15Z', '2026-11-01T06:45:59Z'],
  ['America/New_York', '2026-11-01T05:45:00Z', '2026-11-01T06:15:00Z'],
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
      const trigger = screen.getByRole('button', { description: /^2026/ })
      if (from === '2026-11-01T05:30:15Z') {
        const exact =
          '2026-11-01 01:30:15 UTC-04:00 ~ 2026-11-01 01:45:59 UTC-05:00'
        expect(trigger).toHaveAccessibleDescription(exact)
        expect(trigger).toHaveAttribute('title', exact)
        expect(trigger).toHaveAccessibleName('Nov 1, 2026 · 1h 15m')
      }
      if (from === '2026-11-01T05:45:00Z') {
        expect(trigger).toHaveAccessibleName('Nov 1, 2026 · 30m')
        expect(trigger).toHaveAccessibleDescription(
          '2026-11-01 01:45:00 UTC-04:00 ~ 2026-11-01 01:15:00 UTC-05:00'
        )
      }
      await user.click(trigger)
      await user.click(screen.getByRole('button', { name: 'Apply' }))
      expect(onChange).toHaveBeenLastCalledWith({ start, end })
      if (zone === 'America/New_York' && from.includes('06:20')) {
        expect(trigger).toHaveAccessibleDescription(/UTC-05:00/)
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
        await user.click(screen.getByRole('button', { name: 'Apply' }))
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

it('validates repeated local times by UTC offset and accepts a missing end', async () => {
  vi.stubEnv('TZ', 'America/New_York')
  try {
    const user = userEvent.setup()
    const onChange = vi.fn()
    const start = new Date('2026-11-01T06:20:00Z')
    render(
      <CompactDateTimeRangePicker
        start={start}
        end={new Date('2026-11-01T05:40:00Z')}
        onChange={onChange}
      />
    )
    await user.click(screen.getByRole('button'))
    const confirm = screen.getByRole('button', { name: 'Apply' })
    expect(confirm).toBeDisabled()
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'End time UTC offset' }),
      String(Date.parse('2026-11-01T06:40:00Z'))
    )
    expect(confirm).toBeEnabled()
    fireEvent.change(screen.getByLabelText('End Time'), {
      target: { value: '' },
    })
    await user.click(confirm)
    expect(onChange).toHaveBeenCalledWith({ start, end: undefined })
  } finally {
    vi.unstubAllEnvs()
  }
})
