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
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import { SubscriptionsMutateDrawer } from '../components/subscriptions-mutate-drawer'
import { SubscriptionsProvider } from '../components/subscriptions-provider'
import { PLAN_FORM_DEFAULTS } from '../lib'

function renderPlanEditor(groups: string[] = [], downgradeGroup = '') {
  vi.spyOn(api, 'get').mockImplementation(async (url: string) => ({
    data: { success: true, data: url === '/api/group' ? groups : [] },
  }))
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const user = userEvent.setup()
  render(
    <SubscriptionsProvider>
      <SubscriptionsMutateDrawer
        open
        onOpenChange={vi.fn()}
        currentRow={{
          plan: {
            ...PLAN_FORM_DEFAULTS,
            id: 7,
            title: 'Basic',
            currency: 'USD',
            allow_balance_pay: true,
            allow_wallet_overflow: true,
            downgrade_group: downgradeGroup,
          },
        }}
      />
    </SubscriptionsProvider>
  )
  return { put, user }
}

test('labels the main group for both plan transitions and submits its ID', async () => {
  const { put, user } = renderPlanEditor(['default', 'vip'], 'default')
  await user.click(screen.getByRole('combobox', { name: 'Upgrade Group' }))
  await user.click(await screen.findByRole('option', { name: 'Main group' }))
  expect(screen.getByRole('combobox', { name: 'Downgrade Group' })).toHaveValue(
    'Main group'
  )
  await user.click(screen.getByRole('button', { name: 'Save changes' }))
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/api/subscription/admin/plans/7', {
      plan: expect.objectContaining({
        upgrade_group: 'default',
        downgrade_group: 'default',
      }),
    })
  )
})

test.each([true, false])(
  'distinguishes a group named __none__ from clearing both plan transitions (reset: %s)',
  async (reset) => {
    const { put, user } = renderPlanEditor(['__none__', 'default'], 'default')
    for (const [field, clear] of [
      ['Upgrade Group', 'No Upgrade'],
      ['Downgrade Group', 'Downgrade to pre-purchase group'],
    ]) {
      const control = screen.getByRole('combobox', { name: field })
      await user.click(control)
      await user.click(await screen.findByRole('option', { name: '__none__' }))
      expect(control).toHaveValue('__none__')
      if (reset) {
        await user.click(control)
        await user.click(await screen.findByRole('option', { name: clear }))
        expect(control).toHaveValue(clear)
      }
    }
    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    const expected = reset ? '' : '__none__'
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith('/api/subscription/admin/plans/7', {
        plan: expect.objectContaining({
          upgrade_group: expected,
          downgrade_group: expected,
        }),
      })
    )
  }
)

test('keeps an unavailable plan group visible without offering it as an upgrade', async () => {
  const { user } = renderPlanEditor(['vip'], 'default')
  const downgrade = screen.getByRole('combobox', { name: 'Downgrade Group' })
  await user.click(screen.getByRole('combobox', { name: 'Upgrade Group' }))
  expect(await screen.findByRole('option', { name: 'vip' })).toBeVisible()
  expect(screen.queryByRole('option', { name: /Main group/ })).toBeNull()
  expect(downgrade).toHaveValue('Main group (Unavailable)')
})

test.each([
  ['0.25', '1.50', 0.25, 750000],
  ['0', '', 0, 0],
] as const)(
  'editing a plan with price %s and quota %s submits numeric amounts',
  async (priceText, quotaText, price, quota) => {
    const { put, user } = renderPlanEditor()
    const priceField = screen.getByRole('spinbutton', { name: 'Plan Price' })
    const quotaField = screen.getByRole('spinbutton', {
      name: /^Plan allowance \(/,
    })
    await user.click(priceField)
    await user.clear(priceField)
    expect(priceField).toHaveValue(null)
    await user.type(priceField, priceText)
    await user.clear(quotaField)
    expect(quotaField).toHaveValue(null)
    if (quotaText) await user.type(quotaField, quotaText)
    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith('/api/subscription/admin/plans/7', {
        plan: expect.objectContaining({
          price_amount: price,
          total_amount: quota,
        }),
      })
    )
  }
)

test('rejects blank and overlong plan titles before saving, as the server does', async () => {
  const { getPlanFormSchema } = await import('../lib/plan-form')
  const schema = getPlanFormSchema(((key: string) => key) as never)
  const valid = { ...PLAN_FORM_DEFAULTS, title: 'Pro', duration_value: 1 }

  expect(schema.safeParse({ ...valid, title: '   ' }).success).toBe(false)
  expect(schema.safeParse({ ...valid, title: 'p'.repeat(129) }).success).toBe(
    false
  )
  expect(schema.safeParse(valid).success).toBe(true)
})

test('rejects a custom period of 0 seconds and a price over 9999, as the server does', async () => {
  const { getPlanFormSchema } = await import('../lib/plan-form')
  const schema = getPlanFormSchema(((key: string) => key) as never)
  const valid = { ...PLAN_FORM_DEFAULTS, title: 'Pro', duration_value: 1 }
  const issues = (values: object) => {
    const result = schema.safeParse({ ...valid, ...values })
    return result.success
      ? []
      : result.error.issues.map((issue) => [issue.path[0], issue.message])
  }

  expect(issues({ duration_unit: 'custom', custom_seconds: 0 })).toEqual([
    ['custom_seconds', 'Custom duration must be greater than 0 seconds'],
  ])
  expect(issues({ duration_unit: 'custom', custom_seconds: 3600 })).toEqual([])
  expect(
    issues({ quota_reset_period: 'custom', quota_reset_custom_seconds: 0 })
  ).toEqual([
    [
      'quota_reset_custom_seconds',
      'Custom reset cycle must be greater than 0 seconds',
    ],
  ])
  expect(issues({ price_amount: 10000 }).map(([path]) => path)).toEqual([
    'price_amount',
  ])
  expect(issues({ price_amount: 9999 })).toEqual([])
})
