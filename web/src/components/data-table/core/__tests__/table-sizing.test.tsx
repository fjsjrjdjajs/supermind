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
import { act, render, renderHook, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { compile } from 'tailwindcss'
import { assert, expect, it, vi } from 'vitest'

import {
  DataTablePage,
  DataTableView,
  DataTableViewOptions,
  DISABLED_ROW_DESKTOP,
  useDataTable,
} from '@/components/data-table'
import { PHONE_LAYOUT_QUERY } from '@/hooks/use-mobile'

type Row = { name: string; note: string }

const rows: Row[] = [{ name: 'alpha', note: 'first' }]
const NAME_SIZE = 400

// A declared size, a column without one (TanStack counts 150 px) and the
// content-sized actions column: the mix every admin table has.
const columns: ColumnDef<Row>[] = [
  {
    accessorKey: 'name',
    header: 'Name',
    size: NAME_SIZE,
    meta: { detailsBelow: 900 },
  },
  {
    accessorKey: 'note',
    header: 'Note',
    enableSorting: false,
    meta: { detailsBelow: 840 },
    cell: ({ row }) => <button type='button'>{row.original.note}</button>,
  },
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
  hideNote?: boolean
  splitHeader?: boolean
  withPicker?: boolean
  phoneTable?: boolean
}) {
  const table = useReactTable({
    data: props.empty ? [] : rows,
    columns,
    state: { columnVisibility: { note: !props.hideNote } },
    getCoreRowModel: getCoreRowModel(),
    enableColumnResizing: props.resizable,
  })
  if (props.withPicker || props.phoneTable) {
    return (
      <DataTablePage
        table={table}
        columns={columns}
        toolbar={<DataTableViewOptions table={table} />}
        enableCardView={props.phoneTable}
        viewMode='table'
        applyHeaderSize
        showPagination={false}
      />
    )
  }
  return (
    <DataTableView
      table={table}
      splitHeader={props.splitHeader}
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

it('labels the visible fields of a phone table and retains the original sortable row and controls', async () => {
  const matchMedia = window.matchMedia.bind(window)
  const media = vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...matchMedia(query),
    matches: query === PHONE_LAYOUT_QUERY,
  }))
  try {
    const { rerender } = render(<Fixture phoneTable resizable />)
    const table = screen.getByRole('table')
    expect(table).toHaveClass('table-records')
    expect(table.style.minWidth).toBe('')
    const field = screen.getByRole('cell', { name: 'first' })
    expect(field).toHaveAttribute('data-label', 'Note')
    expect(field.closest('tr')).toHaveAttribute('data-sortable-id', '0')
    expect(screen.getAllByRole('button', { name: 'first' })).toHaveLength(1)
    expect(screen.queryByRole('separator')).not.toBeInTheDocument()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Name' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Asc' }))
    expect(nameHeader()).toHaveAttribute('aria-sort', 'ascending')
    rerender(<Fixture phoneTable resizable hideNote />)
    expect(
      screen.queryByRole('button', { name: 'first' })
    ).not.toBeInTheDocument()
  } finally {
    media.mockRestore()
  }
})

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

it('layers the sticky header above horizontally pinned body cells', async () => {
  const { container } = render(<Fixture splitHeader />)
  const head = screen.getByRole('columnheader', { name: 'Actions' })
  const cell = screen.getByRole('cell', { name: 'edit' })
  const header = head.closest('thead')
  assert.isNotNull(header)
  const utilities = await compile('@tailwind utilities;')
  const style = document.createElement('style')
  style.textContent = utilities.build([
    ...header.classList,
    ...head.classList,
    ...cell.classList,
  ])
  container.prepend(style)
  expect(getComputedStyle(head).position).toBe('sticky')
  expect(getComputedStyle(cell).position).toBe('sticky')
  expect(getComputedStyle(header).position).toBe('sticky')
  expect(Number(getComputedStyle(header).zIndex)).toBeGreaterThan(
    Number(getComputedStyle(cell).zIndex)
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

function OrderedTable() {
  const { table } = useDataTable({
    data: rows,
    columns,
    withSortedRowModel: false,
  })
  return <DataTableView table={table} />
}

it('does not offer an inert sort menu when the caller provides already ordered rows', () => {
  render(<OrderedTable />)
  expect(nameHeader()).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Name' })).toBeNull()
})

it('checks all pages and collapsed rows before hiding an optional field, without saving that choice', (ctx) => {
  type Entry = Row & { children?: Entry[] }
  const key = 'table-visibility-test'
  ctx.onTestFinished(() => localStorage.removeItem(key))
  const fields: ColumnDef<Entry>[] = [
    { accessorKey: 'name' },
    { accessorKey: 'note', meta: { hasContent: (row) => !!row.note.trim() } },
    { id: 'actions', cell: () => 'Edit' },
  ]
  const blank = { name: 'Blank', note: ' ' }
  const filled = { name: 'Other', note: 'Available' }
  const initialProps: { data: Entry[]; total?: number } = { data: [blank] }
  const { result, rerender } = renderHook(
    ({ data, total }) =>
      useDataTable({
        data,
        columns: fields,
        columnVisibilityStorageKey: key,
        getSubRows: (row) => row.children,
        initialPagination: { pageIndex: 0, pageSize: 1 },
        manualPagination: total !== undefined,
        totalCount: total,
      }).table,
    { initialProps }
  )
  const visible = () =>
    result.current.getVisibleLeafColumns().map((column) => column.id)
  expect(visible()).toEqual(['name', 'actions'])
  act(() => result.current.getColumn('name')?.toggleVisibility(false))
  expect(JSON.parse(localStorage.getItem(key) ?? '{}')).toEqual({ name: false })
  rerender({ data: [blank, filled] })
  expect(visible()).toEqual(['note', 'actions'])
  rerender({ data: [{ ...blank, children: [filled] }] })
  expect(visible()).toContain('note')
  rerender({ data: [blank], total: 2 })
  expect(visible()).toContain('note')
  rerender({ data: [blank], total: 1 })
  expect(visible()).not.toContain('note')
  act(() => result.current.setSorting([{ id: 'note', desc: false }]))
  expect(visible()).toContain('note')
  act(() => result.current.resetSorting())
  expect(visible()).not.toContain('note')
  act(() => result.current.getColumn('note')?.toggleVisibility(true))
  expect(visible()).toContain('note')
  act(() => result.current.getColumn('note')?.toggleVisibility(false))
  rerender({ data: [filled] })
  expect(visible()).not.toContain('note')
})

it('keeps the column width accessible while resizing with the keyboard', async () => {
  const user = userEvent.setup()
  render(<Fixture resizable />)
  const handle = within(nameHeader()).getByRole('separator')
  handle.focus()
  await user.keyboard('{ArrowRight}')
  expect(handle).toHaveFocus()
  expect(handle).toHaveAttribute('aria-valuenow', String(NAME_SIZE + 10))
  expect(nameHeader().style.width).toBe(`${NAME_SIZE + 10}px`)
})

it('keeps one header and exposes secondary fields on demand when the pane narrows', async () => {
  const user = userEvent.setup()
  let resize = () => {}
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly callback: () => void) {}
      observe(target: Element) {
        if (target.matches('[data-slot=data-table-page]')) {
          resize = this.callback
        }
      }
      disconnect() {}
      unobserve() {}
    }
  )
  try {
    const { rerender } = render(<Fixture withPicker />)
    const table = screen.getByRole('table')
    const frame = table.closest('[data-slot=data-table-page]')
    let width = 720
    Object.defineProperty(frame, 'clientWidth', { get: () => width })
    const sort = screen.getByRole('button', { name: 'Name' })
    sort.focus()

    act(() => resize())
    expect(sort).toHaveFocus()
    expect(table).not.toHaveAttribute('data-layout', 'stacked')
    expect(screen.queryByRole('columnheader', { name: 'Note' })).toBeNull()
    expect(screen.queryByText('first')).toBeNull()
    expect(screen.getByText('edit')).toBeVisible()
    const picker = screen.getByRole('button', { name: 'Columns' })
    await user.click(picker)
    const noteItem = await screen.findByRole('menuitemcheckbox', {
      name: 'Note',
    })
    expect(noteItem).toHaveAccessibleDescription(/.+/)
    expect(
      screen.getByRole('menuitemcheckbox', { name: 'Name' })
    ).not.toHaveAccessibleDescription()
    await user.keyboard('{Escape}')
    const disclosure = screen.getByRole('button', {
      expanded: false,
      name: /row 1/i,
    })
    disclosure.focus()
    await user.keyboard('{Enter}')
    expect(disclosure).toHaveAttribute('aria-expanded', 'true')
    expect(disclosure).toHaveFocus()
    const details = screen.getByRole('row', { name: /Note first/ })
    expect(disclosure).toHaveAttribute('aria-controls', details.id)
    expect(details).toHaveTextContent('Note')
    expect(within(details).getByRole('button', { name: 'first' })).toBeVisible()
    expect(screen.getAllByText('first')).toHaveLength(1)
    await user.keyboard(' ')
    expect(disclosure).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('first')).toBeNull()
    await user.click(disclosure)
    sort.focus()
    width = 1050
    act(() => resize())
    expect(sort).toHaveFocus()
    expect(screen.getByRole('columnheader', { name: 'Note' })).toBeVisible()
    expect(screen.getAllByText('first')).toHaveLength(1)
    expect(disclosure).not.toBeInTheDocument()

    const owner = screen.getByRole('row', { name: /alpha/ })
    screen.getByRole('button', { name: 'first' }).focus()
    width = 700
    act(() => resize())
    expect(owner).toHaveFocus()
    expect(screen.getByRole('button', { name: /row 1/i })).toHaveAttribute(
      'aria-expanded',
      'false'
    )
    await user.click(screen.getByRole('button', { name: /row 1/i }))
    screen.getByRole('button', { name: 'first' }).focus()
    width = 1050
    act(() => resize())
    expect(owner).toHaveFocus()

    width = 720
    act(() => resize())
    await user.click(screen.getByRole('button', { name: /row 1/i }))
    rerender(<Fixture withPicker hideNote />)
    expect(owner).toHaveFocus()
    expect(screen.queryByRole('button', { name: /row 1/i })).toBeNull()
    expect(screen.queryByText('first')).toBeNull()
    expect(screen.queryByText('Note')).toBeNull()

    // Filtering out the last row must not suddenly widen the header.
    rerender(<Fixture withPicker empty />)
    expect(screen.queryByRole('columnheader', { name: 'Note' })).toBeNull()
    expect(screen.getByText('No Data').closest('td')?.colSpan).toBe(
      screen.getAllByRole('columnheader').length
    )
    width = 1050
    act(() => resize())
    expect(screen.getByRole('columnheader', { name: 'Note' })).toBeVisible()
  } finally {
    vi.unstubAllGlobals()
  }
})
