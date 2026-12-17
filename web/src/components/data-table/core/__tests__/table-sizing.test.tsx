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
import {
  type ColumnDef,
  getCoreRowModel,
  useReactTable,
} from '@tanstack/react-table'
import { render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

import { DataTableView, DISABLED_ROW_DESKTOP } from '@/components/data-table'

type Row = { name: string; note: string }

const rows: Row[] = [{ name: 'alpha', note: 'first' }]
const NAME_SIZE = 400

// A declared size, a column without one (TanStack counts 150 px) and the
// content-sized actions column: the mix every admin table has.
const columns: ColumnDef<Row>[] = [
  { accessorKey: 'name', header: 'Name', size: NAME_SIZE },
  { accessorKey: 'note', header: 'Note' },
  {
    id: 'actions',
    header: 'Actions',
    cell: () => 'edit',
    meta: { pinned: 'right' },
  },
]

function Fixture(props: {
  resizable?: boolean
  empty?: boolean
  disabled?: boolean
}) {
  const table = useReactTable({
    data: props.empty ? [] : rows,
    columns,
    getCoreRowModel: getCoreRowModel(),
    enableColumnResizing: props.resizable,
  })
  return (
    <DataTableView
      table={table}
      applyHeaderSize
      tableBodyRowClassName={props.disabled ? DISABLED_ROW_DESKTOP : undefined}
    />
  )
}

function nameHeader() {
  return screen.getByText('Name').closest('th') as HTMLElement
}

function colWidths() {
  return [...document.querySelectorAll('colgroup > col')].map(
    (col) => (col as HTMLElement).style.width
  )
}

it('centres plain headers and the sort control even when its label wraps', () => {
  render(<Fixture />)

  expect(screen.getByRole('columnheader', { name: 'Actions' })).toHaveClass(
    'text-center'
  )
  const sort = screen.getByRole('button', { name: 'Name' })
  expect(sort.parentElement).toHaveClass('justify-center')
  expect(sort).toHaveClass('text-center', 'whitespace-normal')
  expect(sort).not.toHaveClass('-ms-1')
})

it('keeps the pinned action on the disabled row background through hover', () => {
  render(<Fixture disabled />)

  const action = screen.getByRole('cell', { name: 'edit' })
  expect(action).toHaveClass(
    'sticky',
    'bg-table-row',
    'group-hover:bg-table-row-hover'
  )
  expect(action.closest('tr')).toHaveClass(
    '[--table-row:var(--table-disabled)]',
    '[--table-row-hover:var(--table-disabled-hover)]'
  )
})

it('sizes a fixed table by its content instead of declared sizes', () => {
  render(<Fixture />)
  const table = screen.getByRole('table')

  // No floor from the declared sizes (400 + 150 + 150): it made tables wider
  // than the screen and cut their last columns.
  expect(table.style.minWidth).toBe('')
  // Only the actions column keeps a width, as narrow as its buttons.
  expect(colWidths()).toEqual(['', '', '1%'])
  expect(nameHeader().style.width).toBe('')
})

it('keeps declared widths and their floor where the user resizes columns', () => {
  render(<Fixture resizable />)
  const table = screen.getByRole('table')

  expect(table.style.minWidth).toBe('700px')
  expect(colWidths()).toEqual([`${NAME_SIZE}px`, '150px', '1%'])
  expect(nameHeader().style.width).toBe(`${NAME_SIZE}px`)
})

it('leaves an empty resizable table without a floor', () => {
  render(<Fixture resizable empty />)
  expect(screen.getByRole('table').style.minWidth).toBe('')
})

it('reflows an overflowing table with labeled cells, keeping the same controls on resize', () => {
  let resize = () => {}
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resize = callback
      }
      observe() {}
      disconnect() {}
      unobserve() {}
    }
  )
  try {
    render(<Fixture />)
    const table = screen.getByRole('table')
    const panel = table.parentElement as HTMLElement
    let width = 480
    Object.defineProperty(panel, 'clientWidth', { get: () => width })
    Object.defineProperty(table, 'scrollWidth', {
      value: 660,
      configurable: true,
    })
    const sort = screen.getByRole('button', { name: 'Name' })
    sort.focus()

    resize()
    expect(table).toHaveAttribute('data-layout', 'stacked')
    expect(screen.getByText('first').closest('td')).toHaveAttribute(
      'data-label',
      'Note'
    )
    expect(screen.getByText('edit')).toBeVisible()

    // A height-only notification from reflow must not undo the layout.
    Object.defineProperty(table, 'scrollWidth', {
      value: 480,
      configurable: true,
    })
    resize()
    expect(table).toHaveAttribute('data-layout', 'stacked')

    width = 800
    resize()
    expect(table).not.toHaveAttribute('data-layout')
    expect(sort).toHaveFocus()
  } finally {
    vi.unstubAllGlobals()
  }
})
