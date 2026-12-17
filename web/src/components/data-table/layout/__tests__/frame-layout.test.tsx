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
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
} from '@tanstack/react-table'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test } from 'vitest'

import { getResolvedColumnClassName } from '../../core/column-pinning'
import { DataTablePage } from '../data-table-page'
import { MobileCardList } from '../mobile-card-list'

const rows = [{ id: 1, name: 'Production gateway' }]

const columns: ColumnDef<(typeof rows)[number]>[] = [
  { accessorKey: 'name', header: 'Name' },
]

function Fixture(props: {
  toolbar?: React.ReactNode
  viewMode?: 'table' | 'card'
  mobileList?: boolean
}) {
  const table = useReactTable({
    data: rows,
    columns,
    getCoreRowModel: getCoreRowModel(),
  })
  if (props.mobileList) {
    return <MobileCardList table={table} enableRowSelection />
  }
  return (
    <DataTablePage
      table={table}
      columns={columns}
      showPagination={false}
      toolbar={props.toolbar}
      toolbarProps={{ searchPlaceholder: 'Search by name' }}
      enableCardView={props.viewMode !== undefined}
      viewMode={props.viewMode}
      renderCard={(row) => <div>{row.original.name}</div>}
    />
  )
}

// A filter bar directly above the table frame shares its outline.
const JOINED_FRAME =
  '[data-slot=data-table-toolbar] + [data-slot=data-table-frame]'

function tableFrame() {
  return screen
    .getByRole('table')
    .closest('[data-slot=data-table-frame]') as HTMLElement
}

describe('data table frame', () => {
  test('the filter bar and the table read as one frame', () => {
    render(<Fixture />)

    const toolbar = screen.getByRole('group', { name: 'Filters' })
    const frame = tableFrame()

    expect(toolbar.nextElementSibling).toBe(frame)
    expect(frame.matches(JOINED_FRAME)).toBe(true)
    expect(frame.parentElement).toHaveClass(
      '[&>[data-slot=data-table-toolbar]+[data-slot=data-table-frame]]:rounded-t-none',
      '[&>[data-slot=data-table-toolbar]:has(+[data-slot=data-table-frame])]:border-b-0'
    )
  })

  test('a custom filter bar that carries the toolbar slot joins the frame too', () => {
    render(
      <Fixture
        toolbar={<div data-slot='data-table-toolbar'>Custom filters</div>}
      />
    )

    expect(tableFrame().matches(JOINED_FRAME)).toBe(true)
  })

  test('a custom toolbar without the slot keeps its own frame', () => {
    render(<Fixture toolbar={<div>Custom filters</div>} />)

    const frame = tableFrame()
    expect(frame.matches(JOINED_FRAME)).toBe(false)
    expect(frame.parentElement).not.toHaveAttribute('data-joined')
  })

  test('a pinned cell matches the row it sits in and is edged by a hairline', () => {
    const className = getResolvedColumnClassName(undefined, [
      { columnId: 'actions', side: 'right' },
    ])('actions', 'cell')

    expect(className).toContain('bg-table-row')
    expect(className).toContain('group-hover:bg-table-row-hover')
    expect(className).toContain(
      'group-data-[state=selected]:bg-(--data-table-card-bg,var(--brand-subtle))'
    )
    // A border on a sticky cell stays with the collapsed table grid and
    // scrolls away; an inset shadow travels with the cell.
    expect(className).toContain('shadow-[inset_1px_0_0_var(--border)]')
    expect(className).not.toContain('border-s')
    expect(className).not.toContain('hsl(')
    expect(className).not.toContain('bg-background')
  })

  test('a phone row highlights on selection and clears when the page is deselected', async () => {
    const user = userEvent.setup()
    render(<Fixture mobileList />)
    const checkbox = screen.getByRole('checkbox', { name: 'Select row 1' })
    await user.click(checkbox)
    expect(checkbox).toBeChecked()
    const selectedRow = screen
      .getByText('Production gateway')
      .closest('[data-state=selected]')
    expect(selectedRow).toContainElement(checkbox)
    await user.click(screen.getByRole('checkbox', { name: 'Select all' }))
    expect(checkbox).not.toBeChecked()
    expect(selectedRow).not.toHaveAttribute('data-state', 'selected')
  })

  test('a column pinned on the left is edged on its trailing side', () => {
    const className = getResolvedColumnClassName(undefined, [
      { columnId: 'select', side: 'left' },
    ])('select', 'header')

    expect(className).toContain('shadow-[inset_-1px_0_0_var(--border)]')
    expect(className).not.toContain('border-e')
    expect(className).not.toContain('hsl(')
  })

  test('the column picker shows for the table and not for cards', () => {
    const { rerender } = render(<Fixture viewMode='table' />)
    expect(screen.getByRole('button', { name: 'Columns' })).toBeInTheDocument()

    // Cards render their own fields, so hiding columns would change nothing.
    rerender(<Fixture viewMode='card' />)
    expect(screen.queryByRole('button', { name: 'Columns' })).toBeNull()
  })
})
