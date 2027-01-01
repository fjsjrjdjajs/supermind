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
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Toaster } from 'sonner'
import { afterEach, expect, it, vi } from 'vitest'

import { api, type ApiRequestConfig } from '@/lib/api'

import { SystemTasksPanel } from '../components/system-tasks-panel'

const task = {
  id: 1,
  task_id: 'history-task',
  type: 'model_update',
  status: 'succeeded',
  created_at: 100,
  updated_at: 200,
  locked_by: 'history-runner',
}

function renderPanel() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <SystemTasksPanel />
      <Toaster />
    </QueryClientProvider>
  )
  return client
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it('filters scheduled model test history on the server and resets pagination without hiding active tasks', async () => {
  const get = vi
    .spyOn(api, 'get')
    .mockImplementation(async (_url, config?: ApiRequestConfig) => {
      if (config?.params?.scope === 'active') {
        return {
          data: {
            success: true,
            data: [
              {
                ...task,
                type: 'model_performance_test',
                task_id: 'active',
                status: 'running',
                locked_by: 'active-runner',
              },
            ],
            total: 1,
          },
        }
      }
      return { data: { success: true, data: [task], total: 21 } }
    })
  const client = renderPanel()
  await screen.findByRole('combobox', { name: 'Type' })
  await userEvent.click(
    await screen.findByRole('button', { name: 'Go to next page' })
  )
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith(
      '/api/system-task/list',
      expect.objectContaining({
        params: expect.objectContaining({ scope: 'history', offset: 20 }),
      })
    )
  )
  expect(
    screen.getByRole('cell', { name: /Scheduled model performance test/ })
  ).toBeVisible()
  const type = screen.getByRole('combobox', { name: 'Type' })
  type.focus()
  await userEvent.keyboard('{Enter}')
  await userEvent.click(
    await screen.findByRole('option', {
      name: 'Scheduled model performance test',
    })
  )
  expect(type).toHaveTextContent('Scheduled model performance test')
  await userEvent.click(screen.getByRole('combobox', { name: 'Status' }))
  await userEvent.click(await screen.findByRole('option', { name: 'failed' }))
  await waitFor(() =>
    expect(get).toHaveBeenLastCalledWith(
      '/api/system-task/list',
      expect.objectContaining({
        params: expect.objectContaining({
          scope: 'history',
          type: 'model_performance_test',
          status: 'failed',
          offset: 0,
        }),
      })
    )
  )
  expect(screen.getByText('active-runner')).toBeVisible()
  client.clear()
})

it('distinguishes a completed sweep from the outcome of its individual model tests', async () => {
  vi.spyOn(api, 'get').mockImplementation(
    async (_url, config?: ApiRequestConfig) => {
      const data =
        config?.params?.scope === 'history'
          ? [
              {
                ...task,
                type: 'model_performance_test',
                result: {
                  attempted: 29,
                  succeeded: 27,
                  failed: 1,
                  unmeasured: 1,
                  skipped: 2,
                },
              },
            ]
          : []
      return { data: { success: true, data, total: data.length } }
    }
  )
  const client = renderPanel()
  expect(
    await screen.findByText(
      'Passed: 27 · Failed: 1 · No measurement: 1 · Skipped: 2'
    )
  ).toBeVisible()
  client.clear()
})

it('omits empty executor fields in a complete table but not on a partial history page', async () => {
  vi.spyOn(api, 'get').mockImplementation(
    async (_url, config?: ApiRequestConfig) => ({
      data: {
        success: true,
        data: [{ ...task, locked_by: '', state: { progress: 0 } }],
        total: config?.params?.scope === 'history' ? 21 : 1,
      },
    })
  )
  const client = renderPanel()
  await waitFor(() => expect(screen.getAllByRole('table')).toHaveLength(2))
  const [active, history] = screen.getAllByRole('table')
  const executor = { name: 'Executor' }
  expect(within(active).queryByRole('columnheader', executor)).toBeNull()
  expect(within(history).getByRole('columnheader', executor)).toBeVisible()
  expect(within(active).getByText('0%')).toBeVisible()
  client.clear()
})

it('keeps filters available and disables cleanup when history is empty', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: [], total: 0 },
  })
  const client = renderPanel()
  expect(await screen.findByText('No historical system tasks.')).toBeVisible()
  expect(screen.getByRole('combobox', { name: 'Type' })).toBeEnabled()
  expect(
    screen.getByRole('button', { name: 'Clean task history' })
  ).toBeDisabled()
  client.clear()
})

it('requires confirmation and cleans all matching history pages using the selected filters', async () => {
  vi.spyOn(api, 'get').mockImplementation(
    async (_url, config?: ApiRequestConfig) => ({
      data: {
        success: true,
        data: config?.params?.scope === 'active' ? [] : [task],
        total: 21,
      },
    })
  )
  const remove = vi
    .spyOn(api, 'delete')
    .mockResolvedValue({ data: { success: true, data: { deleted_count: 20 } } })
  const client = renderPanel()
  await userEvent.click(await screen.findByRole('combobox', { name: 'Type' }))
  await userEvent.click(
    await screen.findByRole('option', { name: 'Batch upstream model update' })
  )
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'Clean task history' })
    ).toBeEnabled()
  )
  await userEvent.click(
    screen.getByRole('button', { name: 'Clean task history' })
  )
  const dialog = screen.getByRole('alertdialog')
  expect(within(dialog).getByText(/latest run of each task type/)).toBeVisible()
  expect(remove).not.toHaveBeenCalled()
  await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  expect(remove).not.toHaveBeenCalled()
  await userEvent.click(
    screen.getByRole('button', { name: 'Clean task history' })
  )
  await userEvent.click(
    within(screen.getByRole('alertdialog')).getByRole('button', {
      name: 'Delete',
    })
  )
  await waitFor(() =>
    expect(remove).toHaveBeenCalledWith('/api/system-task/history', {
      params: { type: 'model_update', status: '' },
    })
  )
  await waitFor(() =>
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  )
  client.clear()
})

it('retains the confirmation and shows the server error when cleanup fails', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: [task], total: 1 },
  })
  let finishCleanup!: (response: {
    data: { success: boolean; message: string }
  }) => void
  const response = new Promise<{ data: { success: boolean; message: string } }>(
    (resolve) => {
      finishCleanup = resolve
    }
  )
  vi.spyOn(api, 'delete').mockReturnValue(response)
  const client = renderPanel()
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'Clean task history' })
    ).toBeEnabled()
  )
  await userEvent.click(
    screen.getByRole('button', { name: 'Clean task history' })
  )
  const dialog = screen.getByRole('alertdialog')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
  expect(
    within(dialog).getByRole('button', { name: 'Deleting...' })
  ).toBeDisabled()
  expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeDisabled()
  finishCleanup({
    data: { success: false, message: 'History cleanup unavailable' },
  })
  expect(await screen.findByText('History cleanup unavailable')).toBeVisible()
  expect(within(dialog).getByRole('button', { name: 'Delete' })).toBeEnabled()
  client.clear()
})

it('shows history query failures without hiding active tasks and allows retry', async () => {
  let historyFailed = true
  vi.spyOn(api, 'get').mockImplementation(
    async (_url, config?: ApiRequestConfig) => {
      if (config?.params?.scope === 'history' && historyFailed) {
        return { data: { success: false, message: 'History unavailable' } }
      }
      return {
        data: {
          success: true,
          data: [
            {
              ...task,
              locked_by:
                config?.params?.scope === 'active'
                  ? 'active-runner'
                  : 'history-runner',
            },
          ],
          total: 1,
        },
      }
    }
  )
  const client = renderPanel()
  expect(await screen.findByText('History unavailable')).toBeVisible()
  expect(screen.getByText('active-runner')).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Clean task history' })
  ).toBeDisabled()
  historyFailed = false
  await userEvent.click(
    screen.getByRole('button', { name: /retry|try again/i })
  )
  expect(await screen.findByText('history-runner')).toBeVisible()
  client.clear()
})

it('refreshes history when the last running task finishes', async () => {
  let finished = false
  vi.spyOn(api, 'get').mockImplementation(
    async (_url, config?: ApiRequestConfig) => {
      const active = config?.params?.scope === 'active'
      const data =
        active === finished
          ? []
          : [{ ...task, status: finished ? 'succeeded' : 'running' }]
      return { data: { success: true, data, total: data.length } }
    }
  )
  const client = renderPanel()
  await screen.findByText('No historical system tasks.')
  finished = true
  await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  expect(await screen.findByText('No active system tasks.')).toBeVisible()
  await waitFor(() =>
    expect(
      screen.queryByText('No historical system tasks.')
    ).not.toBeInTheDocument()
  )
  expect(screen.getByText('history-runner')).toBeVisible()
  client.clear()
})

it('loads history once when the page opens', async () => {
  const get = vi
    .spyOn(api, 'get')
    .mockImplementation(async (_url, config?: ApiRequestConfig) => {
      const active = config?.params?.scope === 'active'
      return {
        data: {
          success: true,
          data: active ? [] : [task],
          total: active ? 0 : 1,
        },
      }
    })
  const client = renderPanel()
  expect(await screen.findByText('No active system tasks.')).toBeVisible()
  await waitFor(() => expect(client.isFetching()).toBe(0))

  const historyRequests = get.mock.calls.filter(
    ([, config]) =>
      (config as ApiRequestConfig | undefined)?.params?.scope === 'history'
  )
  expect(historyRequests).toHaveLength(1)
  client.clear()
})

// jsdom has no layout, so this pins the classes that let the controls wrap below
// the description instead of squeezing it to a narrow column on mid-size screens.
it('lets the refresh controls wrap below the description', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: [], total: 0 },
  })
  const client = renderPanel()
  const heading = await screen.findByRole('heading', { name: 'System Tasks' })
  const titleBlock = heading.parentElement
  expect(titleBlock).toHaveClass('min-w-0', 'flex-1', 'basis-80')
  expect(titleBlock?.parentElement).toHaveClass('flex-wrap')
  client.clear()
})

it('keeps history detail, executor, progress and the absolute update time labelled within each narrow row', async () => {
  const taskError = 'The refresh failed on the worker'
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(
    function (this: HTMLElement) {
      return this.textContent === taskError ? 120 : 0
    }
  )
  vi.spyOn(api, 'get').mockImplementation(
    async (_url, config?: ApiRequestConfig) => {
      const data =
        config?.params?.scope === 'history'
          ? [
              {
                ...task,
                status: 'failed',
                error: taskError,
                state: { progress: 72 },
              },
            ]
          : []
      return { data: { success: true, data, total: data.length } }
    }
  )
  const client = renderPanel()
  const row = (await screen.findByText('history-runner')).closest('tr')
  for (const [label, value] of [
    ['Executor', 'history-runner'],
    ['Progress', '72%'],
    ['Detail', taskError],
  ]) {
    expect(row?.querySelector(`[data-label="${label}"]`)).toHaveTextContent(
      value
    )
  }
  const time = row?.querySelector('[data-label="Updated"]')
  expect(time).toHaveTextContent(
    time?.getAttribute('title') ?? 'missing update time'
  )
  const details = screen.getByRole('button', { name: taskError })
  await userEvent.click(details)
  expect(
    within(await screen.findByRole('dialog')).getByText(taskError)
  ).toBeVisible()
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(details).toHaveFocus())
  client.clear()
})
