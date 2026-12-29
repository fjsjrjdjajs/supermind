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
import { afterEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import { UserInfoDialog } from '../dialogs/user-info-dialog'

function profile(id: number) {
  return {
    data: {
      success: true,
      data: {
        id,
        username: `person-${id}`,
        quota: 100,
        used_quota: 10,
        request_count: 1,
      },
    },
  }
}
function switchProfile() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const view = (userId: number, open = true) => (
    <QueryClientProvider client={client}>
      <UserInfoDialog open={open} onOpenChange={vi.fn()} userId={userId} />
    </QueryClientProvider>
  )
  const { rerender } = render(view(1))
  return () => {
    rerender(view(1, false))
    rerender(view(2))
  }
}
afterEach(() => {
  vi.restoreAllMocks()
})
test('a failed profile lookup hides the previous user and retries the active one', async () => {
  const get = vi
    .spyOn(api, 'get')
    .mockResolvedValueOnce(profile(1))
    .mockResolvedValueOnce({ data: { success: false } })
    .mockResolvedValueOnce(profile(2))
  const next = switchProfile()
  expect(await screen.findByText('person-1')).toBeVisible()
  next()
  expect(
    await screen.findByText('Failed to fetch user information')
  ).toBeVisible()
  expect(screen.queryByText('person-1')).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
  expect(await screen.findByText('person-2')).toBeVisible()
  expect(get).toHaveBeenLastCalledWith('/api/user/2')
})
test('a late response cannot replace the newly selected user', async () => {
  let finish!: (v: ReturnType<typeof profile>) => void
  const previous = new Promise<ReturnType<typeof profile>>((resolve) => {
    finish = resolve
  })
  const get = vi
    .spyOn(api, 'get')
    .mockReturnValueOnce(previous)
    .mockResolvedValueOnce(profile(2))
  const next = switchProfile()
  await waitFor(() => expect(get).toHaveBeenCalledWith('/api/user/1'))
  next()
  expect(await screen.findByText('person-2')).toBeVisible()
  await act(async () => {
    finish(profile(1))
    await previous
  })
  expect(screen.queryByText('person-1')).toBeNull()
  expect(screen.getByText('person-2')).toBeVisible()
})
