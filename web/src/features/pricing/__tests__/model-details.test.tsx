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
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { ModelCardGrid } from '../components/model-card-grid'
import { ModelDetailsContent } from '../components/model-details'
import type { PricingModel } from '../types'

vi.mock('@/lib/vchart', () => ({
  VChart: () => null,
  ThemeManager: { registerTheme: vi.fn(), setCurrentTheme: vi.fn() },
}))

const model: PricingModel = {
  id: 1,
  model_name: 'shared-model',
  enable_groups: ['team', 'other'],
  availability: { state: 'listed' },
}

function measured(rate: number) {
  const summary = { success_rate: rate, avg_tps: 0, avg_latency_ms: 0 }
  return {
    data: {
      success: true,
      data: {
        summary,
        groups: [
          {
            group: 'team',
            ...summary,
            avg_ttft_ms: 0,
            series: [{ ...summary, avg_ttft_ms: 0, ts: 1789390800 }],
          },
        ],
        models: [{ ...summary, model_name: model.model_name }],
      },
    },
  }
}

it.each(['cards', 'overview'])(
  'isolates %s measurements when switching groups for the same model',
  async (surface) => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    let finishRequest = () => {}
    const waiting = new Promise<void>((resolve) => {
      finishRequest = resolve
    })
    const probes = measured(0).data.data
    const channel_tests = {
      ...probes,
      sample_count: 2,
      models: probes.models.map((row) => ({ ...row, sample_count: 2 })),
    }
    const traffic = measured(88).data.data
    const both = {
      data: { success: true, data: { ...traffic, channel_tests } },
    }
    const testsOnly = {
      data: {
        success: true,
        data: { summary: null, models: [], groups: [], channel_tests },
      },
    }
    const request = vi
      .spyOn(api, 'get')
      .mockResolvedValueOnce(both)
      .mockImplementationOnce(() => waiting.then(() => testsOnly))
      .mockRejectedValueOnce(
        Object.assign(new Error('Forbidden'), { response: { status: 403 } })
      )
    const view = (group: string) => (
      <QueryClientProvider client={client}>
        {surface === 'cards' ? (
          <ModelCardGrid
            models={[model]}
            selectedGroup={group}
            onModelClick={vi.fn()}
          />
        ) : (
          <ModelDetailsContent
            model={model}
            selectedGroup={group}
            groupRatio={{}}
            usableGroup={{}}
            endpointMap={{}}
            autoGroups={[]}
            priceRate={1}
            usdExchangeRate={1}
            tokenUnit='M'
          />
        )}
      </QueryClientProvider>
    )
    const endpoint =
      surface === 'cards' ? '/api/perf-metrics/summary' : '/api/perf-metrics'
    const params =
      surface === 'cards'
        ? { hours: 24, recent_model: [model.model_name] }
        : { hours: 24, model: model.model_name }
    const { rerender, unmount } = render(view('all'))
    try {
      expect(await screen.findByText('88.00%')).toBeVisible()
      expect(screen.queryByText('Tests')).toBeNull()
      if (surface === 'overview') {
        await userEvent.click(screen.getByRole('tab', { name: 'Performance' }))
        expect(
          screen.getByRole('button', { name: 'Requests', pressed: true })
        ).toBeVisible()
        const testSource = screen.getByRole('button', { name: 'Tests' })
        testSource.focus()
        await userEvent.keyboard('{Enter}')
        expect(testSource).toHaveAttribute('aria-pressed', 'true')
        expect(screen.getByText('Samples: 2')).toBeVisible()
        expect(screen.queryByText('88.00%')).toBeNull()
        await userEvent.click(screen.getByRole('tab', { name: 'Overview' }))
      }
      expect(request).toHaveBeenLastCalledWith(
        endpoint,
        expect.objectContaining({ params })
      )
      rerender(view('team'))
      expect(screen.queryByText('88.00%')).toBeNull()
      if (surface === 'overview') {
        expect(screen.getByRole('status', { name: 'Loading' })).toBeVisible()
      }
      await waitFor(() =>
        expect(request).toHaveBeenLastCalledWith(
          endpoint,
          expect.objectContaining({
            params: { ...params, group: 'team' },
          })
        )
      )
      await act(async () => {
        finishRequest()
      })
      expect(await screen.findByText('0.00%')).toBeVisible()
      expect(screen.getByText('Tests')).toBeVisible()
      if (surface === 'overview') {
        await userEvent.click(screen.getByRole('tab', { name: 'Performance' }))
        expect(screen.queryByRole('button', { name: 'Requests' })).toBeNull()
        expect(screen.getByText('Samples: 2')).toBeVisible()
        expect(
          screen.getByRole('tabpanel', { name: 'Performance' })
        ).toHaveTextContent('0.00%')
        expect(screen.queryByText('88.00%')).toBeNull()
        await userEvent.click(screen.getByRole('tab', { name: 'Overview' }))
      }
      rerender(view('all'))
      expect(await screen.findByText('88.00%')).toBeVisible()
      expect(request).toHaveBeenCalledTimes(2)
      rerender(view('other'))
      expect(await screen.findByRole('button', { name: 'Retry' })).toBeVisible()
      expect(request).toHaveBeenLastCalledWith(
        endpoint,
        expect.objectContaining({
          params: { ...params, group: 'other' },
        })
      )
      expect(screen.queryByText('0.00%')).toBeNull()
      expect(screen.queryByText('88.00%')).toBeNull()
      expect(
        client
          .getQueriesData({
            queryKey: [
              surface === 'cards' ? 'perf-metrics-summary' : 'perf-metrics',
            ],
          })
          .every(([, data]) => data === null)
      ).toBe(true)
    } finally {
      unmount()
      client.clear()
      request.mockRestore()
    }
  }
)
