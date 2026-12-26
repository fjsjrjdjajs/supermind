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
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import { UserSubscriptionsDialog } from '../components/dialogs/user-subscriptions-dialog'

function renderSubscriptions(title: string, onSuccess = vi.fn()) {
  vi.spyOn(api, 'get').mockImplementation(async (url) => ({
    data: {
      success: true,
      data: url.endsWith('/plans')
        ? [{ plan: { id: 1, title } }]
        : [
            {
              subscription: {
                id: 5,
                plan_id: 1,
                status: 'active',
                end_time: 4102444800,
              },
            },
          ],
    },
  }))
  render(
    <UserSubscriptionsDialog
      open
      onOpenChange={vi.fn()}
      user={{ id: 2 }}
      onSuccess={onSuccess}
    />
  )
}

test('long plan names stay on one line while the actions menu keeps its own space', async () => {
  const title = 'Корпоративный'.repeat(10)
  renderSubscriptions(title)
  const table = await screen.findByRole('table')
  const actions = await within(table).findByRole('button', { name: 'Actions' })
  expect(table).toHaveClass('md:table-fixed')
  expect(within(table).getByText(title)).toHaveClass('truncate')
  await userEvent.click(actions)
  expect(
    await screen.findByRole('menuitem', { name: 'Invalidate' })
  ).toBeEnabled()
})

test.each([
  [
    'Invalidate',
    'post',
    '/api/subscription/admin/user_subscriptions/5/invalidate',
  ],
  ['Delete', 'delete', '/api/subscription/admin/user_subscriptions/5'],
] as const)(
  '%s submits once while pending and permits retry after failure',
  async (action, method, url) => {
    const user = userEvent.setup()
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const request = vi
      .spyOn(api, method)
      .mockImplementation(async () => ({
        data: { success: true },
      }))
      .mockImplementationOnce(async () => {
        await gate
        throw new Error('Unavailable')
      })
    const onSuccess = vi.fn()
    renderSubscriptions('Standard', onSuccess)
    const openAction = async () => {
      await user.click(await screen.findByRole('button', { name: 'Actions' }))
      await user.click(await screen.findByRole('menuitem', { name: action }))
      return screen.findByRole('button', { name: 'Continue' })
    }
    const confirm = await openAction()
    confirm.focus()
    await user.keyboard('{Enter}{Enter}')
    expect(request).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledWith(url)
    expect(confirm).toBeDisabled()
    await user.keyboard('{Escape}')
    expect(confirm).toBeVisible()
    release()
    await waitFor(() => expect(confirm).not.toBeInTheDocument())
    expect(onSuccess).not.toHaveBeenCalled()
    await user.click(await openAction())
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1))
    expect(request).toHaveBeenCalledTimes(2)
  }
)
