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
import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { expect, test, vi } from 'vitest'

import { ForgotPassword } from '../index'

const { status } = vi.hoisted(() => ({
  status: { current: {} as Record<string, unknown> },
}))
vi.mock('@/hooks/use-status', () => ({
  useStatus: () => ({ status: status.current, loading: false }),
}))
vi.mock('../../auth-layout', () => ({
  AuthLayout: ({ children }: { children: ReactNode }) => (
    <main>{children}</main>
  ),
}))
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => <a href='#'>{children}</a>,
}))

function renderPage() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ForgotPassword />
    </QueryClientProvider>
  )
}

test('says a reset is unavailable instead of offering one when the site cannot send email', () => {
  status.current = { email_delivery_configured: false }
  renderPage()

  expect(screen.getByText(/This site cannot send email/)).toBeInTheDocument()
  expect(screen.queryByText(/Enter your registered email/)).toBeNull()
  expect(screen.queryByRole('button', { name: 'Send reset email' })).toBeNull()
})

test('offers the reset form when the site can send email', () => {
  status.current = { email_delivery_configured: true }
  renderPage()

  expect(screen.getByRole('textbox', { name: 'Email' })).toBeInTheDocument()
  expect(screen.getByText(/Enter your registered email/)).toBeVisible()
  const submit = screen.getByRole('button', { name: 'Send reset email' })
  expect(submit).toHaveClass('whitespace-normal', 'h-auto', 'min-h-10')
  expect(submit.closest('form')).toHaveClass('grid-cols-1')
})
