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
import { expect, test, vi } from 'vitest'

import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'

import { StaticDataTable } from '../static-data-table'

test('uses the same editable rows on phones with per-field labels and a single select all control', async () => {
  const user = userEvent.setup()
  const edit = vi.fn()
  const select = vi.fn()
  const name = 'northwind/production-europe-multilingual-inference-1220'
  render(
    <StaticDataTable
      scrollLabel='Pricing groups'
      tableClassName='min-w-[760px]'
      data={[name]}
      columns={[
        {
          id: 'select',
          header: <Checkbox aria-label='Select all' onCheckedChange={select} />,
          cell: (row) => <Checkbox aria-label={row} />,
        },
        { id: 'name', header: 'Name', cell: (row) => row },
        {
          id: 'ratio',
          header: 'Ratio',
          cell: () => <Input aria-label='Ratio' defaultValue='1.5' />,
        },
        {
          id: 'actions',
          header: 'Actions',
          cell: (row) => <Button onClick={() => edit(row)}>Edit</Button>,
        },
      ]}
    />
  )
  const table = screen.getByRole('table', { name: 'Pricing groups' })
  expect(table).toHaveClass('table-records')
  expect(
    within(table).getByRole('checkbox', { name: 'Select all' }).closest('th')
  ).toHaveAttribute('data-record-field', 'select')
  await user.click(screen.getByRole('checkbox', { name: 'Select all' }))
  expect(select).toHaveBeenCalledOnce()
  const field = within(table).getByRole('textbox', { name: 'Ratio' })
  expect(field.closest('td')).toHaveAttribute('data-label', 'Ratio')
  expect(within(table).getByText(name).closest('td')).toHaveAttribute(
    'data-label',
    'Name'
  )
  await user.type(field, '2')
  await user.click(screen.getByRole('button', { name: 'Edit' }))
  expect(field).toHaveValue('1.52')
  expect(edit).toHaveBeenCalledWith(name)
})
