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
import { render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../table'

test('centres headings and numeric values on the same axis', () => {
  render(
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className='text-right'>Count</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow>
          <TableCell className='text-right'>42</TableCell>
        </TableRow>
      </TableBody>
    </Table>
  )

  expect(screen.getByRole('columnheader')).toHaveClass('text-center')
  expect(screen.getByRole('cell')).toHaveClass('text-center')
  expect(screen.getByRole('cell')).not.toHaveClass('text-right')
})

test('centres action groups and multiline values while preserving label and value alignment inside grids', () => {
  render(
    <Table>
      <TableBody>
        <TableRow>
          <TableCell>
            <div className='flex justify-end'>
              <button type='button'>Edit</button>
              <button type='button'>Copy</button>
            </div>
          </TableCell>
          <TableCell>
            <div className='grid w-fit grid-cols-2'>
              <span>Created</span>
              <time>12:34</time>
              <span>Updated</span>
              <time>13:45</time>
            </div>
          </TableCell>
        </TableRow>
      </TableBody>
    </Table>
  )
  const [actions, dates] = screen.getAllByRole('cell')
  expect(actions).toHaveClass('text-center', '[&>.flex]:justify-center-safe')
  expect(dates).toHaveClass('[&>*]:mx-auto', '[&>.grid]:text-start')
})

// Cells share one size and weight so a table reads as one grid, but keys and
// IDs keep their monospace face and a badge keeps its own compact type.
test('cells level size and weight without overriding the font family or badge type', () => {
  render(
    <Table>
      <TableBody>
        <TableRow>
          <TableCell>sk-1234</TableCell>
        </TableRow>
      </TableBody>
    </Table>
  )

  const table = screen.getByRole('table')
  expect(table.className).not.toContain('[font-family:inherit]')
  expect(table).toHaveClass(
    '[&_:is(th,td)_:not([data-slot$=badge],[data-slot$=badge]_*)]:[font-size:inherit]',
    '[&_:is(th,td)_:not([data-slot$=badge],[data-slot$=badge]_*)]:[font-weight:inherit]'
  )
})
