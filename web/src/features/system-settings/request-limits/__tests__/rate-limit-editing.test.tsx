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

import { api } from '@/lib/api'

import { SettingsForm } from '../../components/settings-form-layout'
import { SettingsPageProvider } from '../../components/settings-page-context'
import { RateLimitDialog } from '../rate-limit-dialog'
import { RateLimitSection } from '../rate-limit-section'
import { RateLimitVisualEditor } from '../rate-limit-visual-editor'
import { TokenLimitSection } from '../token-limit-section'

test.each([
  {
    name: 'Save rate limits',
    section: (
      <RateLimitSection
        defaultValues={{
          ModelRequestRateLimitEnabled: true,
          ModelRequestRateLimitDurationMinutes: 6,
          ModelRequestRateLimitCount: 150,
          ModelRequestRateLimitSuccessCount: 140,
          ModelRequestRateLimitGroup: '{}',
        }}
      />
    ),
  },
  {
    name: 'Save token limits',
    section: (
      <TokenLimitSection
        defaultValues={{ 'token_setting.max_user_tokens': 750 }}
      />
    ),
  },
])(
  '$name does not substitute defaults for missing numbers',
  async ({ name, section }) => {
    const put = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true } })
    const user = userEvent.setup()
    const actions = document.createElement('div')
    render(
      <QueryClientProvider client={new QueryClient()}>
        <SettingsPageProvider actionsContainer={actions}>
          {section}
        </SettingsPageProvider>
      </QueryClientProvider>
    )

    const fields = screen.getAllByRole('spinbutton')
    for (const field of fields) await user.clear(field)
    const save = within(actions).getByRole('button', { name })
    await user.click(save)
    await waitFor(() => {
      for (const field of fields) expect(field).toBeInvalid()
    })
    expect(put).not.toHaveBeenCalled()

    for (const field of fields) await user.type(field, '12')
    await user.click(save)
    await waitFor(() => expect(put).toHaveBeenCalledTimes(fields.length))
  }
)

test('adding a rate limit cannot replace a group hidden by search', async () => {
  const change = vi.fn()
  const user = userEvent.setup()
  const limits = { demo: [17, 15], spare: [6, 5] }
  render(
    <RateLimitVisualEditor value={JSON.stringify(limits)} onChange={change} />
  )
  const search = screen.getByPlaceholderText('Search by group name')
  await user.type(search, 'spare')
  expect(screen.queryByText('demo')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Add group' }))
  const dialog = within(screen.getByRole('dialog'))
  const name = dialog.getByLabelText('Group Name')
  const add = dialog.getByRole('button', { name: 'Add' })
  for (const [draft, error] of [
    ['demo', 'Group name already exists'],
    ['  demo ', 'Group name already exists'],
    ['  ', 'Group name is required'],
  ]) {
    await user.clear(name)
    await user.type(name, draft)
    await user.click(add)
    expect(await dialog.findByText(error)).toBeVisible()
    expect(change).not.toHaveBeenCalled()
  }
  await user.clear(name)
  await user.type(name, ' additional ')
  await user.click(add)
  await waitFor(() => expect(change).toHaveBeenCalledTimes(1))
  expect(JSON.parse(change.mock.calls[0][0])).toEqual({
    ...limits,
    additional: [0, 1],
  })
  expect(search).toHaveValue('')
})

test('adding a group never submits unsaved page settings, even if the group is invalid', async () => {
  const user = userEvent.setup()
  const saveSettings = vi.fn()
  const saveGroup = vi.fn()
  render(
    <SettingsForm aria-label='Limits' onSubmit={saveSettings}>
      <RateLimitDialog open onOpenChange={vi.fn()} onSave={saveGroup} />
    </SettingsForm>
  )

  const add = screen.getByRole('button', { name: 'Add' })
  await user.click(add)
  expect(await screen.findByText('Group name is required')).toBeVisible()
  expect(saveGroup).not.toHaveBeenCalled()
  expect(saveSettings).not.toHaveBeenCalled()
  await user.type(screen.getByRole('textbox'), 'general')
  await user.click(add)
  expect(saveGroup).toHaveBeenCalledOnce()
  expect(saveGroup).toHaveBeenCalledWith({
    groupName: 'general',
    maxRequests: 0,
    maxSuccess: 1,
  })
  expect(saveSettings).not.toHaveBeenCalled()
  fireEvent.submit(screen.getByRole('form', { hidden: true }))
  expect(saveSettings).toHaveBeenCalledOnce()
})

test('missing limits cannot silently disable throttling or replace an existing limit', async () => {
  const user = userEvent.setup()
  const onSave = vi.fn()
  render(
    <RateLimitDialog
      open
      onOpenChange={vi.fn()}
      onSave={onSave}
      editData={{ groupName: 'basic', maxRequests: 150, maxSuccess: 140 }}
    />
  )
  const requests = screen.getByRole('spinbutton', { name: /Max Requests/ })
  const success = screen.getByRole('spinbutton', { name: /Max Successful/ })
  await user.clear(requests)
  await user.clear(success)
  await user.click(screen.getByRole('button', { name: 'Update' }))
  expect(await screen.findAllByText('Enter a whole number')).toHaveLength(2)
  expect(onSave).not.toHaveBeenCalled()

  await user.type(requests, '0')
  await user.type(success, '20')
  await user.click(screen.getByRole('button', { name: 'Update' }))
  expect(onSave).toHaveBeenCalledWith({
    groupName: 'basic',
    maxRequests: 0,
    maxSuccess: 20,
  })
})

test('clearing a positive limit allows replacement and zero remains invalid', async () => {
  const user = userEvent.setup()
  const onSave = vi.fn()
  render(
    <RateLimitDialog
      open
      onOpenChange={vi.fn()}
      onSave={onSave}
      editData={{ groupName: 'basic', maxRequests: 0, maxSuccess: 1 }}
    />
  )
  const [, success] = screen.getAllByRole('spinbutton')
  await user.click(success)
  await user.clear(success)
  expect(success).toHaveValue(null)
  await user.type(success, '0')
  await user.click(screen.getByRole('button', { name: 'Update' }))
  expect(onSave).not.toHaveBeenCalled()
  await user.clear(success)
  await user.type(success, '15')
  await user.click(screen.getByRole('button', { name: 'Update' }))
  expect(onSave).toHaveBeenCalledWith({
    groupName: 'basic',
    maxRequests: 0,
    maxSuccess: 15,
  })
})
