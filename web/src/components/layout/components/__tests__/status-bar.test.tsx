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
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { getStatus } from '@/lib/api'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { StatusBar } from '../status-bar'

vi.mock('@/lib/api', () => ({ getStatus: vi.fn() }))

const NOW = new Date('2026-12-08T12:00:00Z').getTime()

function statusWith(data: Record<string, unknown>) {
  vi.mocked(getStatus).mockResolvedValue({
    server_address: 'https://api.example.com/',
    start_time: NOW / 1000 - (2 * 3600 + 5 * 60),
    ...data,
  })
}

function renderStatusBar() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={client}>
      <StatusBar />
    </QueryClientProvider>
  )
  return screen.getByRole('contentinfo', { name: 'Status bar' })
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})

afterEach(() => {
  vi.useRealTimers()
  vi.mocked(getStatus).mockReset()
  onlineManager.setOnline(true)
  window.localStorage.clear()
  useSystemConfigStore
    .getState()
    .setConfig({ footerHtml: undefined, docsLink: undefined })
})

test('shows the gateway online, the API address host and the server uptime', async () => {
  statusWith({})
  const bar = renderStatusBar()

  expect(
    await within(bar).findByRole('button', {
      name: 'Copy API address: api.example.com',
    })
  ).toBeInTheDocument()
  expect(bar).toHaveTextContent('Gateway: Online')
  expect(bar).toHaveTextContent('Uptime 2h 5m')
})

test('reports the gateway unreachable when its last status check failed', async () => {
  vi.mocked(getStatus).mockRejectedValue(new Error('connect ECONNREFUSED'))
  const bar = renderStatusBar()

  expect(await within(bar).findByText('Unreachable')).toBeInTheDocument()
  expect(bar).not.toHaveTextContent('Online')
})

test('reports offline while the browser has no network connection', () => {
  statusWith({})
  onlineManager.setOnline(false)
  const bar = renderStatusBar()

  expect(bar).toHaveTextContent('Gateway: Offline')
})

test('falls back to this site when no server address is configured', async () => {
  statusWith({ server_address: '' })
  const bar = renderStatusBar()

  expect(
    await within(bar).findByRole('button', {
      name: `Copy API address: ${window.location.host}`,
    })
  ).toBeInTheDocument()
})

test('copies the full API address without a trailing slash', async () => {
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
  statusWith({})
  const bar = renderStatusBar()

  await user.click(
    await within(bar).findByRole('button', {
      name: 'Copy API address: api.example.com',
    })
  )

  expect(await navigator.clipboard.readText()).toBe('https://api.example.com')
})

test('carries the admin footer text and the docs link on its one line', async () => {
  statusWith({})
  useSystemConfigStore.getState().setConfig({
    footerHtml:
      '<p>© 2026 Acme · <a href="https://acme.example/terms">Terms</a></p><script>window.pwned = true</script>',
    docsLink: 'https://docs.example.com',
  })
  const bar = renderStatusBar()

  expect(bar).toHaveTextContent('© 2026 Acme · Terms')
  expect(within(bar).getByRole('link', { name: 'Terms' })).toHaveAttribute(
    'href',
    'https://acme.example/terms'
  )
  expect(bar.querySelector('script')).toBeNull()
  const docs = within(bar).getByRole('link', { name: 'Docs' })
  expect(docs).toHaveAttribute('href', 'https://docs.example.com')
  expect(docs).toHaveAttribute('target', '_blank')
  expect(docs).toHaveAttribute('rel', 'noopener noreferrer')
  expect(docs).toHaveClass('text-signal', 'focus-ring')
  expect(docs).not.toHaveClass('lowercase')
  expect(await within(bar).findByText('Uptime')).toBeInTheDocument()
})
