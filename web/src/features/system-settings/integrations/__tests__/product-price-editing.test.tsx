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
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'

import { CreemProductDialog } from '../creem-product-dialog'

test('a product needs a price in cents and a whole number of credits before it can be added', async () => {
  const user = userEvent.setup()
  const onSave = vi.fn()
  render(<CreemProductDialog open onOpenChange={vi.fn()} onSave={onSave} />)

  const add = screen.getByRole('button', { name: 'Add' })
  await user.click(add)
  expect(await screen.findByText('Product name is required')).toBeVisible()
  expect(screen.getByText('Price must be at least 0.01')).toBeVisible()
  const [name, id] = screen.getAllByRole('textbox')
  await user.type(name, 'Test')
  await user.type(id, 'test-product')
  const [price, quota] = screen.getAllByRole('spinbutton')
  fireEvent.change(price, { target: { value: '1.155' } })
  fireEvent.change(quota, { target: { value: '2.5' } })
  await user.click(add)
  expect(
    await screen.findByText('Use at most two decimal places.')
  ).toBeVisible()
  expect(screen.getByText('Enter a whole number')).toBeVisible()
  expect(onSave).not.toHaveBeenCalled()
  fireEvent.change(price, { target: { value: '1.15' } })
  fireEvent.change(quota, { target: { value: '2' } })
  await user.click(add)
  expect(onSave).toHaveBeenCalledOnce()
  expect(onSave).toHaveBeenCalledWith(
    expect.objectContaining({ price: 1.15, quota: 2 })
  )
})

test('a cleared product price cannot save the old price and can be replaced with a fraction', async () => {
  const user = userEvent.setup()
  const onSave = vi.fn()
  const product = {
    name: 'Basic',
    productId: 'prod_basic',
    price: 9,
    quota: 5000,
    currency: 'USD' as const,
  }
  render(
    <CreemProductDialog
      open
      onOpenChange={vi.fn()}
      onSave={onSave}
      editData={product}
    />
  )
  const price = screen.getByRole('spinbutton', { name: 'Price' })
  await user.click(price)
  await user.clear(price)
  expect(price).toHaveValue(null)
  await user.click(screen.getByRole('button', { name: 'Update' }))
  expect(onSave).not.toHaveBeenCalled()
  await user.type(price, '0.25')
  await user.click(screen.getByRole('button', { name: 'Update' }))
  expect(onSave).toHaveBeenCalledWith({ ...product, price: 0.25 })
})
