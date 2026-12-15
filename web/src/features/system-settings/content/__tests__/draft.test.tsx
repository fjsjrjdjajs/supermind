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
import { expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import { FAQSection } from '../faq-section'

vi.mock('../../components/form-navigation-guard', () => ({
  FormNavigationGuard: () => null,
}))

async function editFAQ() {
  const client = new QueryClient()
  const view = (data: string) => (
    <QueryClientProvider client={client}>
      <FAQSection enabled data={data} />
    </QueryClientProvider>
  )
  const { rerender } = render(view('[]'))
  fireEvent.click(screen.getByRole('button', { name: 'Add FAQ' }))
  fireEvent.change(await screen.findByLabelText('Question'), {
    target: { value: 'Local question' },
  })
  fireEvent.change(screen.getByLabelText('Answer'), {
    target: { value: 'Local answer' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Add' }))
  await screen.findByText('Local question')
  return (question: string) =>
    rerender(
      view(JSON.stringify([{ id: 1, question, answer: 'Updated answer' }]))
    )
}

test('a background refresh preserves the local FAQ draft until it is saved', async () => {
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const refresh = await editFAQ()
  refresh('Remote question')
  expect(screen.getByText('Local question')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Save Settings' }))
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Save Settings' })).toBeDisabled()
  )
  expect(put).toHaveBeenCalledWith(
    '/api/option/',
    expect.objectContaining({
      value: expect.stringContaining('Local question'),
    })
  )
  refresh('Latest question')
  expect(await screen.findByText('Latest question')).toBeVisible()
})

test('repeated clicks save the list once and failure keeps the draft for retry', async () => {
  let finish!: () => void
  const pending = new Promise<void>((resolve) => {
    finish = resolve
  })
  const put = vi
    .spyOn(api, 'put')
    .mockImplementationOnce(async () => {
      await pending
      return { data: { success: false, message: 'Save failed' } }
    })
    .mockResolvedValue({ data: { success: true } })
  await editFAQ()
  const save = screen.getByRole('button', { name: 'Save Settings' })
  fireEvent.click(save)
  fireEvent.click(save)
  await waitFor(() => expect(put).toHaveBeenCalled())
  expect(put).toHaveBeenCalledTimes(1)
  finish()
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Save Settings' })).toBeEnabled()
  )
  expect(screen.getByText('Local question')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Save Settings' }))
  await waitFor(() => expect(put).toHaveBeenCalledTimes(2))
  expect(put.mock.calls[1]).toEqual(put.mock.calls[0])
})
