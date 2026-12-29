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
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { SettingsPageProvider } from '../../components/settings-page-context'
import { ChannelHealthSection } from '../channel-health-section'
import { defaultRequestPolicySettings } from '../defaults'

let client: QueryClient

beforeEach(() => {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
})

afterEach(() => {
  cleanup()
  client.clear()
})

function show() {
  render(
    <QueryClientProvider client={client}>
      <ChannelHealthSection defaultValues={defaultRequestPolicySettings} />
    </QueryClientProvider>
  )
}

function formItemOf(control: HTMLElement) {
  return control.closest('[data-slot=form-item]')
}

describe('channel health layout', () => {
  it('only describes periodic checks as active after enabling them', async () => {
    const user = userEvent.setup()
    show()
    expect(screen.getByText(/^Scheduled tests are off\./)).toBeVisible()
    expect(screen.queryByText(/^Periodically checks/)).not.toBeInTheDocument()
    await user.click(
      screen.getByRole('switch', { name: 'Scheduled channel tests' })
    )
    expect(screen.getByText(/^Periodically checks all channels/)).toBeVisible()
    expect(
      screen.queryByText(/^Scheduled tests are off\./)
    ).not.toBeInTheDocument()
  })

  it('nests only the test mode and interval under the scheduled channel tests switch', () => {
    show()
    const options = screen.getByRole('group', {
      name: 'Scheduled test options',
    })
    expect(within(options).getByRole('combobox')).toHaveTextContent(
      'All channels'
    )
    expect(
      within(options).getByRole('spinbutton', {
        name: 'Test interval (minutes)',
      })
    ).toBeVisible()
    expect(
      within(options).queryByRole('spinbutton', {
        name: 'Channel test concurrency',
      })
    ).not.toBeInTheDocument()
    expect(within(options).queryByRole('switch')).not.toBeInTheDocument()
  })

  it('marks every switch row as full width so it never shares a grid row with an input', () => {
    show()
    for (const name of [
      'Scheduled channel tests',
      'Re-enable on success',
      'Disable on failure',
    ]) {
      expect(formItemOf(screen.getByRole('switch', { name }))).toHaveAttribute(
        'data-settings-form-span',
        'full'
      )
    }
  })

  it('lays out the auto-disable switch, inputs and keyword list in one shared grid', () => {
    show()
    const grid = formItemOf(
      screen.getByRole('switch', { name: 'Disable on failure' })
    )?.parentElement
    expect(grid).toHaveAttribute('data-settings-form-span', 'full')
    expect(grid).toHaveClass('@3xl/settings:grid-cols-2')
    expect(screen.getByRole('region', { name: 'Channel health' })).toHaveClass(
      '@container/settings'
    )
    for (const control of [
      screen.getByRole('spinbutton', {
        name: 'Health check timeout threshold (seconds)',
      }),
      screen.getByRole('textbox', { name: 'Auto-disable status codes' }),
      screen.getByRole('textbox', { name: 'Failure keywords' }),
    ]) {
      expect(formItemOf(control)?.parentElement).toBe(grid)
    }
  })
})

it('keeps the edited concurrency when a saved policy batch refreshes', async () => {
  let release!: () => void
  const write = new Promise<void>((resolve) => {
    release = resolve
  })
  const patch = vi.spyOn(api, 'patch').mockImplementation(async (_, body) => {
    await write
    return { data: { success: true, data: body } }
  })
  const actions = document.createElement('div')
  const page = (count: number, minutes: number) => (
    <QueryClientProvider client={client}>
      <SettingsPageProvider actionsContainer={actions}>
        <ChannelHealthSection
          defaultValues={{
            ...defaultRequestPolicySettings,
            'monitor_setting.auto_test_channel_enabled': true,
            'monitor_setting.auto_test_channel_minutes': minutes,
            'monitor_setting.channel_test_concurrency': count,
          }}
        />
      </SettingsPageProvider>
    </QueryClientProvider>
  )
  const { rerender } = render(page(1, 10))
  const count = screen.getByRole('spinbutton', {
    name: 'Channel test concurrency',
  })
  const interval = screen.getByRole('spinbutton', {
    name: 'Test interval (minutes)',
  })
  const save = within(actions).getByRole('button', { name: 'Save' })
  fireEvent.change(count, { target: { value: '4' } })
  fireEvent.change(interval, { target: { value: '17' } })
  fireEvent.click(save)
  await waitFor(() =>
    expect(patch).toHaveBeenCalledWith('/api/option/request_policy', {
      options: {
        'monitor_setting.channel_test_concurrency': '4',
        'monitor_setting.auto_test_channel_minutes': '17',
      },
    })
  )
  fireEvent.change(count, { target: { value: '1' } })
  rerender(page(4, 17))
  release()
  await waitFor(() => expect(save).toBeEnabled())
  expect(count).toHaveValue(1)
  expect(interval).toHaveValue(17)
  fireEvent.click(save)
  await waitFor(() =>
    expect(patch).toHaveBeenLastCalledWith('/api/option/request_policy', {
      options: { 'monitor_setting.channel_test_concurrency': '1' },
    })
  )
  patch.mockRestore()
})
