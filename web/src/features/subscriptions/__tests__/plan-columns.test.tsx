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
import { flexRender, type CellContext } from '@tanstack/react-table'
import {
  act,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, onTestFinished, test, vi } from 'vitest'

import { TooltipProvider } from '@/components/ui/tooltip'
import { api } from '@/lib/api'

import { useSubscriptionsColumns } from '../components/subscriptions-columns'
import { SubscriptionsDialogs } from '../components/subscriptions-dialogs'
import { SubscriptionsProvider } from '../components/subscriptions-provider'
import { SubscriptionsTable } from '../components/subscriptions-table'
import type { PlanRecord } from '../types'

test('legacy plan names and descriptions stay within one and two lines in the table', () => {
  const { result } = renderHook(() => useSubscriptionsColumns())
  const column = result.current.find((item) => item.id === 'title')
  const title = 'Тариф'.repeat(20)
  const subtitle = 'Описание'.repeat(30)
  const record = { plan: { id: 1, title, subtitle } } as PlanRecord
  const context = { row: { original: record } } as CellContext<
    PlanRecord,
    unknown
  >

  render(<>{flexRender(column?.cell, context)}</>)

  expect(screen.getByText(title)).toHaveClass('truncate')
  expect(screen.getByText(subtitle)).toHaveClass(
    'line-clamp-2',
    'wrap-anywhere'
  )
})

test('the plan price uses the success text color that is readable in both themes', () => {
  const { result } = renderHook(() => useSubscriptionsColumns())
  const price = result.current.find((column) => column.id === 'price')
  const record = { plan: { id: 1, price_amount: 9.99 } } as PlanRecord
  const context = { row: { original: record } } as CellContext<
    PlanRecord,
    unknown
  >

  render(<>{flexRender(price?.cell, context)}</>)

  // text-emerald-600 measured 3.65:1 on white; the theme tests keep --success
  // at 4.5:1 or more on cards and the page in both themes.
  expect(screen.getByText('$9.99')).toHaveClass('text-success')
})

test('only shows a payment column while at least one plan has a payment channel', async (ctx) => {
  const plans = [
    {
      plan: {
        id: 1,
        title: 'Free',
        price_amount: 0,
        enabled: false,
        sort_order: 0,
      },
    },
    {
      plan: {
        id: 2,
        title: 'Standard',
        stripe_price_id: ' ',
        creem_product_id: '',
        waffo_pancake_product_id: '',
      },
    },
  ]
  const client = renderPlans(plans)
  ctx.onTestFinished(() => client.clear())
  const payment = () =>
    screen.queryByRole('columnheader', { name: 'Payment Channel' })
  await screen.findByText('Standard')
  expect(payment()).toBeNull()
  expect(screen.getAllByText('Unlimited')).toHaveLength(2)
  expect(screen.getByRole('columnheader', { name: 'Price' })).toBeVisible()
  expect(screen.getByRole('columnheader', { name: 'Status' })).toBeVisible()
  expect(screen.getByRole('columnheader', { name: 'Priority' })).toBeVisible()

  const key = ['admin-subscription-plans', 0]
  for (const [field, channel] of [
    ['stripe_price_id', 'Stripe'],
    ['creem_product_id', 'Creem'],
    ['waffo_pancake_product_id', 'Waffo Pancake'],
  ]) {
    act(() => {
      client.setQueryData(key, [
        plans[0],
        { plan: { ...plans[1].plan, [field]: 'product' } },
      ])
    })
    expect(await screen.findByText(channel)).toBeVisible()
    expect(payment()).toBeVisible()
    const free = screen.getByRole('row', { name: /Free/ })
    expect(within(free).getByText('—')).toBeVisible()
    act(() => {
      client.setQueryData(key, plans)
    })
    await waitFor(() => expect(payment()).toBeNull())
  }
})

function renderPlans(
  plans: {
    plan: Partial<PlanRecord['plan']>
    has_subscriptions?: boolean
    has_open_orders?: boolean
  }[],
  withDialogs = false
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  vi.spyOn(api, 'get').mockResolvedValue({
    data: { success: true, data: plans },
  })
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <SubscriptionsProvider>
          <SubscriptionsTable />
          {withDialogs && <SubscriptionsDialogs />}
        </SubscriptionsProvider>
      </TooltipProvider>
    </QueryClientProvider>
  )
  return client
}

test('keeps the upgrade group clear of pinned actions with three payment providers at laptop width', async (ctx) => {
  // A 1536px window leaves a 1238px pane with the console sidebar open.
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(1238)
  const client = renderPlans([
    {
      plan: {
        id: 1,
        title: 'Priority Enterprise Studio',
        quota_reset_period: 'custom',
        quota_reset_custom_seconds: 1_000_000,
        stripe_price_id: 'price-1',
        creem_product_id: 'product-1',
        waffo_pancake_product_id: 'pancake-1',
      },
    },
  ])
  ctx.onTestFinished(() => client.clear())
  await screen.findByText('Priority Enterprise Studio')
  expect(screen.getByText('No Upgrade')).toBeVisible()
  expect(screen.getByText('11 days 13:46:40')).toBeVisible()
  expect(
    screen.queryByRole('columnheader', { name: 'Payment Channel' })
  ).toBeNull()
  await userEvent.click(
    screen.getByRole('button', { name: 'Details for row 1' })
  )
  for (const channel of ['Stripe', 'Creem', 'Waffo Pancake']) {
    expect(screen.getByText(channel)).toBeVisible()
  }
})

test('phone plan cards distinguish price from allowance and keep details with their plan after sorting', async (ctx) => {
  vi.stubGlobal('innerWidth', 320)
  const user = userEvent.setup()
  const plans = [50, 10].map((price, id) => ({
    plan: {
      id: id + 5,
      title: `Tier ${price}`,
      price_amount: price,
      total_amount: id === 0 ? 2500000 : 0,
      duration_unit: 'month' as const,
      duration_value: 1,
      quota_reset_period: 'never' as const,
      sort_order: 2,
      enabled: true,
      upgrade_group: '',
      stripe_price_id: id === 0 ? 'local-only' : '',
    },
  }))
  const client = renderPlans(plans)
  ctx.onTestFinished(() => {
    vi.unstubAllGlobals()
    client.clear()
  })
  await screen.findByText('Tier 50')
  expect(screen.getByText('$50')).toBeVisible()
  expect(screen.getAllByText('Plan allowance')).toHaveLength(2)
  expect(screen.getByText('Unlimited')).toBeVisible()
  expect(screen.queryByText('Stripe')).toBeNull()
  await user.click(screen.getAllByRole('button', { name: 'Details' })[0])
  expect(screen.getByText('Stripe')).toBeVisible()
  expect(screen.getByText('No Upgrade')).toBeVisible()
  expect(screen.getByText('5')).toBeVisible()
  const scroll = screen
    .getByText('Tier 50')
    .closest<HTMLElement>('[data-slot="data-table-scroll"]')
  if (!scroll) throw new Error('Missing scroll container')
  scroll.scrollTop = 144
  await user.click(screen.getByRole('button', { name: 'Sort' }))
  await user.click(await screen.findByRole('menuitemradio', { name: 'Price' }))
  await user.click(screen.getByRole('menuitemradio', { name: 'Ascending' }))
  expect(scroll.scrollTop).toBe(0)
  expect(screen.getAllByText(/^Tier /).map((node) => node.textContent)).toEqual(
    ['Tier 10', 'Tier 50']
  )
  expect(screen.getAllByRole('button', { name: 'Details' })[1]).toHaveAttribute(
    'aria-expanded',
    'true'
  )
  expect(screen.getByText('Stripe')).toBeVisible()
  act(() => {
    client.setQueryData(
      ['admin-subscription-plans', 0],
      plans.map(({ plan }) => ({ plan: { ...plan, stripe_price_id: '' } }))
    )
  })
  await waitFor(() => expect(screen.queryByText('Payment Channel')).toBeNull())
  expect(screen.getByText('No Upgrade')).toBeVisible()
})

test('custom reset intervals keep their exact seconds in the compact table cell', () => {
  const { result } = renderHook(() => useSubscriptionsColumns())
  const reset = result.current.find((column) => column.id === 'reset')
  const record = {
    plan: {
      quota_reset_period: 'custom',
      quota_reset_custom_seconds: 1_000_000,
    },
  } as PlanRecord
  const context = { row: { original: record } } as CellContext<
    PlanRecord,
    unknown
  >
  render(<>{flexRender(reset?.cell, context)}</>)
  expect(screen.getByText('11 days 13:46:40')).toBeVisible()
  expect(
    screen.getByText('11 days 13 hours 46 minutes 40 seconds')
  ).toHaveClass('sr-only')
})

test.each([
  ['has_subscriptions', 'This plan has subscriptions'],
  ['has_open_orders', 'This plan has pending orders'],
] as const)(
  'explains why deletion is blocked with %s and keeps Disable available',
  async (field, reason) => {
    const client = renderPlans(
      [{ plan: { id: 8, title: 'Active', enabled: true }, [field]: true }],
      true
    )
    onTestFinished(() => client.clear())
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Actions' }))
    const remove = screen.getByRole('menuitem', { name: 'Delete plan' })
    expect(remove).toHaveAttribute('aria-disabled', 'true')
    expect(remove).toHaveAccessibleDescription(reason)
    expect(screen.getByText(reason)).toBeVisible()
    await user.click(screen.getByRole('menuitem', { name: 'Disable' }))
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(
      'Confirm disable'
    )
  }
)

test.each([true, false])(
  'confirms deletion of the selected plan (enabled=%s) and refreshes the catalogs',
  async (enabled) => {
    const plans = [{ plan: { id: 35, title: 'Studio', enabled } }]
    const client = renderPlans(plans, true)
    onTestFinished(() => client.clear())
    const catalogKey = ['wallet', 'subscription-plans']
    client.setQueryData(catalogKey, [
      ...plans,
      { plan: { id: 8, title: 'Basic' } },
    ])
    const sourceKey = ['usage-log-billing-source', true, 1]
    client.setQueryData(sourceKey, true)
    let finish!: () => void
    const pending = new Promise<void>((resolve) => {
      finish = resolve
    })
    const request = vi.spyOn(api, 'delete').mockImplementation(async () => {
      await pending
      return { data: { success: true } }
    })
    const user = userEvent.setup()
    await screen.findByText('Studio')
    const openDelete = async () => {
      await user.click(screen.getByRole('button', { name: 'Actions' }))
      expect(
        screen.getByRole('menuitem', { name: enabled ? 'Disable' : 'Enable' })
      ).toBeVisible()
      await user.click(screen.getByRole('menuitem', { name: 'Delete plan' }))
      return within(
        await screen.findByRole('alertdialog', { name: 'Delete plan' })
      )
    }
    let dialog = await openDelete()
    expect(
      dialog.getByText(
        '“Studio” will be removed from all lists. Order history will be preserved.'
      )
    ).toBeVisible()
    await user.click(dialog.getByRole('button', { name: 'Cancel' }))
    expect(request).not.toHaveBeenCalled()
    dialog = await openDelete()
    vi.mocked(api.get).mockResolvedValue({ data: { success: true, data: [] } })
    const confirm = dialog.getByRole('button', { name: 'Delete' })
    await user.dblClick(confirm)
    expect(confirm).toBeDisabled()
    await user.keyboard('{Escape}')
    expect(confirm).toBeVisible()
    expect(request).toHaveBeenCalledTimes(1)
    finish()
    expect(request).toHaveBeenCalledWith('/api/subscription/admin/plans/35')
    expect(await screen.findByText('No subscription plans yet')).toBeVisible()
    expect(client.getQueryData(catalogKey)).toEqual([
      { plan: { id: 8, title: 'Basic' } },
    ])
    expect(client.getQueryState(catalogKey)?.isInvalidated).toBe(true)
    expect(client.getQueryState(sourceKey)?.isInvalidated).toBe(true)
  }
)

test('a plan with dependent records stays listed and can still be disabled separately', async (ctx) => {
  const message =
    'This plan has subscriptions or pending orders. Disable it to stop new purchases.'
  const client = renderPlans(
    [{ plan: { id: 7, title: 'Standard', enabled: true } }],
    true
  )
  ctx.onTestFinished(() => client.clear())
  vi.spyOn(api, 'delete').mockRejectedValue({
    isAxiosError: true,
    response: { status: 409, data: { success: false, message } },
  })
  const patch = vi
    .spyOn(api, 'patch')
    .mockResolvedValue({ data: { success: true } })
  const user = userEvent.setup()
  await screen.findByText('Standard')
  await user.click(screen.getByRole('button', { name: 'Actions' }))
  await user.click(screen.getByRole('menuitem', { name: 'Delete plan' }))
  const dialog = within(await screen.findByRole('alertdialog'))
  await user.click(dialog.getByRole('button', { name: 'Delete' }))
  expect(await dialog.findByText(message)).toBeVisible()
  expect(dialog.getByRole('button', { name: 'Delete' })).toBeDisabled()
  expect(patch).not.toHaveBeenCalled()
  await user.click(dialog.getByRole('button', { name: 'Cancel' }))
  await user.click(screen.getByRole('button', { name: 'Actions' }))
  await user.click(screen.getByRole('menuitem', { name: 'Disable' }))
  await user.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', {
      name: 'Disable',
    })
  )
  expect(patch).toHaveBeenCalledWith('/api/subscription/admin/plans/7', {
    enabled: false,
  })
})
