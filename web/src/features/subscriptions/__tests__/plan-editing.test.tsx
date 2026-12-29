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
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'

import { api } from '@/lib/api'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { SubscriptionsMutateDrawer } from '../components/subscriptions-mutate-drawer'
import { SubscriptionsProvider } from '../components/subscriptions-provider'
import { PLAN_FORM_DEFAULTS } from '../lib'

function renderPlanEditor(
  groups: string[] = [],
  downgradeGroup = '',
  title = 'Basic',
  allowance = 0
) {
  vi.spyOn(api, 'get').mockImplementation(async (url: string) => ({
    data: { success: true, data: url === '/api/group' ? groups : [] },
  }))
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const user = userEvent.setup()
  const onOpenChange = vi.fn()
  const view = (id: number, name: string, open = true) => (
    <SubscriptionsProvider>
      <SubscriptionsMutateDrawer
        open={open}
        onOpenChange={onOpenChange}
        currentRow={{
          plan: {
            ...PLAN_FORM_DEFAULTS,
            id,
            total_amount: allowance,
            title: name,
            currency: 'USD',
            allow_balance_pay: true,
            allow_wallet_overflow: true,
            downgrade_group: downgradeGroup,
          },
        }}
      />
    </SubscriptionsProvider>
  )
  const { rerender } = render(view(7, title))
  return {
    put,
    user,
    onOpenChange,
    showPlan: (id: number, name: string, open = true) =>
      rerender(view(id, name, open)),
  }
}

test('labels the main group for both plan transitions and submits its ID', async () => {
  const { put, user } = renderPlanEditor(['default', 'vip'], 'default')
  await user.click(screen.getByRole('combobox', { name: 'Upgrade Group' }))
  await user.click(await screen.findByRole('option', { name: 'Main group' }))
  expect(screen.getByRole('combobox', { name: 'Downgrade Group' })).toHaveValue(
    'Main group'
  )
  await user.click(screen.getByRole('button', { name: 'Save' }))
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
    await user.click(screen.getByRole('button', { name: 'Save' }))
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

test('a small positive allowance never turns into an unlimited plan', async () => {
  const { put, user } = renderPlanEditor([], '', 'Basic', 500000)
  const field = screen.getByRole('spinbutton', { name: /^Plan allowance/ })
  const save = screen.getByRole('button', { name: 'Save' })
  await user.clear(field)
  await user.type(field, '0.0000005')
  await user.click(save)
  expect(await screen.findByText(/This allowance rounds to zero/)).toBeVisible()
  await user.clear(field)
  await user.type(field, '9007199254740992')
  await user.click(save)
  expect(
    await screen.findByText(/allowance exceeds the supported limit/)
  ).toBeVisible()
  expect(put).not.toHaveBeenCalled()
  await user.clear(field)
  await user.type(field, '0.000002')
  await user.click(save)
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/api/subscription/admin/plans/7', {
      plan: expect.objectContaining({ total_amount: 1 }),
    })
  )
})

test('leaves legacy allowances beyond JavaScript precision on the server', async () => {
  const { put, user } = renderPlanEditor([], '', 'Basic', 2 ** 53)
  await user.type(screen.getByRole('textbox', { name: 'Plan Title' }), ' plan')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/api/subscription/admin/plans/7', {
      keep_total_amount: true,
      plan: expect.objectContaining({
        title: 'Basic plan',
        total_amount: undefined,
      }),
    })
  )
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
    await user.click(screen.getByRole('button', { name: 'Save' }))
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

test('only a genuinely empty plan field shows its zero default on blur', async () => {
  const { user } = renderPlanEditor([], '', 'Basic', 500000)
  for (const name of [
    'Plan Price',
    /^Plan allowance/,
    'Purchase Limit',
    'Sort Order',
  ]) {
    const field = screen.getByRole<HTMLInputElement>('spinbutton', { name })
    await user.clear(field)
    await user.tab()
    expect(field).toHaveValue(0)
    await user.clear(field)
    await user.type(field, '15e')
    // jsdom exposes an empty value for an unfinished exponent but does not
    // set the badInput flag exposed by browsers.
    const badInput = vi
      .spyOn(field.validity, 'badInput', 'get')
      .mockReturnValue(true)
    await user.tab()
    expect(field).toHaveValue(null)
    badInput.mockRestore()
  }
  expect(screen.getByRole('button', { name: 'Create product' })).toBeDisabled()
})

test('creates a Pancake product only with a valid new product name and payable price', async () => {
  const maxTitle = '🚀'.repeat(40)
  const { user } = renderPlanEditor([], '', `${maxTitle}X`)
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: { message: 'success', data: { product_id: 'PROD_1' } },
  })
  const title = screen.getByRole('textbox', { name: 'Plan Title' })
  const price = screen.getByRole('spinbutton', { name: 'Plan Price' })
  const create = screen.getByRole('button', { name: 'Create product' })
  expect(
    screen.getByRole('combobox', { name: 'Waffo Pancake Product ID' })
  ).toHaveAccessibleDescription(/Select an existing product/)

  await user.clear(price)
  await user.type(price, '10')
  expect(create).toBeDisabled()
  await user.clear(title)
  expect(create).toBeDisabled()
  await user.paste(maxTitle)
  for (const invalidPrice of ['0', '0.004', '10000']) {
    await user.clear(price)
    await user.type(price, invalidPrice)
    expect(create).toBeDisabled()
    await user.click(create)
  }
  expect(post).not.toHaveBeenCalled()
  await user.clear(price)
  await user.type(price, '9999')
  await user.click(create)
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/api/option/waffo-pancake/subscription-product',
      { name: maxTitle, amount: '9999.00' }
    )
  )
})

test('a late Pancake response cannot attach a product to a different plan', async () => {
  const { user, showPlan, put, onOpenChange } = renderPlanEditor()
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  const post = vi.spyOn(api, 'post').mockImplementationOnce(async () => {
    await pending
    return { data: { message: 'success', data: { product_id: 'PROD_A' } } }
  })
  const price = screen.getByRole('spinbutton', { name: 'Plan Price' })
  await user.clear(price)
  await user.type(price, '10')
  await user.click(screen.getByRole('button', { name: 'Create product' }))
  expect(post).toHaveBeenCalledOnce()
  const save = screen.getByRole('button', { name: 'Save' })
  expect(save).toBeDisabled()
  await user.keyboard('{Escape}')
  const confirm = await screen.findByRole('alertdialog')
  expect(confirm).toHaveTextContent('Closing the editor will not cancel it.')
  await user.click(within(confirm).getByRole('button', { name: 'Close' }))
  expect(onOpenChange).toHaveBeenCalledWith(false)
  showPlan(7, 'Basic', false)
  showPlan(8, 'Monthly')
  await act(async () => {
    release()
    await pending
  })
  expect(screen.getByRole('textbox', { name: 'Plan Title' })).toHaveValue(
    'Monthly'
  )
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(put).toHaveBeenCalledOnce())
  expect(put).toHaveBeenCalledWith('/api/subscription/admin/plans/8', {
    plan: expect.not.objectContaining({ waffo_pancake_product_id: 'PROD_A' }),
  })
})

test('an earlier save cannot close a reopened editor even for the same plan', async () => {
  const { put, user, showPlan, onOpenChange } = renderPlanEditor()
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  put.mockImplementationOnce(async () => {
    await pending
    return { data: { success: true } }
  })
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(put).toHaveBeenCalledOnce())
  showPlan(7, 'Basic', false)
  showPlan(7, 'Monthly')
  await act(async () => {
    release()
    await pending
  })
  expect(onOpenChange).not.toHaveBeenCalled()
  expect(screen.getByRole('textbox', { name: 'Plan Title' })).toHaveValue(
    'Monthly'
  )
  expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
})

test('protects a plan draft on Escape and discards it only after confirmation', async () => {
  const { user, onOpenChange } = renderPlanEditor()
  const title = screen.getByRole('textbox', { name: 'Plan Title' })
  await user.type(title, ' Plus')
  await user.keyboard('{Escape}')
  expect(await screen.findByText('Discard unsaved changes?')).toBeVisible()
  expect(onOpenChange).not.toHaveBeenCalled()
  await user.keyboard('{Escape}')
  expect(title).toHaveValue('Basic Plus')
  await user.keyboard('{Escape}')
  await user.click(
    await screen.findByRole('button', { name: 'Discard changes' })
  )
  expect(onOpenChange).toHaveBeenCalledWith(false)
})

test('counts plan text in Unicode code points and keeps unchanged legacy values', async () => {
  const { getPlanFormSchema } = await import('../lib/plan-form')
  const t = ((key: string) => key) as never
  const schema = getPlanFormSchema(t)
  const title = '🚀'.repeat(40)
  const subtitle = 'Я🚀'.repeat(60)
  const valid = { ...PLAN_FORM_DEFAULTS, title, subtitle }

  expect(schema.safeParse({ ...valid, title: '   ' }).success).toBe(false)
  expect(schema.parse({ ...valid, title: ` ${title} ` })).toEqual(valid)
  expect(schema.safeParse({ ...valid, title: `${title}A` }).success).toBe(false)
  expect(schema.safeParse({ ...valid, subtitle: `${subtitle}A` }).success).toBe(
    false
  )

  const legacy = { ...valid, title: `${title}A`, subtitle: `${subtitle}A` }
  const edit = getPlanFormSchema(t, legacy)
  expect(edit.safeParse({ ...legacy, sort_order: 2 }).success).toBe(true)
  expect(edit.safeParse({ ...legacy, title: `${title}B` }).success).toBe(false)
  expect(edit.safeParse({ ...legacy, subtitle: `${subtitle}B` }).success).toBe(
    false
  )
  expect(edit.safeParse({ ...legacy, subtitle }).success).toBe(true)
})

test('the editor counts pasted characters and identifies the field that is too long', async () => {
  const { put, user } = renderPlanEditor()
  const title = screen.getByRole('textbox', { name: 'Plan Title' })
  const subtitle = screen.getByRole('textbox', { name: 'Plan Subtitle' })
  await user.clear(title)
  await user.paste('🚀'.repeat(40))
  await user.click(subtitle)
  await user.paste('Я'.repeat(121))
  expect(title).toHaveAccessibleDescription('40 / 40')
  expect(screen.getByText('121 / 120')).toBeVisible()
  expect(subtitle).toBeInvalid()
  expect(subtitle).toHaveAccessibleDescription(
    'Maximum 120 characters. Entered 121 (1 over).'
  )
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(subtitle).toHaveAttribute('aria-invalid', 'true'))
  expect(title).toHaveAttribute('aria-invalid', 'false')
  expect(put).not.toHaveBeenCalled()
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

test.each([
  [505000, 84.0825],
  [9_007_199_254_740_989, 1_499_698_675_914.3748],
])(
  'renames a plan while preserving %s raw allowance units at a fractional exchange rate',
  async (raw, display) => {
    const { config, setConfig } = useSystemConfigStore.getState()
    setConfig({
      currency: {
        ...config.currency,
        quotaDisplayType: 'CUSTOM',
        quotaPerUnit: 500000,
        customCurrencyExchangeRate: 83.25,
      },
    })
    try {
      const { user, put } = renderPlanEditor([], '', 'Basic', raw)
      const allowance = screen.getByRole('spinbutton', {
        name: /^Plan allowance/,
      })
      expect(allowance).toHaveValue(display)
      expect(allowance).toBeValid()
      const title = screen.getByRole('textbox', { name: 'Plan Title' })
      await user.clear(title)
      await user.type(title, 'Pro')
      await user.click(screen.getByRole('button', { name: 'Save' }))
      await waitFor(() =>
        expect(put).toHaveBeenCalledWith('/api/subscription/admin/plans/7', {
          plan: expect.objectContaining({ title: 'Pro', total_amount: raw }),
        })
      )
    } finally {
      setConfig(config)
    }
  }
)
