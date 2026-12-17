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

test('centres the heading while keeping numeric values aligned to the right', () => {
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
  expect(screen.getByRole('cell')).toHaveClass('text-right')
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
