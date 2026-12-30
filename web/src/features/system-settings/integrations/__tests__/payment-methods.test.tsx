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
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'

import { PaymentMethodsVisualEditor } from '../payment-methods-visual-editor'

it('starts without templates and allows entering a custom payment method', async () => {
  render(<PaymentMethodsVisualEditor value='[]' onChange={vi.fn()} />)
  expect(
    screen.queryByRole('button', { name: 'Templates' })
  ).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Add method' }))
  expect(screen.getByLabelText('Name')).toHaveValue('')
  await userEvent.type(screen.getByLabelText('Name'), 'My payment')
  expect(screen.getByLabelText('Name')).toHaveValue('My payment')
})

it('keeps a built-in icon and zero minimum until filtering to methods without either', async () => {
  render(
    <PaymentMethodsVisualEditor
      value={JSON.stringify([
        { name: 'Wire', type: 'custom' },
        { name: 'Card', type: 'stripe', min_topup: '0' },
      ])}
      onChange={vi.fn()}
    />
  )
  const table = within(screen.getByRole('table'))
  expect(table.getByRole('cell', { name: /SiStripe/ })).toBeVisible()
  expect(table.getByRole('cell', { name: '0' })).toBeVisible()
  await userEvent.type(
    screen.getByPlaceholderText('Search payment methods'),
    'Wire'
  )
  expect(table.getByRole('cell', { name: 'Wire' })).toBeVisible()
  expect(table.queryByRole('columnheader', { name: 'Icon' })).toBeNull()
  expect(table.queryByRole('columnheader', { name: 'Min Top-up' })).toBeNull()
  expect(screen.queryByText('Icon')).toBeNull()
  expect(table.getByRole('button', { name: 'Edit' })).toBeEnabled()
})
