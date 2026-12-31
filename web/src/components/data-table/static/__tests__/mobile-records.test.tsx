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
import { TableCell, TableRow } from '@/components/ui/table'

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
          id: 'note',
          header: 'Note',
          className: 'min-w-[200px]',
          hasContent: () => false,
          cell: () => '—',
        },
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
  expect(table).toHaveClass('table-records', 'min-w-[760px]')
  expect(
    within(table)
      .getAllByRole('columnheader')
      .map((header) => header.textContent)
  ).toEqual(['', 'Name', 'Ratio', 'Actions'])
  expect(table.querySelectorAll('td')).toHaveLength(4)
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

test('hides a missing field across rows and restores its heading and mobile label when a value arrives', () => {
  const view = (values: Array<number | boolean | null>) => (
    <StaticDataTable
      data={values}
      columns={[
        { id: 'name', header: 'Name', cell: (_, index) => `Row ${index + 1}` },
        {
          id: 'default',
          header: 'Default',
          hasContent: (value) => value !== null,
          cell: (value) => String(value ?? '—'),
        },
      ]}
    />
  )
  const { rerender } = render(view([null, null]))
  expect(screen.queryByRole('columnheader', { name: 'Default' })).toBeNull()
  expect(screen.queryByRole('cell', { name: '—' })).toBeNull()
  rerender(view([null, false, 0]))
  expect(screen.getByRole('columnheader', { name: 'Default' })).toBeVisible()
  for (const name of ['—', 'false', '0']) {
    expect(screen.getByRole('cell', { name })).toHaveAttribute(
      'data-label',
      'Default'
    )
  }
})

test('keeps headers aligned with custom rows and the empty state', () => {
  const columns = [
    { id: 'name', header: 'Name' },
    { id: 'note', header: 'Note', hasContent: () => false },
  ]
  const { rerender } = render(
    <StaticDataTable
      columns={columns}
      data={['First']}
      renderRow={(name) => (
        <TableRow>
          <TableCell>{name}</TableCell>
          <TableCell>Custom note</TableCell>
        </TableRow>
      )}
    />
  )
  expect(screen.getByRole('columnheader', { name: 'Note' })).toBeVisible()
  expect(screen.getByRole('cell', { name: 'Custom note' })).toBeVisible()
  rerender(
    <StaticDataTable columns={columns} data={[]} emptyContent='No rows' />
  )
  expect(screen.getByRole('columnheader', { name: 'Note' })).toBeVisible()
  expect(screen.getByRole('cell', { name: 'No rows' })).toHaveAttribute(
    'colspan',
    '2'
  )
})
