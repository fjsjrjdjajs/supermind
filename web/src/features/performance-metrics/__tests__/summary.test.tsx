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
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { PerformanceOverview } from '@/features/dashboard/components/models/performance-overview'
import { PerformanceHealthPanel } from '@/features/dashboard/components/overview/performance-health-panel'
import { ModelDetailsPerformance } from '@/features/pricing/components/model-details-performance'
import { UptimeSparkline } from '@/features/pricing/components/model-details-uptime-sparkline'
import ru from '@/i18n/locales/ru.json'
import { api } from '@/lib/api'

const chart = vi.hoisted(() =>
  vi.fn(
    (_props: {
      spec: { data: { id: string; values: Record<string, unknown>[] }[] }
    }) => null
  )
)
vi.mock('@/lib/vchart', () => ({
  VChart: chart,
  ThemeManager: { registerTheme: vi.fn(), setCurrentTheme: vi.fn() },
}))

let client: QueryClient
beforeEach(() => {
  chart.mockClear()
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  })
})
afterEach(() => client.clear())

const summary = { success_rate: 99.01, avg_latency_ms: 1009, avg_tps: 5 }
const windowStart = 1789387200
const windowEnd = windowStart + 23 * 3600 + 1800
const groups = [
  {
    group: 'a',
    success_rate: 100,
    avg_latency_ms: 1000,
    avg_ttft_ms: 100,
    avg_tps: 5,
    series: [
      {
        ts: windowStart,
        avg_ttft_ms: 100,
        avg_latency_ms: 1000,
        success_rate: 100,
        avg_tps: 5,
      },
    ],
  },
  {
    group: 'b',
    success_rate: 0,
    avg_latency_ms: 2000,
    avg_ttft_ms: 0,
    avg_tps: 0,
    series: [
      {
        ts: windowStart,
        avg_ttft_ms: 0,
        avg_latency_ms: 2000,
        success_rate: 0,
        avg_tps: 0,
      },
    ],
  },
]

function renderModelDetails() {
  client.setQueryData(['perf-metrics', 'test-model'], {
    success: true,
    data: {
      model_name: 'test-model',
      summary,
      series: [
        {
          ts: windowStart,
          avg_ttft_ms: 100,
          avg_latency_ms: 1009,
          success_rate: 99.01,
          avg_tps: 5,
        },
      ],
      window_start: windowStart,
      window_end: windowEnd,
      groups,
    },
  })
  return render(
    <QueryClientProvider client={client}>
      <ModelDetailsPerformance
        model={{
          id: 1,
          model_name: 'test-model',
          enable_groups: ['a', 'b'],
        }}
      />
    </QueryClientProvider>
  )
}

describe('server performance summaries', () => {
  it.each([PerformanceHealthPanel, PerformanceOverview])(
    'shows the site-wide weighted summary on the administrator dashboard',
    async (Component) => {
      const request = vi.spyOn(api, 'get').mockResolvedValue({
        data: {
          success: true,
          data: {
            summary,
            models: groups.map((group) => ({
              ...group,
              model_name: group.group,
            })),
          },
        },
      })
      render(
        <QueryClientProvider client={client}>
          <Component />
        </QueryClientProvider>
      )
      expect(await screen.findByText('99.01%')).toBeVisible()
      expect(request).toHaveBeenCalledWith('/api/data/perf-metrics/summary', {
        params: { hours: 24 },
      })
      expect(screen.queryByText('50.00%')).not.toBeInTheDocument()
      expect(screen.getByText('1.01s')).toBeVisible()
    }
  )

  it('shows the server summary and series incident count for model details instead of averaging groups', () => {
    renderModelDetails()
    expect(screen.getByText('99.01%')).toBeVisible()
    expect(screen.queryByText('50.00%')).not.toBeInTheDocument()
    expect(screen.getByText('1 incidents in the last 24 hours')).toBeVisible()
  })

  it('feeds the uptime chart from the backend series rather than group averages', async () => {
    renderModelDetails()
    await waitFor(() => expect(chart).toHaveBeenCalled())
    const specs = chart.mock.calls.map(([props]) => props.spec)
    const uptime = specs.find((value) => value.data[0].id === 'uptime')
    const uptimeValues = uptime?.data[0].values.map((value) => value.uptime)
    expect(uptimeValues).toContain(99.01)
    expect(uptimeValues).not.toContain(50)
  })

  it('shows each group success rate in its own sparkline label', () => {
    renderModelDetails()
    expect(
      screen.getByRole('toolbar', { name: 'Availability (last 24h), 100.00%' })
    ).toBeVisible()
    expect(
      screen.getByRole('toolbar', { name: 'Availability (last 24h), 0.00%' })
    ).toBeVisible()
  })

  it('displays the supplied group summary instead of averaging hourly percentages', () => {
    render(
      <UptimeSparkline
        overallSuccessRate={99.01}
        series={[
          {
            date: '2026-09-14T11:00:00Z',
            uptime_pct: 100,
            incidents: 0,
            outage_minutes: 0,
          },
          {
            date: '2026-09-14T12:00:00Z',
            uptime_pct: 0,
            incidents: 1,
            outage_minutes: 0,
          },
        ]}
      />
    )
    expect(screen.getByText('99.01%')).toBeVisible()
    expect(screen.queryByText('50.00%')).not.toBeInTheDocument()
  })

  it('inspects hourly points by keyboard with one tab stop per chart', async () => {
    const user = userEvent.setup()
    const { rerender } = render(
      <>
        <UptimeSparkline
          overallSuccessRate={99.01}
          series={groups.map((group, index) => ({
            date: new Date((windowStart + index * 3600) * 1000).toISOString(),
            uptime_pct: group.success_rate,
            incidents: index,
            outage_minutes: index,
          }))}
        />
        <button type='button'>After chart</button>
      </>
    )
    const [first, last] = within(screen.getByRole('toolbar')).getAllByRole(
      'button'
    )
    await user.tab()
    expect(first).toHaveFocus()
    expect(await screen.findByRole('tooltip')).toHaveTextContent('100.00%')
    await user.tab()
    expect(screen.getByRole('button', { name: 'After chart' })).toHaveFocus()
    await user.tab({ shift: true })
    expect(first).toHaveFocus()
    await user.keyboard('{ArrowRight}')
    expect(last).toHaveFocus()
    const lastTip = within(await screen.findByRole('tooltip'))
    expect(lastTip.getByText('0.00%')).toBeVisible()
    expect(lastTip.getByText('1 min downtime')).toBeVisible()
    await user.keyboard('{Home}')
    expect(first).toHaveFocus()
    await user.keyboard('{End}{Escape}')
    expect(last).toHaveFocus()
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    await user.tab()
    expect(screen.getByRole('button', { name: 'After chart' })).toHaveFocus()

    rerender(<UptimeSparkline series={[]} />)
    expect(screen.getByText('—')).toBeVisible()
    expect(screen.queryByRole('toolbar')).not.toBeInTheDocument()
  })

  it('distinguishes repeated local hours and leaves ordinary hours short', () => {
    const previousTimezone = process.env.TZ
    process.env.TZ = 'America/New_York'
    try {
      render(
        <UptimeSparkline
          series={['05', '06', '07'].map((hour) => ({
            date: `2026-11-01T${hour}:00:00Z`,
            uptime_pct: 100,
            incidents: 0,
            outage_minutes: 0,
          }))}
        />
      )
      const [first, second, third] = within(
        screen.getByRole('toolbar')
      ).getAllByRole('button')
      expect(first).toHaveAccessibleName(/1:00 AM \(GMT-4\)/)
      expect(second).toHaveAccessibleName(/1:00 AM \(GMT-5\)/)
      expect(third).toHaveAccessibleName('Nov 1, 2026, 2:00 AM, 100.00%')
    } finally {
      if (previousTimezone === undefined) delete process.env.TZ
      else process.env.TZ = previousTimezone
    }
  })

  it('updates point dates and fixed-precision rates on language change and reveals them on hover and tap', async () => {
    const user = userEvent.setup()
    i18next.addResourceBundle('ru', 'translation', ru.translation)
    i18next.addResourceBundle('invalid_language', 'translation', {
      'Success rate': 'Success rate',
    })
    try {
      renderModelDetails()
      await act(() => i18next.changeLanguage('ru'))
      expect(screen.getByText('99,01 %')).toBeVisible()
      const toolbar = screen.getByRole('toolbar', {
        name: /Доступность.*24.*100,00/,
      })
      const point = within(toolbar).getByRole('button')
      const timestamp = new Date(windowStart * 1000)
      const russianDate = new Intl.DateTimeFormat('ru', {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(timestamp)
      expect(point).toHaveAccessibleName(`${russianDate}, 100,00\u00a0%`)
      await user.hover(point)
      expect(await screen.findByRole('tooltip')).toHaveTextContent(russianDate)
      await user.unhover(point)
      await waitFor(() =>
        expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
      )
      await user.pointer([
        { keys: '[TouchA>]', target: point },
        { keys: '[/TouchA]' },
      ])
      fireEvent.mouseLeave(point, { relatedTarget: document.body })
      expect(await screen.findByRole('tooltip')).toHaveTextContent('100,00 %')
      await user.pointer([
        { keys: '[TouchA>]', target: document.body },
        { keys: '[/TouchA]' },
      ])
      await waitFor(() =>
        expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
      )
      await act(() => i18next.changeLanguage('invalid_language'))
      const fallbackPercent = new Intl.NumberFormat(undefined, {
        style: 'percent',
        minimumFractionDigits: 2,
      }).format(1)
      expect(
        screen.getByRole('toolbar', {
          name: `Availability (last 24h), ${fallbackPercent}`,
        })
      ).toBeVisible()
    } finally {
      await act(() => i18next.changeLanguage('en'))
      i18next.removeResourceBundle('ru', 'translation')
      i18next.removeResourceBundle('invalid_language', 'translation')
    }
  })

  it('keeps an empty summary unknown instead of inventing a zero success rate', () => {
    client.setQueryData(['dashboard-perf-metrics-summary', 24], {
      success: true,
      data: { models: [], summary: null },
    })
    render(
      <QueryClientProvider client={client}>
        <PerformanceHealthPanel />
      </QueryClientProvider>
    )
    expect(screen.getAllByText('—')).toHaveLength(3)
    expect(
      screen.getByText('No performance data available')
    ).toBeInTheDocument()
    expect(screen.queryByText('0.00%')).not.toBeInTheDocument()
  })
})
