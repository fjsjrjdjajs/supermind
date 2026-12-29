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
import { zodResolver } from '@hookform/resolvers/zod'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  RouterContextProvider,
} from '@tanstack/react-router'
import {
  act,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { toast } from 'sonner'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { PHONE_LAYOUT_QUERY } from '@/hooks/use-mobile'
import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { SettingsPageProvider } from '../../components/settings-page-context'
import { positiveIntegerSchema } from '../../utils/numeric-field'
import { GroupRatioForm } from '../group-ratio-form'
import { RatioSettingsCard } from '../ratio-settings-card'

const defaults = {
  GroupRatio: '{"default":1,"vip":0.8}',
  TopupGroupRatio: '{"vip":1.2}',
  UserUsableGroups: '{"default":"Standard access","vip":"Premium access"}',
  GroupGroupRatio: '{}',
  AutoGroups: '["default","vip"]',
  MaxTokenAutoGroups: 5,
  DefaultUseAutoGroup: false,
  GroupSpecialUsableGroup: '{}',
}

const schema = z.object({
  GroupRatio: z.string(),
  TopupGroupRatio: z.string(),
  UserUsableGroups: z.string(),
  GroupGroupRatio: z.string(),
  AutoGroups: z.string(),
  MaxTokenAutoGroups: positiveIntegerSchema('Enter a positive integer'),
  DefaultUseAutoGroup: z.boolean(),
  GroupSpecialUsableGroup: z.string(),
})

function Fixture(props: {
  onSave?: (values: typeof defaults) => Promise<void>
  initial?: Partial<typeof defaults>
  isSaving?: boolean
}) {
  const [actions, setActions] = useState<HTMLDivElement | null>(null)
  const form = useForm({
    defaultValues: { ...defaults, ...props.initial },
    resolver: zodResolver(schema),
  })
  return (
    <SettingsPageProvider actionsContainer={actions}>
      <div ref={setActions} />
      <GroupRatioForm
        form={form}
        onSave={props.onSave ?? (async () => {})}
        isSaving={props.isSaving ?? false}
      />
    </SettingsPageProvider>
  )
}

async function renderGroupSettings() {
  const actions = document.createElement('div')
  let refreshDefaults!: (values: typeof defaults) => void
  const root = createRootRoute()
  const groups = createRoute({
    getParentRoute: () => root,
    path: '/',
    component: function GroupsPage() {
      const [groupDefaults, setGroupDefaults] = useState(defaults)
      refreshDefaults = setGroupDefaults
      return (
        <SettingsPageProvider actionsContainer={actions}>
          <RatioSettingsCard
            visibleTabs={['groups']}
            groupDefaults={groupDefaults}
            toolPricesDefault='{}'
            modelDefaults={{
              BillingMode: '{}',
              BillingExpr: '{}',
              PluginBillingExpr: '{}',
            }}
          />
        </SettingsPageProvider>
      )
    },
  })
  const other = createRoute({
    getParentRoute: () => root,
    path: '/other',
    component: () => <p>Other page</p>,
  })
  const router = createRouter({
    routeTree: root.addChildren([groups, other]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  return { actions, refreshDefaults, router }
}

describe('group settings workspace', () => {
  it('protects duplicate names and edits made during a multi-option save until all changes are saved', async () => {
    let finishWrite!: () => void
    const pending = new Promise<void>((resolve) => {
      finishWrite = resolve
    })
    const put = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true } })
      .mockReturnValueOnce(pending.then(() => ({ data: { success: true } })))
    const success = vi.spyOn(toast, 'success')
    const user = userEvent.setup()
    const { actions, refreshDefaults, router } = await renderGroupSettings()
    const name = screen.getByDisplayValue('vip')
    fireEvent.change(name, { target: { value: 'default' } })
    act(() => router.history.push('/other'))
    await user.click(await screen.findByRole('button', { name: 'Stay' }))
    expect(name).toHaveValue('default')
    expect(name).toHaveAttribute('aria-invalid', 'true')
    fireEvent.change(name, { target: { value: 'vip' } })
    await user.click(screen.getByRole('button', { name: 'Add group' }))
    await user.click(within(actions).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(put).toHaveBeenCalledTimes(1))
    fireEvent.change(screen.getByDisplayValue('Standard access'), {
      target: { value: 'Typed while saving' },
    })
    act(() =>
      refreshDefaults({
        ...defaults,
        GroupRatio: '{"group_1":1,"default":1,"vip":0.8}',
      })
    )
    expect(screen.getByDisplayValue('Typed while saving')).toBeVisible()
    await act(async () => finishWrite())
    await waitFor(() => expect(success).toHaveBeenCalledTimes(1))
    expect(put).toHaveBeenCalledTimes(2)
    act(() => router.history.push('/other'))
    await user.click(await screen.findByRole('button', { name: 'Stay' }))
    expect(screen.getByDisplayValue('Typed while saving')).toBeVisible()
    await user.click(within(actions).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(success).toHaveBeenCalledTimes(2))
    expect(put).toHaveBeenCalledTimes(3)
    act(() => router.history.push('/other'))
    expect(await screen.findByText('Other page')).toBeVisible()
  })

  it('retains a reverted limit when a later group option fails and retries both fields', async () => {
    let finishWrite!: () => void
    const put = vi
      .spyOn(api, 'put')
      .mockImplementationOnce(async () => {
        await new Promise<void>((resolve) => (finishWrite = resolve))
        return { data: { success: true } }
      })
      .mockResolvedValueOnce({
        data: { success: false, message: 'Save failed' },
      })
      .mockResolvedValue({ data: { success: true } })
    const user = userEvent.setup()
    const { actions, refreshDefaults } = await renderGroupSettings()
    await user.click(screen.getByRole('tab', { name: 'Auto group order' }))
    const limit = screen.getByLabelText('Maximum custom groups per token')
    fireEvent.change(limit, { target: { value: '7' } })
    await user.click(
      screen.getByRole('switch', { name: 'Default to auto groups' })
    )
    const save = within(actions).getByRole('button', {
      name: 'Save',
    })
    await user.click(save)
    await waitFor(() => expect(put).toHaveBeenCalledTimes(1))
    fireEvent.change(limit, { target: { value: '5' } })
    act(() => refreshDefaults({ ...defaults, MaxTokenAutoGroups: 7 }))
    await act(async () => finishWrite())
    await waitFor(() => expect(save).toBeEnabled())
    expect(limit).toHaveValue(5)
    await user.click(save)
    await waitFor(() => expect(put).toHaveBeenCalledTimes(4))
    expect(put.mock.calls.slice(2).map(([, request]) => request)).toEqual([
      { key: 'MaxTokenAutoGroups', value: 5 },
      { key: 'DefaultUseAutoGroup', value: true },
    ])
  })

  it('filters by description and clears search without discarding edits', async () => {
    const user = userEvent.setup()
    render(<Fixture />)
    const search = screen.getByRole('textbox', {
      name: 'Search groups by name or description',
    })
    await user.type(search, 'PREMIUM')
    expect(screen.getAllByRole('textbox', { name: 'Group name' })).toHaveLength(
      1
    )
    expect(screen.getByRole('textbox', { name: 'Group name' })).toHaveValue(
      'vip'
    )
    await user.clear(screen.getByRole('spinbutton', { name: 'Ratio' }))
    await user.type(screen.getByRole('spinbutton', { name: 'Ratio' }), '0.6')
    await user.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(screen.getAllByRole('textbox', { name: 'Group name' })).toHaveLength(
      2
    )
    expect(screen.getAllByRole('spinbutton', { name: 'Ratio' })[1]).toHaveValue(
      0.6
    )
    await user.type(search, 'missing')
    expect(screen.getByText('No results found')).toBeVisible()
    expect(
      screen.queryByRole('table', { name: 'Pricing groups' })
    ).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Clear search' })).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Add group' }))
    expect(search).toHaveValue('')
    expect(
      screen
        .getAllByRole<HTMLInputElement>('textbox', { name: 'Group name' })
        .map((input) => input.value)
    ).toEqual(['group_1', 'default', 'vip'])
    expect(screen.getAllByRole('spinbutton', { name: 'Ratio' })[2]).toHaveValue(
      0.6
    )
  })

  it('prepends consecutive new groups and saves them without changing existing settings', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(async (_values: typeof defaults) => {})
    render(<Fixture onSave={onSave} />)

    await user.click(screen.getByRole('button', { name: 'Add group' }))
    await user.click(screen.getByRole('button', { name: 'Add group' }))
    expect(
      screen
        .getAllByRole<HTMLInputElement>('textbox', { name: 'Group name' })
        .map((input) => input.value)
    ).toEqual(['group_2', 'group_1', 'default', 'vip'])

    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const saved = onSave.mock.calls[0][0]
    expect(JSON.parse(saved.GroupRatio)).toEqual({
      group_2: 1,
      group_1: 1,
      default: 1,
      vip: 0.8,
    })
    expect(JSON.parse(saved.UserUsableGroups)).toEqual({
      group_2: '',
      group_1: '',
      default: 'Standard access',
      vip: 'Premium access',
    })
    expect(JSON.parse(saved.TopupGroupRatio)).toEqual({ vip: 1.2 })
    expect(saved.AutoGroups).toBe(defaults.AutoGroups)
  })

  it('ignores unnamed draft rows when saving the pricing groups', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(async (_values: typeof defaults) => {})
    render(<Fixture onSave={onSave} />)
    const add = screen.getByRole('button', { name: 'Add group' })
    await user.click(add)
    await user.click(add)
    await user.clear(screen.getByDisplayValue('group_2'))
    await user.clear(screen.getByDisplayValue('group_1'))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    const [saved] = onSave.mock.calls[0]
    expect(JSON.parse(saved.GroupRatio)).toEqual(
      JSON.parse(defaults.GroupRatio)
    )
    expect(JSON.parse(saved.UserUsableGroups)).toEqual(
      JSON.parse(defaults.UserUsableGroups)
    )
    expect(JSON.parse(saved.TopupGroupRatio)).toEqual(
      JSON.parse(defaults.TopupGroupRatio)
    )
  })

  it('keeps both pricing rows until duplicate names are corrected before saving or opening JSON', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(async (_values: typeof defaults) => {})
    render(<Fixture onSave={onSave} />)
    const name = screen.getByDisplayValue('vip')
    fireEvent.change(name, { target: { value: ' default ' } })
    expect(name).toHaveAttribute('aria-invalid', 'true')

    await user.click(screen.getByRole('tab', { name: 'Auto group order' }))
    const save = screen.getByRole('button', { name: 'Save' })
    await user.click(save)
    expect(onSave).not.toHaveBeenCalled()
    expect(screen.getByRole('tab', { name: 'Pricing groups' })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    await user.click(screen.getByRole('button', { name: 'Switch to JSON' }))
    expect(name).toBeVisible()
    expect(name).toHaveValue(' default ')

    fireEvent.change(name, { target: { value: 'partner' } })
    await user.click(screen.getByRole('button', { name: 'Switch to JSON' }))
    await user.click(screen.getByRole('button', { name: 'Switch to Visual' }))
    expect(screen.getByDisplayValue('partner')).toBeVisible()
    await user.click(save)
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    const [saved] = onSave.mock.calls[0]
    expect(JSON.parse(saved.GroupRatio)).toEqual({ default: 1, partner: 0.8 })
    expect(JSON.parse(saved.TopupGroupRatio)).toEqual({ partner: 1.2 })
    expect(JSON.parse(saved.UserUsableGroups)).toEqual({
      default: 'Standard access',
      partner: 'Premium access',
    })
  })

  it('keeps unfinished visibility rules while switching sections and supports keyboard tabs', async () => {
    const user = userEvent.setup()
    render(
      <Fixture
        initial={{
          GroupSpecialUsableGroup: '{"vip":{"+:default":"Standard"}}',
        }}
      />
    )
    const pricing = screen.getByRole('tab', { name: 'Pricing groups' })
    pricing.focus()
    await user.keyboard('{ArrowRight}{Enter}')
    expect(
      screen.getByRole('tab', { name: 'Special ratio rules' })
    ).toHaveAttribute('aria-selected', 'true')
    expect(
      screen.queryByRole('table', { name: 'Pricing groups' })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'Group visibility' }))
    await user.click(screen.getByRole('button', { name: 'Add rule' }))
    expect(
      screen.getAllByRole('combobox', { name: 'Group name' })
    ).toHaveLength(2)
    await user.click(pricing)
    await user.click(screen.getByRole('tab', { name: 'Group visibility' }))
    expect(
      screen.getAllByRole('combobox', { name: 'Group name' })
    ).toHaveLength(2)
    const toggle = screen.getByRole('button', { name: 'Rules for vip' })
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await user.click(screen.getByRole('button', { name: 'Add rule' }))
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
  })

  it('keeps both overrides when an edit selects an occupied group and saves the corrected ratio', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(async (_values: typeof defaults) => {})
    render(
      <Fixture
        onSave={onSave}
        initial={{ GroupGroupRatio: '{"qa":{"default":1e-8,"vip":0}}' }}
      />
    )
    await user.click(screen.getByRole('tab', { name: 'Special ratio rules' }))
    await user.click(screen.getByRole('button', { name: 'Rules for qa' }))
    const row = screen.getByRole('row', { name: /default/ })
    await user.click(within(row).getByRole('button', { name: 'Edit' }))
    const editor = within(
      screen.getByRole('dialog', { name: 'Edit ratio override' })
    )
    const ratio = editor.getByRole('textbox', { name: 'Ratio' })
    const target = editor.getByRole('combobox', { name: 'Billing group' })
    const update = editor.getByRole('button', { name: 'Apply' })
    expect(ratio).toHaveValue('1e-8')
    expect(update).toBeEnabled()
    await user.click(target)
    await user.click(screen.getByRole('option', { name: 'vip' }))
    expect(target).toHaveAccessibleDescription(
      'An override already exists for this billing group.'
    )
    expect(update).toBeDisabled()
    await user.click(target)
    await user.click(screen.getByRole('option', { name: 'default' }))
    for (const value of [
      '1abc',
      '-1',
      'Infinity',
      '1e999',
      '1e-999',
      '0,',
      '1,2.3',
    ]) {
      fireEvent.change(ratio, { target: { value } })
      expect(ratio).toHaveAttribute('aria-invalid', 'true')
      expect(update).toBeDisabled()
    }
    fireEvent.change(ratio, { target: { value: '0' } })
    expect(update).toBeEnabled()
    fireEvent.change(ratio, { target: { value: '0,75' } })
    await user.click(ratio)
    await user.keyboard('{Escape}')
    const warning = within(screen.getByRole('alertdialog'))
    await user.click(warning.getByRole('button', { name: 'Cancel' }))
    expect(ratio).toHaveValue('0,75')
    await user.click(update)
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    expect(JSON.parse(onSave.mock.calls[0][0].GroupGroupRatio)).toEqual({
      qa: { default: 0.75, vip: 0 },
    })
  })

  it('confirms discarding a selected user group and reopens the empty picker', async () => {
    const user = userEvent.setup()
    render(<Fixture />)
    await user.click(screen.getByRole('tab', { name: 'Special ratio rules' }))
    const add = screen.getByRole('button', { name: 'Add user group' })
    await user.click(add)
    const group = screen.getByRole('combobox', { name: 'User group name' })
    await user.click(group)
    await user.click(screen.getByRole('option', { name: 'vip' }))
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', {
        name: 'Discard changes',
      })
    )
    await user.click(add)
    expect(
      screen.getByRole('combobox', { name: 'User group name' })
    ).toHaveValue('')
  })

  it('reorders and removes auto groups with named controls and saves across sections', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(async (_values: typeof defaults) => {})
    render(<Fixture onSave={onSave} />)
    await user.click(screen.getByRole('tab', { name: 'Auto group order' }))
    const list = screen.getByRole('list', { name: 'Auto group order' })
    expect(
      screen.getByRole('button', { name: 'Move default up' })
    ).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Move vip down' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Move vip up' }))
    expect(within(list).getAllByRole('listitem')[0]).toHaveTextContent('vip')
    await user.click(
      screen.getByRole('switch', { name: 'Default to auto groups' })
    )
    screen.getByRole('button', { name: 'Remove default' }).focus()
    await user.keyboard('{Enter}')
    expect(
      screen.getByRole('button', { name: 'Drag vip to reorder' })
    ).toHaveFocus()
    expect(screen.getByRole('button', { name: 'Move vip up' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Move vip down' })).toBeDisabled()
    await user.click(screen.getByRole('tab', { name: 'Pricing groups' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    expect(onSave.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        AutoGroups: '[\n  "vip"\n]',
        DefaultUseAutoGroup: true,
      })
    )
  })

  it('reorders from the drag handle with arrow keys, preserves unknown groups and saves the new order', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(async (_values: typeof defaults) => {})
    render(
      <Fixture
        onSave={onSave}
        initial={{
          AutoGroups: '["default","vip","retired"]',
          MaxTokenAutoGroups: 1,
        }}
      />
    )
    await user.click(screen.getByRole('tab', { name: 'Auto group order' }))
    const list = screen.getByRole('list', { name: 'Auto group order' })
    const handle = screen.getByRole('button', {
      name: 'Drag default to reorder',
    })
    handle.focus()
    await user.keyboard('{ArrowUp}')
    expect(within(list).getAllByRole('listitem')[0]).toHaveTextContent(
      'default'
    )
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}')
    expect(within(list).getAllByRole('listitem')[2]).toHaveTextContent(
      'default'
    )
    expect(handle).toHaveFocus()
    await user.keyboard('{ArrowUp}')
    expect(within(list).getAllByRole('listitem')[1]).toHaveTextContent(
      'default'
    )
    expect(screen.getByText('Not in pricing table')).toBeVisible()
    await user.click(screen.getByRole('tab', { name: 'Pricing groups' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    expect(JSON.parse(onSave.mock.calls[0][0].AutoGroups)).toEqual([
      'vip',
      'default',
      'retired',
    ])
  })

  it('keeps a single auto group unchanged when using its drag handle keyboard controls', async () => {
    const user = userEvent.setup()
    render(<Fixture initial={{ AutoGroups: '["default"]' }} />)
    await user.click(screen.getByRole('tab', { name: 'Auto group order' }))
    const handle = screen.getByRole('button', {
      name: 'Drag default to reorder',
    })
    handle.focus()
    await user.keyboard('{ArrowUp}{ArrowDown}')
    const list = screen.getByRole('list', { name: 'Auto group order' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(1)
    expect(within(list).getByRole('listitem')).toHaveTextContent('default')
    expect(handle).toHaveFocus()
    expect(
      screen.getByRole('button', { name: 'Move default up' })
    ).toBeDisabled()
    expect(
      screen.getByRole('button', { name: 'Move default down' })
    ).toBeDisabled()
    screen.getByRole('button', { name: 'Remove default' }).focus()
    await user.keyboard('{Enter}')
    expect(screen.getByRole('combobox', { name: 'Add group' })).toHaveFocus()
  })

  it('opens the auto section and focuses its invalid limit when saving from another section', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(async (_values: typeof defaults) => {})
    render(<Fixture onSave={onSave} />)
    await user.click(screen.getByRole('tab', { name: 'Auto group order' }))
    fireEvent.change(
      screen.getByRole('spinbutton', {
        name: 'Maximum custom groups per token',
      }),
      { target: { value: '0' } }
    )
    await user.click(screen.getByRole('tab', { name: 'Pricing groups' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(
        screen.getByRole('tab', { name: 'Auto group order' })
      ).toHaveAttribute('aria-selected', 'true')
    )
    const input = screen.getByRole('spinbutton', {
      name: 'Maximum custom groups per token',
    })
    expect(input).toHaveAttribute('aria-invalid', 'true')
    await waitFor(() => expect(input).toHaveFocus())
    expect(screen.getByText('Enter a positive integer')).toBeVisible()
    expect(onSave).not.toHaveBeenCalled()
  })

  it('shows empty state guidance and disables save during a pending request', async () => {
    const user = userEvent.setup()
    render(
      <Fixture
        isSaving
        initial={{
          GroupRatio: '{}',
          TopupGroupRatio: '{}',
          UserUsableGroups: '{}',
          AutoGroups: '[]',
        }}
      />
    )
    expect(
      screen.getByText('No groups yet. Add a group to get started.')
    ).toBeVisible()
    expect(screen.getByRole('button', { name: 'Saving...' })).toBeDisabled()
    await user.click(screen.getByRole('tab', { name: 'Special ratio rules' }))
    expect(
      screen.getByText('Base group ratios apply until you add an override.')
    ).toBeVisible()
    await user.click(screen.getByRole('tab', { name: 'Auto group order' }))
    expect(screen.getByText('No auto groups configured')).toBeVisible()
  })

  it('preserves pricing edits when switching between visual and JSON editors', async () => {
    const user = userEvent.setup()
    render(<Fixture />)
    await user.clear(
      screen.getAllByRole('textbox', { name: 'Group description' })[1]
    )
    await user.type(
      screen.getAllByRole('textbox', { name: 'Group description' })[1],
      'Updated description'
    )
    await user.click(screen.getByRole('button', { name: 'Switch to JSON' }))
    await user.click(screen.getByRole('button', { name: 'Switch to Visual' }))
    expect(
      screen.getAllByRole('textbox', { name: 'Group description' })[1]
    ).toHaveValue('Updated description')
  })
})

it('keeps the active tab and draft when the available panel width changes', () => {
  let resize = () => {}
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly callback: () => void) {}
      observe(target: Element) {
        if (target.matches('[role=tablist]')) resize = this.callback
      }
      disconnect() {}
      unobserve() {}
    }
  )
  try {
    render(<Fixture onSave={vi.fn(async () => {})} />)
    const active = screen.getByRole('tab', { name: 'Pricing groups' })
    const strip = screen.getByRole('tablist', { name: 'Group settings' })
    const ratio = screen.getAllByRole('spinbutton', { name: 'Ratio' })[1]
    fireEvent.change(ratio, { target: { value: '0.67' } })
    let width = 670
    Object.defineProperties(strip.parentElement, {
      clientWidth: { get: () => width },
      scrollWidth: { get: () => Math.max(width, 720) },
    })
    act(() => active.focus())
    act(() => resize())
    const picker = screen.getByRole('combobox', { name: 'Group settings' })
    expect(picker).toHaveFocus()
    expect(picker).toHaveTextContent('Pricing groups')
    expect(screen.queryByRole('tablist', { name: 'Group settings' })).toBeNull()
    width = 840
    act(() => resize())
    expect(active).toHaveFocus()
    expect(ratio).toHaveValue(0.67)
    act(() => ratio.focus())
    width = 670
    act(() => resize())
    expect(ratio).toHaveFocus()
  } finally {
    vi.unstubAllGlobals()
  }
})

it('keeps the rule count and actions reachable beside a long group name in both editors', async () => {
  const user = userEvent.setup()
  const group = 'previously-configured-group-without-spaces'
  render(
    <Fixture
      initial={{
        GroupGroupRatio: JSON.stringify({ [group]: { default: 0.9 } }),
        GroupSpecialUsableGroup: JSON.stringify({
          [group]: { '+:vip': 'VIP' },
        }),
      }}
    />
  )

  for (const [tab, add] of [
    ['Special ratio rules', 'Add ratio override'],
    ['Group visibility', 'Add rule'],
  ]) {
    await user.click(screen.getByRole('tab', { name: tab }))
    const header = screen.getByRole('button', { name: `Rules for ${group}` })
    expect(header).toHaveAccessibleDescription('Rules: 1')
    expect(within(header).getByText(group)).toHaveClass(
      '[overflow-wrap:anywhere]'
    )
    expect(screen.getByRole('button', { name: add })).toBeVisible()
    expect(
      screen.getByRole('button', { name: `Remove ${group}` })
    ).toBeVisible()
    const panel = within(screen.getByRole('tabpanel', { name: tab }))
    expect(panel.getByText('Not in pricing table')).toBeVisible()
  }
  const picker = screen.getByRole('combobox', {
    name: 'Add rules for a user group',
  })
  expect(picker).toHaveAttribute('placeholder', 'Select a group')
  expect(screen.getByText('Add rules for a user group')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Add rule' }))
  expect(
    screen.getByRole('button', { name: `Rules for ${group}` })
  ).toHaveAccessibleDescription('Rules: 2')
})

it('keeps a visibility description through a temporary hide and saves only the current mode', async () => {
  const user = userEvent.setup()
  const onSave = vi.fn(async (_values: typeof defaults) => {})
  render(
    <Fixture
      onSave={onSave}
      initial={{ GroupSpecialUsableGroup: '{"vip":{"+:default":"Standard"}}' }}
    />
  )
  await user.click(screen.getByRole('tab', { name: 'Group visibility' }))
  const visibility = screen.getByRole('combobox', { name: 'Group visibility' })
  fireEvent.change(screen.getByRole('textbox', { name: 'Description' }), {
    target: { value: 'New caption' },
  })
  await user.click(visibility)
  await user.click(screen.getByRole('option', { name: 'Hidden' }))
  expect(screen.queryByRole('textbox', { name: 'Description' })).toBeNull()
  await user.click(visibility)
  await user.click(screen.getByRole('option', { name: 'Visible' }))
  expect(screen.getByRole('textbox', { name: 'Description' })).toHaveValue(
    'New caption'
  )
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
  expect(JSON.parse(onSave.mock.calls[0][0].GroupSpecialUsableGroup)).toEqual({
    vip: { '+:default': 'New caption' },
  })
  await user.click(visibility)
  await user.click(screen.getByRole('option', { name: 'Hidden' }))
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2))
  expect(JSON.parse(onSave.mock.calls[1][0].GroupSpecialUsableGroup)).toEqual({
    vip: { '-:default': 'remove' },
  })
})

it('switches group settings on a phone and keeps the unsaved ratio', async () => {
  const media = window.matchMedia
  let narrow = true
  const changes = new EventTarget()
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => {
    const original = media(query)
    if (query !== PHONE_LAYOUT_QUERY) return original
    return {
      ...original,
      matches: narrow,
      addEventListener: changes.addEventListener.bind(changes),
      removeEventListener: changes.removeEventListener.bind(changes),
    }
  })
  const onSave = vi.fn(async () => {})
  const user = userEvent.setup()
  render(<Fixture onSave={onSave} />)
  const picker = screen.getByRole('combobox', { name: 'Group settings' })
  const ratio = screen.getAllByRole('spinbutton', { name: 'Ratio' })[1]
  fireEvent.change(ratio, { target: { value: '0.67' } })
  await user.click(picker)
  await user.click(screen.getByRole('option', { name: 'Auto group order' }))
  expect(screen.getByRole('list', { name: 'Auto group order' })).toBeVisible()
  expect(picker).toHaveTextContent('Auto group order')
  await waitFor(() => expect(picker).toHaveFocus())
  await user.keyboard('{Enter}')
  expect(screen.getByRole('option', { name: 'Pricing groups' })).toBeVisible()
  await user.keyboard('{Escape}')
  await waitFor(() => expect(picker).toHaveFocus())
  await user.click(picker)
  await user.click(screen.getByRole('option', { name: 'Pricing groups' }))
  expect(screen.getAllByRole('spinbutton', { name: 'Ratio' })[1]).toHaveValue(
    0.67
  )
  ratio.focus()
  act(() => {
    narrow = false
    changes.dispatchEvent(new Event('change'))
  })
  expect(
    screen.queryByRole('combobox', { name: 'Group settings' })
  ).not.toBeInTheDocument()
  expect(screen.getByRole('tab', { name: 'Pricing groups' })).toHaveAttribute(
    'aria-selected',
    'true'
  )
  expect(ratio).toHaveFocus()
  expect(screen.getAllByRole('tabpanel')).toHaveLength(1)
  expect(onSave).not.toHaveBeenCalled()
  const activeTab = screen.getByRole('tab', { name: 'Pricing groups' })
  act(() => activeTab.focus())
  act(() => {
    narrow = true
    changes.dispatchEvent(new Event('change'))
  })
  expect(screen.getByRole('combobox', { name: 'Group settings' })).toHaveFocus()
  await user.keyboard('{Enter}')
  expect(screen.getByRole('option', { name: 'Auto group order' })).toBeVisible()
  act(() => {
    narrow = false
    changes.dispatchEvent(new Event('change'))
  })
  await waitFor(() => expect(activeTab).toHaveFocus())
  expect(ratio).toHaveValue(0.67)
})

it('offers only the configured model pricing sections on a phone', async () => {
  const media = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...media(query),
    matches: query === PHONE_LAYOUT_QUERY,
  }))
  const user = userEvent.setup()
  vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true, data: {} } })
  const router = createRouter({
    routeTree: createRootRoute(),
    history: createMemoryHistory(),
  })
  render(
    <RouterContextProvider router={router}>
      <QueryClientProvider client={new QueryClient()}>
        <SettingsPageProvider actionsContainer={null}>
          <RatioSettingsCard
            titleKey='Model Pricing'
            visibleTabs={['models', 'tool-prices']}
            groupDefaults={defaults}
            toolPricesDefault='{}'
            modelDefaults={{
              BillingMode: '{}',
              BillingExpr: '{}',
              PluginBillingExpr: '{}',
            }}
          />
        </SettingsPageProvider>
      </QueryClientProvider>
    </RouterContextProvider>
  )
  const picker = screen.getByRole('combobox', { name: 'Model Pricing' })
  expect(picker).toHaveTextContent('Model prices')
  await user.click(picker)
  expect(
    screen.getAllByRole('option').map((option) => option.textContent)
  ).toEqual(['Model prices', 'Tool prices'])
  await user.click(screen.getByRole('option', { name: 'Tool prices' }))
  expect(picker).toHaveTextContent('Tool prices')
  expect(screen.getByRole('tabpanel', { name: 'Tool prices' })).toBeVisible()
})

it('protects the open price draft when leaving via another tab or the sidebar', async () => {
  const user = userEvent.setup()
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  useAuthStore
    .getState()
    .auth.setUser({ id: 1, username: 'root', role: ROLE.SUPER_ADMIN })
  let savedExpression = 'tier("base", p * 0.27 + c * 1.08 + cr * 0.027)'
  const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/option/model_pricing') {
      return {
        data: {
          success: true,
          data: {
            entries: [],
            empty_version: '',
            options: {
              'billing_setting.billing_mode': '{"test-model":"tiered_expr"}',
              'billing_setting.billing_expr': JSON.stringify({
                'test-model': savedExpression,
              }),
              'billing_setting.plugin_billing_expr': '{}',
            },
          },
        },
      }
    }
    return { data: { success: true, data: [], vendors: [] } }
  })
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValue({ data: { success: true, data: { effective: {} } } })
  const root = createRootRoute()
  const prices = createRoute({
    getParentRoute: () => root,
    path: '/',
    component: () => (
      <SettingsPageProvider actionsContainer={null}>
        <RatioSettingsCard
          titleKey='Model Pricing'
          visibleTabs={['models', 'tool-prices']}
          groupDefaults={defaults}
          toolPricesDefault='{}'
          modelDefaults={{
            BillingMode: '{}',
            BillingExpr: '{}',
            PluginBillingExpr: '{}',
          }}
        />
      </SettingsPageProvider>
    ),
  })
  const next = createRoute({
    getParentRoute: () => root,
    path: '/other',
    component: () => <p>Other page</p>,
  })
  const router = createRouter({
    routeTree: root.addChildren([prices, next]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  try {
    await router.load()
    render(
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    )
    await screen.findByText('test-model')
    await waitFor(() => expect(client.isFetching()).toBe(0))
    await user.click(
      within(screen.getByRole('row', { name: /test-model/ })).getByRole(
        'button',
        { name: 'Edit' }
      )
    )
    const input = await screen.findByRole('textbox', { name: 'Input price' })
    fireEvent.change(input, { target: { value: '9.75' } })
    await user.tab()
    const tools = screen.getByRole('tab', { name: 'Tool prices' })
    await user.click(tools)
    await user.click(await screen.findByRole('button', { name: 'Stay' }))
    expect(input).toHaveValue('9.75')
    expect(input).toBeVisible()
    act(() => {
      router.history.push('/other')
    })
    await user.click(await screen.findByRole('button', { name: 'Stay' }))
    expect(input).toBeVisible()
    expect(input).toHaveValue('9.75')
    await user.click(tools)
    await user.click(
      await screen.findByRole('button', { name: 'Discard changes' })
    )
    expect(
      await screen.findByRole('tabpanel', { name: 'Tool prices' })
    ).toBeVisible()
    await user.click(screen.getByRole('tab', { name: 'Model prices' }))
    await user.click(await screen.findByText('test-model'))
    expect(
      await screen.findByRole('textbox', { name: 'Input price' })
    ).not.toHaveValue('9.75')

    let finish!: () => void
    const saved = new Promise<void>((resolve) => {
      finish = resolve
    })
    const patch = vi
      .spyOn(api, 'patch')
      .mockImplementationOnce(async (_url, body) => {
        await saved
        const { changes } = body as {
          changes: { pricing: Record<string, string> }[]
        }
        savedExpression = changes[0].pricing['billing_setting.billing_expr']
        return { data: { success: true } }
      })
    fireEvent.change(screen.getByRole('textbox', { name: 'Input price' }), {
      target: { value: '4.25' },
    })
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await user.click(
      await screen.findByRole('button', { name: 'Confirm and save' })
    )
    await waitFor(() => expect(patch).toHaveBeenCalledOnce())
    act(() => router.history.push('/other'))
    await screen.findByRole('alertdialog', { name: 'Unsaved changes' })
    await act(async () => finish())
    expect(await screen.findByText('Other page')).toBeVisible()
  } finally {
    get.mockRestore()
    post.mockRestore()
    client.clear()
    useAuthStore.getState().auth.reset()
  }
})
