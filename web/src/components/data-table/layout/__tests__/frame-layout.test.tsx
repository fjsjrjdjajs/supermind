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
import { assert, describe, expect, test } from 'vitest'

import { CopyButton } from '@/components/copy-button'
import { MaskedValueDisplay } from '@/components/masked-value-display'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { TooltipProvider } from '@/components/ui/tooltip'

import { getResolvedColumnClassName } from '../../core/column-pinning'
import { DataTableRowActionMenu } from '../../core/row-action-menu'
import { DataTablePage } from '../data-table-page'
import { MobileCardList } from '../mobile-card-list'

const rows = [{ id: 1, name: 'Production gateway' }]

const columns: ColumnDef<(typeof rows)[number]>[] = [
  { accessorKey: 'name', header: 'Name' },
]

function Fixture(props: {
  columns?: typeof columns
  toolbar?: React.ReactNode
  viewMode?: 'table' | 'card'
  mobileList?: boolean
  paginate?: boolean
  loading?: boolean
  fetching?: boolean
  placeholder?: boolean
  failed?: boolean
  empty?: boolean
}) {
  const tableColumns = props.columns ?? columns
  const table = useReactTable({
    data: props.empty ? [] : rows,
    meta: { isPlaceholderData: props.placeholder },
    manualPagination: props.paginate,
    ...(props.paginate && {
      rowCount: props.empty ? 0 : 40,
      pageCount: props.empty ? 0 : 2,
    }),
    columns: tableColumns,
    getCoreRowModel: getCoreRowModel(),
  })
  if (props.mobileList) {
    return <MobileCardList table={table} enableRowSelection />
  }
  return (
    <DataTablePage
      table={table}
      columns={tableColumns}
      showPagination={props.paginate === true}
      paginationInFooter={false}
      isLoading={props.loading}
      isFetching={props.fetching}
      isError={props.failed}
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

  test('a phone card keeps focus when a preceding field disappears', () => {
    const fields: typeof columns = [
      { accessorKey: 'name', header: 'Name', meta: { mobileTitle: true } },
      { accessorKey: 'id', header: 'ID' },
      {
        id: 'copy',
        header: 'Code',
        cell: () => <CopyButton value='example' aria-label='Copy code' />,
      },
    ]
    const { rerender } = render(<Fixture mobileList columns={fields} />)
    screen.getByRole('button', { name: 'Copy code' }).focus()

    rerender(
      <Fixture mobileList columns={fields.filter((c) => c.header !== 'ID')} />
    )
    expect(screen.queryByText('ID')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Copy code' })).toHaveFocus()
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

test('scrolls only the requested page after its rows load and preserves the offset on refetch', async () => {
  const { rerender } = render(<Fixture paginate fetching />)
  const container = tableFrame().querySelector<HTMLElement>(
    '[data-slot="data-table-scroll"]'
  )
  assert.isNotNull(container)
  container.scrollTop = 320
  await userEvent.click(screen.getByRole('button', { name: 'Go to next page' }))
  expect(container.scrollTop).toBe(320)
  rerender(<Fixture paginate />)
  expect(container.scrollTop).toBe(0)
  container.scrollTop = 100
  rerender(<Fixture paginate fetching />)
  rerender(<Fixture paginate />)
  expect(container.scrollTop).toBe(100)
})

test('only the previous page is inert while fetching, not a refresh of the current rows', () => {
  const { rerender } = render(<Fixture paginate fetching placeholder />)
  expect(tableFrame()).toHaveAttribute('inert')
  expect(
    screen.getByRole('button', { name: 'Go to next page' }).closest('[inert]')
  ).toBeNull()
  rerender(<Fixture paginate fetching />)
  expect(tableFrame()).not.toHaveAttribute('inert')
})

test.each([
  ['Open actions', 'Edit record'],
  ['exam…ple', 'example value'],
])(
  'closes the %s popup only when its rows become placeholders',
  async (trigger, content) => {
    const user = userEvent.setup()
    const fields: typeof columns = [
      ...columns,
      {
        id: 'code',
        header: 'Code',
        cell: () => (
          <MaskedValueDisplay
            label='Full code'
            maskedValue='exam…ple'
            fullValue='example value'
            copyTooltip='Copy code'
            copyAriaLabel='Copy code'
          />
        ),
      },
      {
        id: 'actions',
        header: 'Actions',
        cell: () => (
          <DataTableRowActionMenu ariaLabel='Open actions' modal={false}>
            <DropdownMenuItem>Edit record</DropdownMenuItem>
          </DataTableRowActionMenu>
        ),
      },
    ]
    const page = (fetching: boolean, placeholder = false) => (
      <TooltipProvider>
        <Fixture
          columns={fields}
          fetching={fetching}
          placeholder={placeholder}
        />
      </TooltipProvider>
    )
    const { rerender } = render(page(false))
    await user.click(screen.getByRole('button', { name: trigger }))
    expect(await screen.findByText(content)).toBeVisible()
    rerender(page(true))
    expect(screen.getByText(content)).toBeVisible()
    rerender(page(true, true))
    expect(screen.getByText('Production gateway')).toBeVisible()
    expect(screen.queryByText(content)).not.toBeInTheDocument()
    rerender(page(false))
    expect(screen.queryByText(content)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: trigger }))
    expect(await screen.findByText(content)).toBeVisible()
  }
)

test('the total is unknown while the first page loads', () => {
  const { rerender } = render(<Fixture paginate loading />)
  const nav = screen.getByRole('navigation', { name: 'Page' })
  expect(nav).toHaveTextContent('—')
  rerender(<Fixture paginate failed empty />)
  expect(nav).toHaveTextContent('—')
  rerender(<Fixture paginate empty />)
  expect(nav).not.toHaveTextContent('—')
  expect(nav).toHaveTextContent('0')
  rerender(<Fixture paginate />)
  expect(nav).toHaveTextContent('40')
})
