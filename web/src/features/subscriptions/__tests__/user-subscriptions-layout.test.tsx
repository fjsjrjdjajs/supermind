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
import { expect, test, vi } from 'vitest'

import { TooltipProvider } from '@/components/ui/tooltip'
import { api } from '@/lib/api'

import { ResetSubscriptionsDialog } from '../components/dialogs/reset-subscriptions-dialog'
import { UserSubscriptionsDialog } from '../components/dialogs/user-subscriptions-dialog'
import { SubscriptionsProvider } from '../components/subscriptions-provider'
import { SubscriptionsTable } from '../components/subscriptions-table'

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
  const client = new QueryClient({
    defaultOptions: {
      queries: { refetchOnWindowFocus: false, staleTime: 10_000 },
    },
  })
  render(
    <QueryClientProvider client={client}>
      <UserSubscriptionsDialog
        open
        onOpenChange={vi.fn()}
        user={{ id: 2 }}
        onSuccess={onSuccess}
      />
    </QueryClientProvider>
  )
}

test.each(['return to tab', 'rejected grant'])(
  '%s clears a plan archived by another administrator',
  async (trigger) => {
    const user = userEvent.setup()
    renderSubscriptions('Starter')
    await screen.findByText('Starter')
    const field = screen.getByRole('combobox')
    await user.click(field)
    await user.click(await screen.findByRole('option', { name: /Starter/ }))
    const add = screen.getByRole('button', { name: 'Add subscription' })
    expect(add).toBeEnabled()
    vi.mocked(api.get).mockResolvedValue({ data: { success: true, data: [] } })
    if (trigger === 'return to tab') {
      fireEvent(document, new Event('visibilitychange', { bubbles: true }))
    } else {
      const grant = vi.spyOn(api, 'post').mockResolvedValue({
        data: { success: false, message: 'Subscription plan not found' },
      })
      await user.click(add)
      expect(grant).toHaveBeenCalledOnce()
    }
    await waitFor(() => expect(field).toHaveValue(''))
    await waitFor(() => expect(add).toBeDisabled())
    expect(screen.queryByText('Starter')).not.toBeInTheDocument()
  }
)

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

test.each(['user', 'plan'])(
  'the %s reset switch has one clickable label and submits the selected schedule',
  async (scope) => {
    const post = vi
      .spyOn(api, 'post')
      .mockResolvedValue({ data: { success: true } })
    if (scope === 'user') {
      renderSubscriptions('Standard')
      await userEvent.click(
        await screen.findByRole('button', { name: 'Actions' })
      )
      await userEvent.click(
        await screen.findByRole('menuitem', { name: 'Reset allowance' })
      )
    } else {
      vi.spyOn(api, 'get').mockResolvedValue({
        data: { success: true, data: [{ plan: { id: 1, title: 'Standard' } }] },
      })
      render(
        <QueryClientProvider client={new QueryClient()}>
          <TooltipProvider>
            <SubscriptionsProvider>
              <SubscriptionsTable />
              <ResetSubscriptionsDialog />
            </SubscriptionsProvider>
          </TooltipProvider>
        </QueryClientProvider>
      )
      await userEvent.click(
        await screen.findByRole('button', { name: 'Reset plan allowance' })
      )
    }
    const dialog = within(await screen.findByRole('alertdialog'))
    const control = dialog.getByRole('switch', {
      name: 'Advance next reset time',
    })
    expect(control).toBeChecked()
    await userEvent.click(dialog.getByText('Advance next reset time'))
    expect(control).not.toBeChecked()
    await userEvent.click(
      dialog.getByRole('button', { name: 'Reset allowance' })
    )
    const userReset = scope === 'user'
    expect(post).toHaveBeenCalledWith(
      userReset
        ? '/api/subscription/admin/users/2/subscriptions/reset'
        : '/api/subscription/admin/plans/1/subscriptions/reset',
      userReset
        ? { plan_id: 1, advance_reset_time: false }
        : { advance_reset_time: false }
    )
  }
)
