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
  QueryClient,
  QueryClientProvider,
  useQuery,
} from '@tanstack/react-query'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next from 'i18next'
import { afterEach, expect, it, vi } from 'vitest'

import { selfQueryOptions } from '@/hooks/use-self-query'
import { formatWalletAmount } from '@/lib/format'

import * as api from '../api'
import { CheckinCalendarCard } from '../components/checkin-calendar-card'

afterEach(async () => {
  vi.useRealTimers()
  await i18next.changeLanguage('en')
})

it.each([false, true])(
  'refreshes both months and the shared balance after check-in (already awarded: %s)',
  async (alreadyAwarded) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 9, 12))
    let checked = false
    let awards = 0
    vi.spyOn(api, 'getCheckinStatus').mockImplementation(async (month) => ({
      success: true,
      data: {
        enabled: true,
        stats: {
          checked_in_today: checked,
          total_checkins: awards,
          total_quota: awards * 875000,
          checkin_count: month === '2026-12' ? awards : 0,
          records:
            month === '2026-12' && checked
              ? [{ checkin_date: '2026-12-09', quota_awarded: 875000 }]
              : [],
        },
      },
    }))
    const post = vi
      .spyOn(api, 'performCheckin')
      .mockImplementation(async () => {
        checked = true
        awards = 1
        return alreadyAwarded
          ? { success: false, message: 'Already checked in today' }
          : { success: true, data: { quota_awarded: 875000 } }
      })
    const client = new QueryClient()
    const refreshProfile = vi.fn(async () => {})
    function Balance() {
      const { data } = useQuery({
        queryKey: selfQueryOptions.queryKey,
        queryFn: async () => awards * 875000,
      })
      return <output aria-label='Sidebar balance'>{data}</output>
    }
    render(
      <QueryClientProvider client={client}>
        <Balance />
        <CheckinCalendarCard
          checkinEnabled
          turnstileEnabled={false}
          turnstileSiteKey=''
          onCheckin={refreshProfile}
        />
      </QueryClientProvider>
    )

    const user = userEvent.setup()
    await user.click(
      await screen.findByRole('button', { name: 'Previous month' })
    )
    await waitFor(() =>
      expect(api.getCheckinStatus).toHaveBeenCalledWith('2026-11')
    )
    await user.click(screen.getByRole('button', { name: 'Check in now' }))
    await waitFor(() =>
      expect(screen.getByLabelText('Sidebar balance')).toHaveTextContent(
        '875000'
      )
    )
    expect(refreshProfile).toHaveBeenCalledOnce()
    const reward = formatWalletAmount(875000, 'en', 6)
    expect(reward).toContain('1.75')
    expect(await screen.findByText(`Today +${reward}`)).toBeVisible()
    expect(screen.getByText('This month').parentElement).not.toHaveTextContent(
      reward
    )
    expect(screen.getByText('Total earned').parentElement).toHaveTextContent(
      reward
    )
    await user.click(screen.getByRole('button', { name: 'Next month' }))
    expect(screen.getByRole('button', { name: 'Checked in' })).toBeDisabled()
    expect(screen.getByText('This month').parentElement).toHaveTextContent(
      reward
    )
    await user.click(screen.getByRole('button', { name: 'Previous month' }))
    expect(screen.getByRole('button', { name: 'Checked in' })).toBeDisabled()
    expect(post).toHaveBeenCalledOnce()
  }
)

it('keeps the displayed month, days and amount together while the next response is pending', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 9, 12))
  const response = (date: string, award: number) => ({
    success: true,
    data: {
      enabled: true,
      stats: {
        checked_in_today: false,
        total_checkins: 2,
        total_quota: 1500000,
        checkin_count: 1,
        records: [{ checkin_date: date, quota_awarded: award }],
      },
    },
  })
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  const get = vi
    .spyOn(api, 'getCheckinStatus')
    .mockImplementation(async (month) => {
      if (month === '2026-12') return response('2026-12-08', 875000)
      await pending
      return response('2026-11-06', 625000)
    })
  const client = new QueryClient()
  render(
    <QueryClientProvider client={client}>
      <CheckinCalendarCard
        checkinEnabled
        turnstileEnabled={false}
        turnstileSiteKey=''
        onCheckin={vi.fn()}
      />
    </QueryClientProvider>
  )

  const user = userEvent.setup()
  await user.click(
    await screen.findByRole('button', { name: 'Previous month' })
  )
  expect(get).toHaveBeenCalledWith('2026-11')
  expect(screen.getByText('2026-12')).toBeVisible()
  expect(
    screen.getByText('9', { selector: 'time[aria-current="date"]' })
  ).toBeVisible()
  expect(screen.queryByRole('button', { name: '9' })).toBeNull()
  const checkin = screen.getByRole('button', { name: '8' })
  await user.click(checkin)
  expect(await screen.findByText('+$1.75')).toBeVisible()
  await user.keyboard('{Escape}')
  expect(checkin).toHaveFocus()
  expect(screen.getByText('This month').parentElement).toHaveTextContent(
    '$1.75'
  )
  expect(screen.getByRole('button', { name: 'Check in now' })).toBeEnabled()
  release()
  expect(await screen.findByText('2026-11')).toBeVisible()
  expect(screen.getByText('This month').parentElement).toHaveTextContent(
    '$1.25'
  )
  expect(document.querySelector('[aria-current="date"]')).toBeNull()
})

it('uses the server day for the award and month across a year boundary', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 31, 20))
  const get = vi
    .spyOn(api, 'getCheckinStatus')
    .mockImplementation(async (month) => ({
      success: true,
      data: {
        enabled: true,
        stats: {
          today: '2027-01-01',
          today_quota: 875000,
          checked_in_today: true,
          total_checkins: 2,
          total_quota: 1500000,
          checkin_count: 1,
          records:
            month === '2026-12'
              ? [{ checkin_date: '2026-12-31', quota_awarded: 625000 }]
              : [{ checkin_date: '2027-01-01', quota_awarded: 875000 }],
        },
      },
    }))
  const client = new QueryClient()
  render(
    <QueryClientProvider client={client}>
      <CheckinCalendarCard
        checkinEnabled
        turnstileEnabled={false}
        turnstileSiteKey=''
        onCheckin={vi.fn()}
      />
    </QueryClientProvider>
  )
  const user = userEvent.setup()
  const header = await screen.findByRole('button', {
    name: /Daily Check-in.*Checked in/,
  })
  expect(header).toHaveTextContent('Today +$1.75')
  await user.click(header)
  expect(await screen.findByText('2027-01')).toBeVisible()
  expect(get).toHaveBeenCalledWith('2027-01')
  expect(
    screen.getByRole('button', { name: '1', current: 'date' })
  ).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Previous month' }))
  expect(await screen.findByText('2026-12')).toBeVisible()
  expect(header).toHaveTextContent('Today +$1.75')
  await act(() => client.invalidateQueries({ queryKey: ['checkin-status'] }))
  expect(screen.getByText('2026-12')).toBeVisible()
  expect(screen.getByText('$1.25')).toBeVisible()
})

it('refreshes eligibility at server midnight without claiming the next reward', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 31, 18))
  const get = vi.spyOn(api, 'getCheckinStatus')
  const post = vi.spyOn(api, 'performCheckin')
  let day = '2026-12-31'
  get.mockImplementation(async () => ({
    success: true,
    data: {
      enabled: true,
      stats: {
        today: day,
        next_day_in_ms: day === '2026-12-31' ? 1000 : 86_400_000,
        checked_in_today: day === '2026-12-31',
        total_checkins: 1,
        total_quota: 0,
        checkin_count: 0,
        records: [],
        today_quota: day === '2026-12-31' ? 0 : undefined,
      },
    },
  }))
  const client = new QueryClient()
  const view = render(
    <QueryClientProvider client={client}>
      <CheckinCalendarCard
        checkinEnabled
        turnstileEnabled={false}
        turnstileSiteKey=''
        onCheckin={vi.fn()}
      />
    </QueryClientProvider>
  )
  await act(() => vi.advanceTimersByTimeAsync(50))
  expect(screen.getByRole('button', { name: 'Checked in' })).toBeDisabled()
  expect(screen.getByText('Today +$0')).toBeVisible()
  expect(get).toHaveBeenCalledOnce()
  day = '2027-01-01'
  await act(() => vi.advanceTimersByTimeAsync(1000))
  expect(screen.getByRole('button', { name: 'Check in now' })).toBeEnabled()
  expect(post).not.toHaveBeenCalled()
  view.unmount()
  const requests = get.mock.calls.length
  await act(() => vi.advanceTimersByTimeAsync(86_400_000))
  expect(get).toHaveBeenCalledTimes(requests)
  client.clear()
})

it('uses Russian weekdays and aligns December 1, 2026 under Tuesday', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 9, 12))
  i18next.addResourceBundle('ru', 'translation', {
    'Previous month': 'Предыдущий месяц',
    'Next month': 'Следующий месяц',
  })
  await i18next.changeLanguage('ru')
  vi.spyOn(api, 'getCheckinStatus').mockResolvedValue({
    success: true,
    data: {
      enabled: true,
      stats: {
        checked_in_today: false,
        total_quota: 0,
        total_checkins: 0,
        checkin_count: 0,
        records: [],
      },
    },
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CheckinCalendarCard
        checkinEnabled
        turnstileEnabled={false}
        turnstileSiteKey=''
        onCheckin={vi.fn()}
      />
    </QueryClientProvider>
  )
  expect(
    await screen.findByRole('button', { name: 'Предыдущий месяц' })
  ).toBeVisible()
  expect(screen.getByRole('button', { name: 'Следующий месяц' })).toBeVisible()
  const grid = screen.getByText('пн').parentElement
  if (!grid) throw new Error('Missing calendar grid')
  expect(
    [...grid.children].slice(0, 7).map((cell) => cell.textContent)
  ).toEqual(['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'])
  expect(grid.children[8]).toHaveTextContent(/^1$/)
})

it('retries the status of today before enabling check-in, even while viewing last month', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 9, 12))
  const status = {
    success: true,
    data: {
      enabled: true,
      stats: {
        checked_in_today: false,
        total_quota: 0,
        total_checkins: 0,
        checkin_count: 0,
        records: [],
      },
    },
  }
  const get = vi.spyOn(api, 'getCheckinStatus').mockResolvedValue(status)
  const post = vi
    .spyOn(api, 'performCheckin')
    .mockResolvedValue({ success: false })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  get.mockRejectedValueOnce(new Error('Unavailable'))
  render(
    <QueryClientProvider client={client}>
      <CheckinCalendarCard
        checkinEnabled
        turnstileEnabled={false}
        turnstileSiteKey=''
        onCheckin={vi.fn()}
      />
    </QueryClientProvider>
  )
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: 'Retry' }))
  expect(get).toHaveBeenLastCalledWith('2026-12')
  await user.click(
    await screen.findByRole('button', { name: 'Previous month' })
  )
  await waitFor(() => expect(get).toHaveBeenLastCalledWith('2026-11'))

  get.mockRejectedValueOnce(new Error('Unavailable'))
  await act(() =>
    client.resetQueries({ queryKey: ['checkin-status', '2026-12'] })
  )
  const retry = await screen.findByRole('button', { name: 'Retry' })
  expect(
    screen.queryByRole('button', { name: 'Check in now' })
  ).not.toBeInTheDocument()
  await user.click(retry)
  expect(get).toHaveBeenLastCalledWith('2026-12')
  const claim = await screen.findByRole('button', { name: 'Check in now' })
  expect(claim).toBeEnabled()
  expect(screen.getByText('2026-11')).toBeVisible()
  expect(post).not.toHaveBeenCalled()
  await user.click(claim)
  expect(post).toHaveBeenCalledOnce()
})
