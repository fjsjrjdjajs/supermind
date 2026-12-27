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
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import { AnnouncementsSection } from '../announcements-section'
import { ApiInfoSection } from '../api-info-section'
import { FAQSection } from '../faq-section'
import { UptimeKumaSection } from '../uptime-kuma-section'

vi.mock('../../components/form-navigation-guard', () => ({
  FormNavigationGuard: () => null,
}))

test.each([
  {
    name: 'AnnouncementsSection',
    Section: AnnouncementsSection,
    expectedKey: 'console_setting.announcements_enabled',
  },
  {
    name: 'ApiInfoSection',
    Section: ApiInfoSection,
    expectedKey: 'console_setting.api_info_enabled',
  },
  {
    name: 'FAQSection',
    Section: FAQSection,
    expectedKey: 'console_setting.faq_enabled',
  },
  {
    name: 'UptimeKumaSection',
    Section: UptimeKumaSection,
    expectedKey: 'console_setting.uptime_kuma_enabled',
  },
])(
  '$name prevents duplicate visibility changes while saving',
  async ({ Section, expectedKey }) => {
    let finish!: () => void
    const pending = new Promise<void>((resolve) => {
      finish = resolve
    })
    const put = vi.spyOn(api, 'put').mockImplementation(async () => {
      await pending
      return { data: { success: true } }
    })
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Section enabled data='[]' />
      </QueryClientProvider>
    )
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.getByText(/yet. Click/)).toBeVisible()
    const toggle = screen.getByRole('switch', { name: 'Enabled' })
    fireEvent.click(toggle)
    fireEvent.click(toggle)
    await waitFor(() => expect(toggle).toHaveAttribute('aria-disabled', 'true'))
    fireEvent.click(toggle)
    finish()
    await waitFor(() =>
      expect(toggle).not.toHaveAttribute('aria-disabled', 'true')
    )
    expect(toggle).not.toBeChecked()
    expect(put).toHaveBeenCalledTimes(1)
    expect(put).toHaveBeenCalledWith('/api/option/', {
      key: expectedKey,
      value: false,
    })
  }
)

test('a failed FAQ visibility change keeps the previous value and allows retry', async () => {
  const error = vi.spyOn(toast, 'error')
  const success = vi.spyOn(toast, 'success')
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValueOnce({ data: { success: false, message: 'Save failed' } })
    .mockResolvedValueOnce({ data: { success: true } })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <FAQSection enabled data='[]' />
    </QueryClientProvider>
  )
  const toggle = screen.getByRole('switch', { name: 'Enabled' })
  fireEvent.click(toggle)
  await waitFor(() => expect(error).toHaveBeenCalledTimes(1))
  expect(success).not.toHaveBeenCalled()
  await waitFor(() =>
    expect(toggle).not.toHaveAttribute('aria-disabled', 'true')
  )
  expect(toggle).toBeChecked()
  fireEvent.click(toggle)
  await waitFor(() => expect(toggle).not.toBeChecked())
  expect(put).toHaveBeenCalledTimes(2)
  expect(success).toHaveBeenCalledTimes(1)
  expect(error).toHaveBeenCalledTimes(1)
})
