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
import { expect, it, vi } from 'vitest'

import { PermissionMatrix } from '../permission-matrix'

it('opens permission details by click and keyboard without toggling or submitting', async () => {
  const user = userEvent.setup()
  const onChange = vi.fn()
  const submit = vi.fn()
  render(
    <form onSubmit={submit}>
      <PermissionMatrix
        value={{}}
        onChange={onChange}
        resources={[
          {
            resource: 'users',
            label_key: 'Users',
            actions: [
              {
                action: 'read',
                label_key: 'View',
                description_key: 'List users',
              },
            ],
          },
        ]}
      />
    </form>
  )

  const help = screen.getByRole('button', { name: /Details/ })
  await user.click(help)
  const popup = await screen.findByRole('dialog')
  expect(within(popup).getByText('List users')).toBeVisible()
  await user.click(help)
  await waitFor(() => expect(popup).not.toBeInTheDocument())
  help.focus()
  await user.keyboard('{Enter}')
  expect(await screen.findByRole('dialog')).toBeVisible()
  await user.keyboard('{Escape}')
  await waitFor(() => expect(help).toHaveFocus())
  expect(help).toHaveAttribute('aria-expanded', 'false')
  expect(onChange).not.toHaveBeenCalled()
  expect(submit).not.toHaveBeenCalled()
})

// jsdom computes no layout, so this pins the classes that produce it; the
// widths were measured in a browser at 390 px.
it('lets a group header wrap so it fits a phone-width dialog', () => {
  render(
    <PermissionMatrix
      value={{}}
      onChange={vi.fn()}
      groups={[
        {
          key: 'admin',
          labelKey: 'Administration',
          resources: [
            {
              resource: 'users',
              label_key: 'Users',
              actions: [
                { action: 'read', label_key: 'View', description_key: 'View' },
              ],
            },
          ],
        },
      ]}
    />
  )
  const header = screen.getByRole('button', { name: /Administration/ })
  expect(header).toHaveClass('min-w-0', 'flex-wrap')
  const details = screen.getByRole('button', { name: /Details/ })
  expect(details.parentElement).toHaveClass('w-full', 'justify-between')
})
