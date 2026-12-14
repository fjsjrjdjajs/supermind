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
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { PlategaPayment, PlategaCheck } from '../components/platega-payment'

afterEach(() => vi.restoreAllMocks())

it('limits whole RUB amounts and retries a failed checkout with the same request ID', async () => {
  const user = userEvent.setup()
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: false, message: 'Temporary error' } })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PlategaPayment
        settings={{ rate: '100', minimum: 50, maximum: 1000000 }}
      />
    </QueryClientProvider>
  )
  const input = screen.getByRole('spinbutton', {
    name: 'Platega payment in RUB',
  })
  const button = screen.getByRole('button', { name: 'Pay with Platega' })
  for (const value of ['49', '100.1', '1000001']) {
    await user.clear(input)
    await user.type(input, value)
    expect(button).toBeDisabled()
  }
  await user.clear(input)
  await user.type(input, '500')
  await user.click(button)
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
  await waitFor(() => expect(button).toBeEnabled())
  await user.click(button)
  await waitFor(() => expect(post).toHaveBeenCalledTimes(2))
  expect(post.mock.calls[0]).toEqual([
    '/api/user/platega/pay',
    { rate: '100', rubles: 500, request_id: expect.any(String) },
  ])
  expect(post.mock.calls[1]).toEqual(post.mock.calls[0])
})

it('refreshes history and wallet after a server-side payment check', async () => {
  const client = new QueryClient()
  const refresh = vi.fn()
  const invalidate = vi.spyOn(client, 'invalidateQueries')
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true, data: { status: 'success' } } })
  render(
    <QueryClientProvider client={client}>
      <PlategaCheck trade='SM-test' refresh={refresh} />
    </QueryClientProvider>
  )
  await userEvent.click(screen.getByRole('button', { name: 'Check payment' }))
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce())
  expect(post).toHaveBeenCalledWith('/api/user/platega/check', {
    trade_no: 'SM-test',
  })
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['user', 'self'] })
})
