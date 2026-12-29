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
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { toast } from 'sonner'
import { beforeEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'
import { formatTimestampToDate } from '@/lib/format'

import { SettingsPageProvider } from '../../components/settings-page-context'
import { LogSettingsSection } from '../log-settings-section'
import { PerformanceSection } from '../performance-section'
import { ServerLogFiles } from '../server-log-files'

function Fixture({ retention = 30 }: { retention?: number }) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  return (
    <>
      <div ref={setContainer} />
      <SettingsPageProvider actionsContainer={container}>
        <LogSettingsSection
          defaultValues={{
            LogConsumeEnabled: true,
            'log_setting.user_export_enabled': true,
            'log_setting.max_range_days': 30,
            'system_task_setting.retention_days': retention,
          }}
        />
      </SettingsPageProvider>
    </>
  )
}

async function renderSettings() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <Fixture />
    </QueryClientProvider>
  )
  return screen.findByRole('spinbutton', {
    name: 'Longest log time range (days)',
  })
}

function renderPerformance() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SettingsPageProvider actionsContainer={null}>
        <PerformanceSection
          defaultValues={{
            'performance_setting.disk_cache_enabled': false,
            'performance_setting.disk_cache_threshold_mb': 1,
            'performance_setting.disk_cache_max_size_mb': 100,
            'performance_setting.disk_cache_path': '',
            'performance_setting.monitor_enabled': false,
            'performance_setting.monitor_cpu_threshold': 90,
            'performance_setting.monitor_memory_threshold': 90,
            'performance_setting.monitor_disk_threshold': 90,
          }}
        />
      </SettingsPageProvider>
    </QueryClientProvider>
  )
}

beforeEach(() => {
  vi.spyOn(api, 'get').mockImplementation(async (url) => ({
    data: {
      success: true,
      data:
        url === '/api/performance/logs'
          ? { enabled: true, log_dir: '/var/log/supermind', file_count: 12 }
          : null,
    },
  }))
  vi.spyOn(api, 'put').mockResolvedValue({ data: { success: true } })
})

test('the page shows the log modules in order, each with its own controls', async () => {
  await renderSettings()

  expect(
    screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)
  ).toEqual([
    'Log recording',
    'Log search and export',
    'System task records',
    'Clean history logs',
    'Server Log Management',
  ])
  const recording = screen.getByRole('group', { name: 'Log recording' })
  expect(within(recording).getAllByRole('switch')).toHaveLength(1)
  expect(
    within(recording).getByRole('switch', { name: 'Record request usage' })
  ).toBeVisible()
  const search = screen.getByRole('group', { name: 'Log search and export' })
  expect(
    within(search).getByRole('switch', { name: 'Allow users to export logs' })
  ).toBeVisible()
  const range = within(search).getByRole('spinbutton', {
    name: 'Longest log time range (days)',
  })
  expect(range).toBeVisible()
  expect(range.closest('[data-slot=form-item]')).toHaveAttribute(
    'data-settings-form-span',
    'full'
  )
  const tasks = screen.getByRole('group', { name: 'System task records' })
  expect(
    within(tasks).getByRole('spinbutton', {
      name: 'Keep finished tasks for (days)',
    })
  ).toHaveValue(30)
  const cleanup = screen.getByRole('group', { name: 'Clean history logs' })
  expect(
    within(cleanup).getByRole('button', { name: 'Clean logs' })
  ).toBeVisible()
  const server = screen.getByRole('group', { name: 'Server Log Management' })
  const mode = await within(server).findByRole('combobox', {
    name: 'Cleanup Mode',
  })
  expect(mode).toHaveTextContent('By file count')
  expect(
    within(server).getByRole('spinbutton', { name: 'Files to Retain' })
  ).toBeVisible()
  expect(
    await within(server).findByRole('button', { name: 'Clean Up Log Files' })
  ).toBeVisible()
})

test('log cleanup requires whole counts and validates the limit for the selected mode', async () => {
  const user = userEvent.setup()
  await renderSettings()
  const field = await screen.findByRole('spinbutton', {
    name: 'Files to Retain',
  })
  const clean = screen.getByRole('button', { name: 'Clean Up Log Files' })
  for (const value of ['', '1.5', '0', '1001']) {
    fireEvent.change(field, { target: { value } })
    expect(clean).toBeDisabled()
    expect(field).toHaveAccessibleDescription(
      'Enter a whole number from 1 to 1000.'
    )
  }
  await user.click(screen.getByRole('combobox', { name: 'Cleanup Mode' }))
  await user.click(
    await screen.findByRole('option', { name: 'Retain last N days' })
  )
  expect(clean).toBeEnabled()
  fireEvent.change(field, { target: { value: '3651' } })
  expect(clean).toBeDisabled()
  fireEvent.change(field, { target: { value: '3650' } })
  await user.click(clean)
  expect(await screen.findByRole('alertdialog')).toHaveTextContent('3650')
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
})

test('confirming a history cleanup starts the task and shows its progress in that module', async () => {
  const user = userEvent.setup()
  vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: {
        task_id: 'systask_1',
        status: 'running',
        state: { total: 40, processed: 10, progress: 25, remaining: 30 },
      },
    },
  })
  await renderSettings()
  const cleanup = screen.getByRole('group', { name: 'Clean history logs' })

  await user.click(within(cleanup).getByRole('button', { name: 'Clean logs' }))
  await user.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', {
      name: 'Delete logs',
    })
  )

  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith(
      '/api/system-task/log-cleanup',
      null,
      { params: { target_timestamp: expect.any(Number) } }
    )
  )
  expect(
    await within(cleanup).findByText('10 of 40 log entries processed.')
  ).toBeVisible()
  expect(
    within(cleanup).getByRole('button', { name: 'Cleaning...' })
  ).toBeDisabled()
})

test('identifies an already running cleanup for a different date without claiming another deletion started', async () => {
  const cutoff = 1_700_000_000
  const user = userEvent.setup()
  const success = vi.spyOn(toast, 'success')
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      success: true,
      data: {
        task_id: 'cleanup-earlier',
        status: 'running',
        payload: { target_timestamp: cutoff, batch_size: 100 },
        state: { total: 16, processed: 4, progress: 25, remaining: 12 },
      },
    },
  })
  await renderSettings()
  const cleanup = screen.getByRole('group', { name: 'Clean history logs' })
  await user.click(within(cleanup).getByRole('button', { name: 'Clean logs' }))
  await user.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', {
      name: 'Delete logs',
    })
  )
  expect(
    await within(cleanup).findByText('4 of 16 log entries processed.')
  ).toBeVisible()
  expect(within(cleanup).getByRole('alert')).toHaveTextContent(
    'No new cleanup was started.'
  )
  expect(
    within(cleanup).getByText(new RegExp(formatTimestampToDate(cutoff)))
  ).toBeVisible()
  expect(success).not.toHaveBeenCalledWith('Log cleanup task started.')
  expect(
    within(cleanup).getByRole('button', { name: 'Cleaning...' })
  ).toBeDisabled()
  expect(post).toHaveBeenCalledTimes(1)
})

test('saving sends only the log export settings that changed', async () => {
  const user = userEvent.setup()
  const days = await renderSettings()
  expect(days).toHaveValue(30)

  await user.click(
    screen.getByRole('switch', { name: 'Allow users to export logs' })
  )
  fireEvent.change(days, { target: { value: '90' } })
  await user.click(screen.getByRole('button', { name: 'Save' }))

  await waitFor(() => expect(api.put).toHaveBeenCalledTimes(2))
  expect(api.put).toHaveBeenCalledWith('/api/option/', {
    key: 'log_setting.user_export_enabled',
    value: false,
  })
  expect(api.put).toHaveBeenCalledWith('/api/option/', {
    key: 'log_setting.max_range_days',
    value: 90,
  })
})

test('a time range under one day shows a field error and is not saved', async () => {
  const user = userEvent.setup()
  const days = await renderSettings()

  fireEvent.change(days, { target: { value: '0' } })
  await user.click(screen.getByRole('button', { name: 'Save' }))

  await waitFor(() => expect(days).toHaveAttribute('aria-invalid', 'true'))
  expect(api.put).not.toHaveBeenCalled()
})

test('a retention edit back to the original day count survives a delayed save', async () => {
  const client = new QueryClient()
  const view = (days: number) => (
    <QueryClientProvider client={client}>
      <Fixture retention={days} />
    </QueryClientProvider>
  )
  let release!: () => void
  const pending = new Promise<void>((resolve) => (release = resolve))
  vi.mocked(api.put).mockImplementationOnce(async () => {
    await pending
    return { data: { success: true } }
  })
  const { rerender } = render(view(30))
  const input = screen.getByRole('spinbutton', {
    name: 'Keep finished tasks for (days)',
  })
  const save = () =>
    userEvent.click(screen.getByRole('button', { name: 'Save' }))
  fireEvent.change(input, { target: { value: '49' } })
  await save()
  await waitFor(() => expect(api.put).toHaveBeenCalledOnce())
  fireEvent.change(input, { target: { value: '30' } })
  rerender(view(49))
  release()
  await screen.findByRole('button', { name: 'Save' })
  expect(input).toHaveValue(30)
  await save()
  await waitFor(() => expect(api.put).toHaveBeenCalledTimes(2))
  expect(api.put).toHaveBeenLastCalledWith('/api/option/', {
    key: 'system_task_setting.retention_days',
    value: 30,
  })
})

test('the task retention saves whole days and rejects less than one day', async () => {
  const user = userEvent.setup()
  await renderSettings()
  const retention = screen.getByRole('spinbutton', {
    name: 'Keep finished tasks for (days)',
  })
  const save = screen.getByRole('button', { name: 'Save' })

  fireEvent.change(retention, { target: { value: '0' } })
  await user.click(save)
  await waitFor(() => expect(retention).toHaveAttribute('aria-invalid', 'true'))
  expect(api.put).not.toHaveBeenCalled()

  fireEvent.change(retention, { target: { value: '7' } })
  await user.click(save)
  await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))
  expect(api.put).toHaveBeenCalledWith('/api/option/', {
    key: 'system_task_setting.retention_days',
    value: 7,
  })
})

test.each([
  [
    'Clean Up Log Files',
    'Confirm Cleanup',
    '/api/performance/logs?mode=by_count&value=10',
  ],
  ['Clean up inactive cache', 'Confirm', '/api/performance/disk_cache'],
])(
  'closes %s once after success and keeps a failed cleanup retryable',
  async (openLabel, confirmLabel, endpoint) => {
    const user = userEvent.setup()
    let finish!: () => void
    const pending = new Promise<void>((resolve) => {
      finish = resolve
    })
    const request = vi
      .spyOn(api, 'delete')
      .mockResolvedValueOnce({
        data: { success: false, message: 'Cleanup failed' },
      })
      .mockImplementationOnce(async () => {
        await pending
        return {
          data: { success: true, data: { deleted_count: 1, freed_bytes: 100 } },
        }
      })
    if (openLabel === 'Clean Up Log Files') {
      await renderSettings()
    } else {
      renderPerformance()
    }
    const trigger = await screen.findByRole('button', { name: openLabel })
    const refresh = screen.getByRole('button', {
      name: openLabel === 'Clean Up Log Files' ? 'Refresh' : 'Refresh Stats',
    })
    await waitFor(() => expect(trigger).toBeEnabled())
    await user.click(trigger)
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Cancel',
      })
    )
    await waitFor(() => expect(trigger).toHaveFocus())
    expect(request).not.toHaveBeenCalled()
    await user.keyboard('{Enter}')
    const modal = within(await screen.findByRole('alertdialog'))
    const confirm = () => modal.getByRole('button', { name: confirmLabel })
    await user.click(confirm())
    expect(request).toHaveBeenCalledWith(endpoint)
    await waitFor(() => expect(confirm()).toBeEnabled())
    await user.click(confirm())
    expect(confirm()).toBeDisabled()
    await user.keyboard('{Enter}')
    expect(request).toHaveBeenCalledTimes(2)
    let releaseRead!: () => void
    const readPending = new Promise<void>((resolve) => {
      releaseRead = resolve
    })
    vi.mocked(api.get).mockImplementationOnce(async () => {
      await readPending
      if (openLabel === 'Clean Up Log Files') {
        return {
          data: { success: true, data: { enabled: true, file_count: 12 } },
        }
      }
      throw new Error('Statistics unavailable')
    })
    finish()
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await waitFor(() => expect(refresh).toHaveFocus())
    expect(trigger).toBeDisabled()
    fireEvent.click(trigger)
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(request).toHaveBeenCalledTimes(2)
    releaseRead()
    await waitFor(() => expect(trigger).toBeEnabled())
    await user.tab()
    expect(
      openLabel === 'Clean Up Log Files'
        ? screen.getByRole('combobox', { name: 'Cleanup Mode' })
        : trigger
    ).toHaveFocus()
  }
)

test('server log cleanup follows the refreshed file count and selected retention', async () => {
  const user = userEvent.setup()
  let fileCount = 0
  vi.mocked(api.get).mockImplementation(async () => ({
    data: { success: true, data: { enabled: true, file_count: fileCount } },
  }))
  const del = vi.spyOn(api, 'delete').mockImplementation(async () => {
    fileCount = 0
    return {
      data: { success: true, data: { deleted_count: 5, freed_bytes: 0 } },
    }
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ServerLogFiles />
    </QueryClientProvider>
  )
  const clean = await screen.findByRole('button', {
    name: 'Clean Up Log Files',
  })
  const refresh = screen.getByRole('button', { name: 'Refresh' })
  expect(clean).toBeDisabled()
  await user.click(clean)
  expect(screen.queryByRole('alertdialog')).toBeNull()

  vi.mocked(api.get).mockRejectedValueOnce(new Error('Statistics unavailable'))
  await user.click(refresh)
  await waitFor(() => expect(clean).toBeEnabled())
  fileCount = 10
  await user.click(refresh)
  await waitFor(() => expect(clean).toBeDisabled())

  await user.click(screen.getByRole('combobox', { name: 'Cleanup Mode' }))
  await user.click(
    await screen.findByRole('option', { name: 'Retain last N days' })
  )
  expect(clean).toBeEnabled()
  await user.click(clean)
  expect(del).not.toHaveBeenCalled()
  await user.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', {
      name: 'Confirm Cleanup',
    })
  )
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  expect(del).toHaveBeenCalledWith(
    '/api/performance/logs?mode=by_days&value=10'
  )
  await waitFor(() => expect(clean).toBeDisabled())
  await waitFor(() => expect(refresh).toHaveFocus())
})

test('performance maintenance uses directory entries and both resettable hit counters', async () => {
  const user = userEvent.setup()
  let exists = true
  let files = 0
  let memoryHits = 0
  let diskHits = 0
  vi.mocked(api.get).mockImplementation(async () => ({
    data: {
      success: true,
      data: {
        disk_cache_info: {
          path: '/cache',
          exists,
          file_count: files,
          total_size: 0,
        },
        cache_stats: {
          active_disk_files: 0,
          current_disk_usage_bytes: 0,
          disk_cache_hits: diskHits,
          memory_cache_hits: memoryHits,
        },
      },
    },
  }))
  const del = vi.spyOn(api, 'delete').mockImplementation(async () => {
    files = 0
    return { data: { success: true } }
  })
  const post = vi.spyOn(api, 'post').mockImplementation(async () => {
    diskHits = 0
    return { data: { success: true } }
  })
  renderPerformance()
  const clean = screen.getByRole('button', { name: 'Clean up inactive cache' })
  const reset = screen.getByRole('button', { name: 'Reset Stats' })
  const refresh = screen.getByRole('button', { name: 'Refresh Stats' })
  await waitFor(() => expect(clean).toBeDisabled())
  expect(reset).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Run GC' })).toBeEnabled()
  await user.click(clean)
  expect(screen.queryByRole('alertdialog')).toBeNull()
  vi.mocked(api.get).mockRejectedValueOnce(new Error('Statistics unavailable'))
  await user.click(refresh)
  await waitFor(() => expect(clean).toBeEnabled())
  expect(reset).toBeEnabled()

  exists = false
  memoryHits = 1
  await user.click(refresh)
  await waitFor(() => expect(screen.getByText('1')).toBeInTheDocument())
  expect(clean).toBeEnabled()
  expect(reset).toBeEnabled()

  exists = true
  files = 1
  memoryHits = 0
  diskHits = 1
  await user.click(refresh)
  reset.focus()
  await user.keyboard('{Enter}')
  expect(post).toHaveBeenCalledWith('/api/performance/reset_stats')
  await waitFor(() => expect(refresh).toHaveFocus())
  await waitFor(() => expect(reset).toBeDisabled())
  await user.click(clean)
  expect(del).not.toHaveBeenCalled()
  await user.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', {
      name: 'Confirm',
    })
  )
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  expect(del).toHaveBeenCalledWith('/api/performance/disk_cache')
  await waitFor(() => expect(clean).toBeDisabled())
  await waitFor(() => expect(refresh).toHaveFocus())
})
