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
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

import { ThemeProvider } from '@/context/theme-provider'
import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { LegalDocument } from '../legal-document'

afterEach(() => {
  vi.restoreAllMocks()
  useAuthStore.getState().auth.reset('idle')
  useSystemConfigStore.getState().setLoading(true)
})

async function renderPolicy() {
  vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true, data: '' } })
  const client = new QueryClient()
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <LegalDocument
          title='Privacy Policy'
          emptyMessage='No content'
          queryKey='legal-layout'
          fetchDocument={async () => ({
            success: true,
            data: '**Contact** the administrator.',
          })}
        />
      ),
    }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  render(
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <RouterProvider router={router} />
      </ThemeProvider>
    </QueryClientProvider>
  )
  return screen.findByRole('article')
}

it('keeps administrator-supplied Markdown and its document heading in a bounded reading column', async () => {
  const article = await renderPolicy()
  expect(article).toHaveClass('max-w-prose')
  const heading = within(article).getByRole('heading', {
    name: 'Privacy Policy',
  })
  expect(heading).toBeVisible()
  expect(heading).toHaveClass('wrap-anywhere')
  expect(article).toHaveTextContent('Contact the administrator.')
})

it('shows dashboard navigation and loads notifications only while signed in', async () => {
  useSystemConfigStore.getState().setLoading(false)
  await renderPolicy()
  const dashboardLinks = () => document.querySelectorAll('a[href="/dashboard"]')
  const bell = () => screen.queryByRole('button', { name: 'Notifications' })

  const header = within(screen.getByRole('banner'))
  expect(header.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
    'href',
    '/sign-in'
  )
  expect(dashboardLinks()).toHaveLength(0)
  expect(bell()).toBeNull()
  expect(api.get).not.toHaveBeenCalledWith('/api/notice', expect.anything())

  act(() => {
    useAuthStore.getState().auth.setUser({ id: 1, username: 'reader', role: 1 })
  })
  expect(header.getByRole('link', { name: 'Dashboard' })).toHaveAttribute(
    'href',
    '/dashboard'
  )
  expect(bell()).toBeInTheDocument()
  await waitFor(() => {
    expect(api.get).toHaveBeenCalledWith('/api/notice', expect.anything())
  })

  const menu = header.getByRole('button', { name: 'Toggle navigation menu' })
  await userEvent.click(menu)
  expect(menu).toHaveAttribute('aria-expanded', 'true')
  expect(dashboardLinks()).toHaveLength(2)

  act(() => useAuthStore.getState().auth.reset())
  expect(dashboardLinks()).toHaveLength(0)
  expect(bell()).toBeNull()
  expect(menu).not.toBeInTheDocument()
  expect(document.body.style.overflow).not.toBe('hidden')
})

it('places administrator-supplied HTML in the main region below the site header', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true, data: '' } })
  const client = new QueryClient()
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <LegalDocument
          title='User Agreement'
          emptyMessage='No content'
          queryKey='legal-html-layout'
          fetchDocument={async () => ({
            success: true,
            data: '<h1>Terms</h1><p>Some <b>bold</b> text</p>',
          })}
        />
      ),
    }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  render(
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <RouterProvider router={router} />
      </ThemeProvider>
    </QueryClientProvider>
  )
  const main = await screen.findByRole('main')
  await waitFor(() => {
    const host = [...main.querySelectorAll('div')].find((el) => el.shadowRoot)
    expect(host?.shadowRoot?.textContent).toContain('Some bold text')
  })
})
