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
  focusManager,
  onlineManager,
  QueryClient,
  QueryClientProvider,
  useQuery,
} from '@tanstack/react-query'
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { PerformanceOverview } from '@/features/dashboard/components/models/performance-overview'
import { PerformanceHealthPanel } from '@/features/dashboard/components/overview/performance-health-panel'
import { performanceSummaryQueryOptions } from '@/features/dashboard/lib/overview-queries'
import { performanceQueryOptions } from '@/features/performance-metrics/api'
import { ModelDetailsPerformance } from '@/features/pricing/components/model-details-performance'
import { UptimeSparkline } from '@/features/pricing/components/model-details-uptime-sparkline'
import { usePricingData } from '@/features/pricing/hooks/use-pricing-data'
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

function OverviewMetrics() {
  const query = useQuery(performanceSummaryQueryOptions)
  return <PerformanceHealthPanel query={query} />
}

function renderModelDetails(measurements = groups) {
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
      groups: measurements,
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
  it('keeps unrequested metrics pending while offline', () => {
    onlineManager.setOnline(false)
    try {
      render(
        <QueryClientProvider client={client}>
          <OverviewMetrics />
          <ModelDetailsPerformance
            model={{
              id: 1,
              model_name: 'offline',
              enable_groups: ['team'],
              availability: { state: 'listed' },
            }}
          />
        </QueryClientProvider>
      )
      expect(
        screen.queryByText(/No measurements in the last 24 hours/)
      ).toBeNull()
      expect(
        screen.getByRole('region', { name: 'Performance health' })
      ).toHaveAttribute('aria-busy', 'true')
      expect(screen.queryByText('No performance data available')).toBeNull()
      expect(screen.getByRole('status', { name: 'Loading' })).toBeVisible()
    } finally {
      client.clear()
      onlineManager.setOnline(true)
    }
  })

  it('refreshes an expired window when the user returns to the tab', async () => {
    vi.useFakeTimers()
    client.setDefaultOptions({ queries: { refetchOnWindowFocus: false } })
    const request = vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: { groups: [], summary: null } },
    })
    try {
      renderModelDetails()
      expect(screen.getByText('99.01%')).toBeVisible()
      act(() => focusManager.setFocused(false))
      vi.setSystemTime(new Date(Date.now() + 2 * 86400_000))
      await act(async () => {
        focusManager.setFocused(true)
        await vi.advanceTimersByTimeAsync(1)
      })
      expect(request).toHaveBeenCalledTimes(1)
      expect(screen.queryByText('99.01%')).toBeNull()
    } finally {
      focusManager.setFocused(undefined)
      vi.useRealTimers()
    }
  })

  it.each([true, false])(
    'refreshes provider status on focus only for live catalog views (live=%s)',
    async (live) => {
      vi.useFakeTimers()
      client.setDefaultOptions({ queries: { refetchOnWindowFocus: false } })
      client.setQueryData(['status'], { price: 1 })
      const request = vi.spyOn(api, 'get').mockResolvedValue({
        data: { success: true, data: [], vendors: [] },
      })
      try {
        renderHook(() => usePricingData(true, { refreshAvailability: live }), {
          wrapper: ({ children }) => (
            <QueryClientProvider client={client}>
              {children}
            </QueryClientProvider>
          ),
        })
        await act(() => vi.advanceTimersByTimeAsync(1))
        expect(request).toHaveBeenCalledWith('/api/pricing')
        request.mockClear()
        act(() => focusManager.setFocused(false))
        vi.setSystemTime(new Date(Date.now() + 120_000))
        await act(async () => {
          focusManager.setFocused(true)
          await vi.advanceTimersByTimeAsync(1)
        })
        expect(
          request.mock.calls.filter(([url]) => url === '/api/pricing')
        ).toHaveLength(live ? 1 : 0)
      } finally {
        focusManager.setFocused(undefined)
        vi.useRealTimers()
      }
    }
  )

  it('keeps the throughput unit in the heading, even for large values', () => {
    renderModelDetails([{ ...groups[0], avg_tps: 152400 }])
    const table = within(screen.getByRole('table'))
    expect(
      table.getByRole('columnheader', { name: 'Throughput short' })
    ).toBeVisible()
    expect(table.getByRole('cell', { name: '152.4K' })).toBeVisible()
  })

  it('omits unmeasured group metrics but preserves a measured zero success rate', () => {
    renderModelDetails([groups[1]])
    expect(
      screen.queryByRole('columnheader', { name: 'Throughput short' })
    ).toBeNull()
    expect(
      screen.queryByRole('columnheader', { name: 'First response chunk' })
    ).toBeNull()
    expect(
      screen.getByRole('columnheader', { name: 'Average latency' })
    ).toBeVisible()
    expect(
      screen.getByRole('columnheader', { name: 'Success rate' })
    ).toBeVisible()
  })

  it.each([OverviewMetrics, PerformanceOverview])(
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
        signal: expect.any(AbortSignal),
        disableDuplicate: true,
      })
      expect(screen.queryByText('50.00%')).not.toBeInTheDocument()
      expect(screen.getByText('1.01s')).toBeVisible()
      expect(
        screen.getByRole('heading', { name: 'Performance health', level: 2 })
      ).toBeVisible()
      expect(
        screen.getByText('Success rates for the most-used models')
      ).toBeVisible()
      const cells = screen.getByText('Success rate').closest('.grid-cols-1')
      expect(cells).toHaveClass(
        'grid-cols-1',
        '@min-[40rem]/performance:grid-cols-3'
      )
      expect(cells?.parentElement).toHaveClass(
        '@min-[76rem]/performance:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]'
      )
      expect(cells).toContainElement(screen.getByText('Average latency'))
      const throughput = screen.getByText('Throughput')
      expect(cells).toContainElement(throughput)
      // Enlarged text on a narrow phone needs the whole line for the value.
      const metric = throughput.closest('.grid')
      expect(metric).toHaveClass('@max-[17rem]/performance:grid-cols-1')
      expect(metric?.querySelector('.tabular-nums')).toHaveClass(
        '@max-[17rem]/performance:text-start'
      )
    }
  )

  it('keeps current traffic visible when only the channel tests failed to load', async () => {
    const data = {
      models: [{ ...summary, model_name: 'customer-model' }],
      summary,
    }
    client.setQueryData(['dashboard-perf-metrics-summary', 24], {
      success: true,
      data: { ...data, channel_tests_unavailable: true },
    })
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      data: { success: true, data },
    })
    render(
      <QueryClientProvider client={client}>
        <OverviewMetrics />
      </QueryClientProvider>
    )

    expect(screen.getByText('customer-model')).toBeVisible()
    const warning = screen.getByRole('alert')
    expect(warning).toHaveTextContent('Could not load channel test results.')
    await userEvent.click(
      within(warning).getByRole('button', { name: 'Retry' })
    )
    await waitFor(() => expect(warning).not.toBeInTheDocument())
    expect(screen.getByText('customer-model')).toBeVisible()
  })

  it.each([OverviewMetrics, PerformanceOverview])(
    'keeps the previous measurements on a transient error but hides them if access is denied',
    async (Panel) => {
      const key = ['dashboard-perf-metrics-summary', 24]
      const response = {
        success: true,
        data: { models: [{ ...summary, model_name: 'cached-model' }], summary },
      }
      client.setQueryData(key, response)
      const request = vi
        .spyOn(api, 'get')
        .mockRejectedValueOnce({ response: { status: 503 } })
        .mockResolvedValueOnce({ data: response })
        .mockRejectedValueOnce({ response: { status: 403 } })
        .mockRejectedValueOnce({ response: { status: 503 } })
        .mockResolvedValueOnce({ data: response })
      render(
        <QueryClientProvider client={client}>
          <Panel />
        </QueryClientProvider>
      )
      expect(screen.getByText('cached-model')).toBeVisible()
      await client.refetchQueries({ queryKey: key })
      const warning = await screen.findByRole('alert')
      expect(warning).toHaveTextContent('Showing the last available data.')
      expect(screen.getByText('cached-model')).toBeVisible()
      await userEvent.click(
        within(warning).getByRole('button', { name: 'Retry' })
      )
      await waitFor(() => expect(warning).not.toBeInTheDocument())
      expect(screen.getByText('cached-model')).toBeVisible()
      await client.refetchQueries({ queryKey: key })
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Could not load performance metrics.'
      )
      expect(screen.queryByText('cached-model')).toBeNull()
      await client.refetchQueries({ queryKey: key })
      await waitFor(() => expect(request).toHaveBeenCalledTimes(4))
      expect(client.getQueryData(key)).toBeNull()
      expect(screen.queryByText('cached-model')).toBeNull()
      await client.refetchQueries({ queryKey: key })
      expect(await screen.findByText('cached-model')).toBeVisible()
    }
  )

  it.each([401, 403])(
    'discards cached catalog pages when the model details return %i',
    async (status) => {
      const dashboard = ['dashboard-perf-metrics-summary', 24]
      const page = ['perf-metrics-summary', 24, ['test-model']]
      const snapshot = { success: true, data: { models: [], summary } }
      client.setQueryData(dashboard, snapshot)
      client.setQueryData(page, snapshot)
      vi.spyOn(api, 'get').mockRejectedValue({ response: { status } })
      renderModelDetails()
      await client.refetchQueries({ queryKey: ['perf-metrics', 'test-model'] })
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Could not load performance metrics.'
      )
      expect(screen.queryByText('99.01%')).not.toBeInTheDocument()
      expect(client.getQueryData(page)).toBeNull()
      expect(client.getQueryData(dashboard)).toEqual(
        status === 401 ? null : snapshot
      )
    }
  )

  it.each(['already denied', 'still loading'])(
    'keeps a denied catalog private and retryable when model details are %s',
    async (state) => {
      const key = ['perf-metrics', 'test-model']
      renderModelDetails()
      const snapshot = client.getQueryData(key)
      const denied = { response: { status: 403 } }
      let finish!: () => void
      const pending = new Promise<void>((resolve) => {
        finish = resolve
      })
      const request = vi.spyOn(api, 'get')
      if (state === 'already denied') {
        request.mockRejectedValueOnce(denied)
      } else {
        request.mockReturnValueOnce(pending.then(() => ({ data: snapshot })))
      }
      request.mockResolvedValueOnce({ data: snapshot })
      const details = client.refetchQueries({ queryKey: key })
      if (state === 'already denied') {
        await details
        expect(await screen.findByRole('alert')).toBeVisible()
      }
      const page = performanceQueryOptions(
        ['perf-metrics-summary', 24, ['test-model']],
        () => Promise.reject(denied)
      )
      await expect(client.fetchQuery(page)).rejects.toEqual(denied)
      finish()
      await details
      expect(client.getQueryData(key)).toBeNull()
      const retry = await screen.findByRole('button', { name: 'Retry' })
      expect(screen.queryByText('99.01%')).not.toBeInTheDocument()
      expect(screen.queryByText(/performance data is not yet/i)).toBeNull()
      await userEvent.click(retry)
      expect(await screen.findByText('99.01%')).toBeVisible()
    }
  )

  it('updates the 24-hour models panel after the first sample arrives', async () => {
    vi.useFakeTimers()
    try {
      client.setQueryData(['dashboard-perf-metrics-summary', 24], {
        success: true,
        data: { models: [], summary: null },
      })
      const request = vi.spyOn(api, 'get').mockResolvedValue({
        data: {
          success: true,
          data: { models: [{ ...summary, model_name: 'test-model' }], summary },
        },
      })
      render(
        <QueryClientProvider client={client}>
          <PerformanceOverview />
        </QueryClientProvider>
      )
      expect(
        screen.getByText('Performance metrics for the last 24 hours')
      ).toBeVisible()
      expect(screen.getByText(/No measurements yet/)).toBeVisible()
      expect(screen.queryByText('0.00%')).not.toBeInTheDocument()
      await act(() => vi.advanceTimersByTimeAsync(60_001))
      expect(request).toHaveBeenCalledWith('/api/data/perf-metrics/summary', {
        params: { hours: 24 },
        signal: expect.any(AbortSignal),
        disableDuplicate: true,
      })
      expect(screen.getByText('test-model')).toBeVisible()
      expect(screen.queryByText(/No measurements yet/)).not.toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('refreshes an open performance tab after the first model request', async () => {
    vi.useFakeTimers()
    try {
      client.setQueryData(['perf-metrics', 'test-model'], {
        success: true,
        data: { groups: [], summary: null, series: [] },
      })
      vi.spyOn(api, 'get').mockResolvedValue({
        data: {
          success: true,
          data: {
            groups,
            summary,
            series: groups[0].series,
            window_start: windowStart,
            window_end: windowEnd,
          },
        },
      })
      render(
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
      expect(
        screen.getByText(
          /Model requests and channel tests provide measurements/
        )
      ).toBeVisible()
      await act(() => vi.advanceTimersByTimeAsync(60_001))
      expect(screen.getByText('99.01%')).toBeVisible()
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows weighted hourly marks in the group strip while keeping the five-minute detail series', async () => {
    const points = [
      groups[0].series[0],
      { ...groups[1].series[0], ts: windowStart + 300 },
    ]
    client.setQueryData(['perf-metrics', 'five-minute-model'], {
      success: true,
      data: {
        model_name: 'five-minute-model',
        summary,
        series: points,
        bucket_seconds: 300,
        window_start: windowStart,
        window_end: windowEnd,
        groups: [
          {
            ...groups[0],
            ...summary,
            series: points,
            hourly_success_series: [
              { ts: windowStart, success_rate: summary.success_rate },
            ],
          },
        ],
      },
    })
    render(
      <QueryClientProvider client={client}>
        <ModelDetailsPerformance
          model={{
            id: 2,
            model_name: 'five-minute-model',
            enable_groups: ['a'],
          }}
        />
      </QueryClientProvider>
    )
    const strip = within(screen.getByRole('toolbar'))
    expect(strip.getAllByRole('button')).toHaveLength(1)
    expect(strip.getByRole('button')).toHaveAccessibleName(/99.01%/)
    await waitFor(() => expect(chart).toHaveBeenCalled())
    const uptime = chart.mock.calls.find(
      ([{ spec }]) => spec.data[0].id === 'uptime'
    )
    expect(
      uptime?.[0].spec.data[0].values.map((point) => point.uptime)
    ).toEqual([100, 0])
  })

  it('offers the original measurements behind a dense weighted hourly chart', async () => {
    const user = userEvent.setup()
    const sample = groups[0].series[0]
    const points = Array.from({ length: 120 }, (_, i) => ({
      ...sample,
      ts: windowStart + i * 60 + (i >= 60 ? 3600 : 0),
      success_rate: i === 1 ? 0 : 100,
    }))
    client.setQueryData(['perf-metrics', 'minute-model'], {
      success: true,
      data: {
        model_name: 'minute-model',
        summary,
        series: points,
        hourly_series: [
          { ...sample, success_rate: summary.success_rate },
          { ...sample, ts: windowStart + 7200 },
        ],
        window_start: windowStart,
        window_end: windowEnd,
        bucket_seconds: 60,
        groups: [{ ...groups[0], ...summary }],
      },
    })
    render(
      <QueryClientProvider client={client}>
        <ModelDetailsPerformance
          model={{ id: 2, model_name: 'minute-model', enable_groups: ['a'] }}
        />
      </QueryClientProvider>
    )
    const history = () =>
      [...chart.mock.calls]
        .reverse()
        .find(([{ spec }]) => spec.data[0].id === 'uptime')?.[0].spec.data[0]
        .values
    const hourly = screen.getByRole('button', { name: 'By hour' })
    expect(hourly).toHaveAttribute('aria-pressed', 'true')
    await waitFor(() =>
      expect(history()).toEqual([
        expect.objectContaining({ uptime: 99.01 }),
        { time: (windowStart + 3600) * 1000, group: undefined },
        expect.objectContaining({ uptime: 100 }),
      ])
    )
    await user.click(screen.getByRole('button', { name: 'By interval' }))
    await waitFor(() => expect(history()).toHaveLength(60))
    const previous = screen.getByRole('button', {
      name: 'Previous hour with measurements',
    })
    const next = screen.getByRole('button', {
      name: 'Next hour with measurements',
    })
    expect(next).toBeDisabled()
    expect(screen.getByRole('combobox', { name: 'Hour' })).toBeVisible()
    expect(history()?.[0].time).toBe((windowStart + 7200) * 1000)
    await user.click(previous)
    expect(previous).toBeDisabled()
    await waitFor(() => expect(history()?.[1].uptime).toBe(0))
    expect(history()?.[0].time).toBe(windowStart * 1000)
    await user.click(next)
    await waitFor(() =>
      expect(history()?.[0].time).toBe((windowStart + 7200) * 1000)
    )
    await user.click(hourly)
    await waitFor(() => expect(history()).toHaveLength(3))
    expect(screen.queryByRole('combobox', { name: 'Hour' })).toBeNull()
    const [overallRate, groupRate] = screen.getAllByText('99.01%')
    expect(overallRate).toBeVisible()
    expect(groupRate).toBeVisible()
  })

  it('keeps the configured time scale and omits the TTFT chart without streaming samples', async () => {
    client.setQueryData(['perf-metrics', 'non-stream'], {
      success: true,
      data: {
        model_name: 'non-stream',
        summary: groups[1],
        series: [
          ...groups[1].series,
          { ...groups[1].series[0], ts: windowStart + 3600 },
        ],
        window_start: windowStart,
        window_end: windowEnd,
        bucket_seconds: 300,
        groups: [groups[1]],
      },
    })
    render(
      <QueryClientProvider client={client}>
        <ModelDetailsPerformance
          model={{ id: 1, model_name: 'non-stream', enable_groups: ['b'] }}
        />
      </QueryClientProvider>
    )
    await waitFor(() => expect(chart).toHaveBeenCalled())
    const specs = chart.mock.calls.map(([props]) => props.spec)
    expect(specs.every((spec) => spec.data[0].id === 'uptime')).toBe(true)
    const trend = specs[0]
    expect(trend.data[0].values.map((value) => value.uptime)).toEqual([
      0,
      undefined,
      0,
    ])
    expect(trend).toHaveProperty(
      'axes.0.max',
      expect.toSatisfy((max: number) => max >= windowEnd * 1000)
    )
    expect(screen.queryByText('First response chunk')).not.toBeInTheDocument()
    expect(
      screen.queryByText('No latency data available')
    ).not.toBeInTheDocument()
  })

  it('shows the weighted success rate and counts measured error intervals without inferring incidents', () => {
    renderModelDetails()
    expect(screen.getByText('99.01%')).toBeVisible()
    expect(screen.queryByText('50.00%')).not.toBeInTheDocument()
    expect(screen.getByText('Intervals with errors in 24h: 1')).toBeVisible()
    expect(screen.queryByText(/incidents?/i)).not.toBeInTheDocument()
  })

  it('feeds the uptime chart from the backend series rather than group averages', async () => {
    renderModelDetails()
    await waitFor(() => expect(chart).toHaveBeenCalled())
    const specs = chart.mock.calls.map(([props]) => props.spec)
    const uptime = specs.find((value) => value.data[0].id === 'uptime')
    const uptimeValues = uptime?.data[0].values.map((value) => value.uptime)
    expect(uptimeValues).toContain(99.01)
    expect(uptimeValues).not.toContain(50)
    expect(uptime).not.toHaveProperty('data.0.values.0.outage')
    expect(uptime).not.toHaveProperty('data.0.values.0.incidents')
  })

  it('shows each group success rate in its own sparkline label', () => {
    renderModelDetails()
    expect(
      screen.getByRole('toolbar', { name: 'Success rate (last 24h), 100.00%' })
    ).toBeVisible()
    expect(
      screen.getByRole('toolbar', { name: 'Success rate (last 24h), 0.00%' })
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
        name: /Доля успешных запросов.*24.*100,00/,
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
          name: `Success rate (last 24h), ${fallbackPercent}`,
        })
      ).toBeVisible()
    } finally {
      await act(() => i18next.changeLanguage('en'))
      i18next.removeResourceBundle('ru', 'translation')
      i18next.removeResourceBundle('invalid_language', 'translation')
    }
  })

  it('keeps test outcomes separate when the dashboard also has customer traffic', async () => {
    const user = userEvent.setup()
    client.setQueryData(['dashboard-perf-metrics-summary', 24], {
      success: true,
      data: {
        summary,
        models: [{ ...summary, model_name: 'customer-model' }],
        channel_tests: {
          summary: { ...summary, success_rate: 0 },
          models: [
            {
              ...summary,
              model_name: 'probe-model',
              success_rate: 0,
              sample_count: 2,
            },
          ],
        },
      },
    })
    render(
      <QueryClientProvider client={client}>
        <OverviewMetrics />
      </QueryClientProvider>
    )
    expect(screen.getByText('customer-model')).toBeVisible()
    expect(screen.queryByText('probe-model')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Tests' }))
    expect(screen.getByText('Test success rate')).toBeVisible()
    expect(screen.getByText('probe-model')).toBeVisible()
    expect(screen.queryByText('customer-model')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Requests' }))
    expect(screen.getByText('customer-model')).toBeVisible()
  })

  it('localizes test success and estimated throughput independently of user traffic', async () => {
    i18next.addResourceBundle('ru', 'translation', ru.translation)
    i18next.addResourceBundle('invalid_language', 'translation', {
      'Test success rate': 'Test success rate',
    })
    client.setQueryData(['dashboard-perf-metrics-summary', 24], {
      success: true,
      data: {
        models: [],
        channel_tests: {
          summary,
          models: [{ ...summary, model_name: 'tested-model', sample_count: 7 }],
        },
      },
    })
    try {
      render(
        <QueryClientProvider client={client}>
          <OverviewMetrics />
        </QueryClientProvider>
      )
      expect(screen.getByText('Test success rate')).toBeVisible()
      expect(screen.getByText(/≈\s*5\.00/)).toBeVisible()
      await act(() => i18next.changeLanguage('ru'))
      expect(screen.getByText('Доля успешных тестов')).toBeVisible()
      expect(screen.queryByText('Доля успешных запросов')).toBeNull()
      expect(screen.getByText(/≈\s*5,00/)).toBeVisible()
      await act(() => i18next.changeLanguage('invalid_language'))
      const fallback = new Intl.NumberFormat(undefined, {
        minimumFractionDigits: 2,
      }).format(5)
      expect(
        screen.getByText(
          (text) => text.includes('≈') && text.includes(fallback)
        )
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
        <OverviewMetrics />
      </QueryClientProvider>
    )
    expect(screen.getAllByText('—')).toHaveLength(3)
    expect(
      screen.getByText('No performance data available')
    ).toBeInTheDocument()
    expect(screen.queryByText('0.00%')).not.toBeInTheDocument()
  })
})
