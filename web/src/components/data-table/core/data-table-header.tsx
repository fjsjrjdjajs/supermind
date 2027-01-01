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
  flexRender,
  type Header,
  type Table as TanstackTable,
} from '@tanstack/react-table'
import { useContext, type KeyboardEvent, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { cn } from '@/lib/utils'

import { DataTableColumnHeader } from './column-header'
import { isContentSizedColumn } from './content-sized-columns'
import { DetailColumnsContext } from './detail-columns'
import type { DataTableColumnClassName } from './types'

const sortDirections: Record<string, 'ascending' | 'descending' | undefined> = {
  asc: 'ascending',
  desc: 'descending',
}

type DataTableHeaderProps<TData> = {
  table: TanstackTable<TData>
  recordLayout?: boolean
  applyHeaderSize?: boolean
  className?: string
  rowClassName?: string
  getColumnClassName?: DataTableColumnClassName
}

function retainHeaderFocus(header: HTMLTableCellElement | null) {
  if (!header) return
  return () => {
    if (header.contains(document.activeElement)) {
      header.parentElement?.focus({ preventScroll: true })
    }
  }
}

export function DataTableHeader<TData>({
  table,
  applyHeaderSize,
  recordLayout,
  className,
  rowClassName,
  getColumnClassName,
}: DataTableHeaderProps<TData>) {
  const { t } = useTranslation()
  const details = useContext(DetailColumnsContext)

  return (
    <TableHeader className={className}>
      {table.getHeaderGroups().map((headerGroup) => (
        <TableRow
          key={headerGroup.id}
          className={rowClassName}
          tabIndex={
            headerGroup.headers.some(
              (header) =>
                header.column.columnDef.meta?.detailPriority !== undefined
            )
              ? -1
              : undefined
          }
        >
          {details.size > 0 && (
            <TableHead className='w-9 px-1'>
              <span className='sr-only'>{t('Details')}</span>
            </TableHead>
          )}
          {headerGroup.headers
            .filter((header) => !details.has(header.column.id))
            .map((header) => (
              <TableHead
                key={header.id}
                ref={
                  header.column.columnDef.meta?.detailPriority !== undefined
                    ? retainHeaderFocus
                    : undefined
                }
                colSpan={header.colSpan}
                aria-sort={sortDirections[String(header.column.getIsSorted())]}
                data-column-id={header.column.id}
                data-record-field={recordLayout ? header.column.id : undefined}
                data-record-sortable={
                  recordLayout && header.column.getCanSort() ? '' : undefined
                }
                data-label={
                  recordLayout && header.column.id === 'select'
                    ? t('Select all')
                    : undefined
                }
                className={cn(
                  'relative',
                  getColumnClassName?.(header.column.id, 'header')
                )}
                style={getHeaderSizeStyle(header, applyHeaderSize)}
              >
                {renderHeaderContent(header)}
                {!recordLayout && shouldRenderColumnResizer(table, header) && (
                  <hr
                    aria-valuemin={header.column.columnDef.minSize}
                    aria-valuemax={header.column.columnDef.maxSize}
                    aria-valuenow={header.getSize()}
                    aria-orientation='vertical'
                    aria-label={t('Resize column')}
                    data-column-resizer
                    tabIndex={0}
                    onDoubleClick={(event) =>
                      handleColumnAutoSize(event, table, header)
                    }
                    onMouseDown={header.getResizeHandler()}
                    onTouchStart={header.getResizeHandler()}
                    onKeyDown={(event) =>
                      handleColumnResizeKeyDown(event, table, header)
                    }
                    className={cn(
                      'focus-ring absolute top-0 right-0 m-0 h-full w-2 cursor-col-resize touch-none border-0 select-none focus-visible:-outline-offset-2',
                      'after:bg-border hover:after:bg-primary after:absolute after:top-2 after:right-0 after:h-[calc(100%-1rem)] after:w-px after:transition-colors',
                      header.column.getIsResizing() && 'after:bg-primary'
                    )}
                  />
                )}
              </TableHead>
            ))}
        </TableRow>
      ))}
    </TableHeader>
  )
}

function handleColumnResizeKeyDown<TData>(
  event: KeyboardEvent<HTMLHRElement>,
  table: TanstackTable<TData>,
  header: Header<TData, unknown>
) {
  const step = event.shiftKey ? 50 : 10

  if (event.key === 'ArrowLeft') {
    event.preventDefault()
    resizeColumnByKeyboard(table, header, -step)
    return
  }

  if (event.key === 'ArrowRight') {
    event.preventDefault()
    resizeColumnByKeyboard(table, header, step)
    return
  }

  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    autoSizeColumn(event.currentTarget, table, header)
  }
}

function resizeColumnByKeyboard<TData>(
  table: TanstackTable<TData>,
  header: Header<TData, unknown>,
  delta: number
) {
  table.setColumnSizing((previous) => ({
    ...previous,
    [header.column.id]: getClampedColumnSize(
      header,
      header.column.getSize() + delta
    ),
  }))
}

function handleColumnAutoSize<TData>(
  event: MouseEvent<HTMLHRElement>,
  table: TanstackTable<TData>,
  header: Header<TData, unknown>
) {
  event.preventDefault()
  autoSizeColumn(event.currentTarget, table, header)
}

function autoSizeColumn<TData>(
  resizerElement: HTMLElement,
  table: TanstackTable<TData>,
  header: Header<TData, unknown>
) {
  const measuredSize = measureColumnContentWidth(
    resizerElement,
    header.column.id
  )

  if (measuredSize === undefined) {
    return
  }

  table.setColumnSizing((previous) => ({
    ...previous,
    [header.column.id]: getClampedColumnSize(header, measuredSize),
  }))
}

function getClampedColumnSize<TData>(
  header: Header<TData, unknown>,
  nextSize: number
) {
  const { minSize, maxSize } = header.column.columnDef

  if (typeof minSize === 'number' && nextSize < minSize) {
    return minSize
  }

  if (typeof maxSize === 'number' && nextSize > maxSize) {
    return maxSize
  }

  return nextSize
}

function measureColumnContentWidth(
  resizerElement: HTMLElement,
  columnId: string
) {
  const tableElement = resizerElement.closest('table')
  if (!tableElement) {
    return undefined
  }

  const cells = tableElement.querySelectorAll<HTMLElement>(
    getColumnElementSelector(columnId)
  )
  if (cells.length === 0) {
    return undefined
  }

  const measuredWidth = [...cells].reduce(
    (maxWidth, cell) => Math.max(maxWidth, measureElementWidth(cell)),
    0
  )

  return measuredWidth > 0 ? Math.ceil(measuredWidth) : undefined
}

function measureElementWidth(element: HTMLElement) {
  const clone = element.cloneNode(true) as HTMLElement

  clone.querySelectorAll('[data-column-resizer]').forEach((resizer) => {
    resizer.remove()
  })

  clone.style.position = 'absolute'
  clone.style.visibility = 'hidden'
  clone.style.pointerEvents = 'none'
  clone.style.left = '-10000px'
  clone.style.top = '0'
  clone.style.width = 'max-content'
  clone.style.minWidth = '0'
  clone.style.maxWidth = 'none'
  clone.style.height = 'auto'
  clone.style.whiteSpace = 'nowrap'

  document.body.append(clone)
  const width = clone.scrollWidth
  clone.remove()

  return width
}

function getColumnElementSelector(columnId: string) {
  const escapedColumnId =
    typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(columnId)
      : columnId.replaceAll('\\', '\\\\').replaceAll('"', '\\"')

  return `[data-column-id="${escapedColumnId}"]`
}

function shouldRenderColumnResizer<TData>(
  table: TanstackTable<TData>,
  header: Header<TData, unknown>
) {
  return (
    table.options.enableColumnResizing === true &&
    !header.isPlaceholder &&
    header.column.getCanResize() &&
    !isContentSizedColumn(header.column.id)
  )
}

function getHeaderSizeStyle<TData>(
  header: Header<TData, unknown>,
  applyHeaderSize: boolean | undefined
) {
  if (!applyHeaderSize || isContentSizedColumn(header.column.id)) {
    return undefined
  }

  // Declared sizes are widths only where the user resizes columns; elsewhere
  // the column takes the width its content needs (see getTableSizing).
  if (header.getContext().table.options.enableColumnResizing !== true) {
    return undefined
  }

  return { width: header.getSize() }
}

function renderHeaderContent<TData>(header: Header<TData, unknown>) {
  if (header.isPlaceholder) return null
  const { header: headerDef, meta } = header.column.columnDef
  // A string header means the user wrote e.g. `header: t('Name')` — auto-render
  // with DataTableColumnHeader so sorting works without boilerplate.
  // A function (including TanStack's default accessor-key fallback) is passed
  // through as-is. meta.label is kept as a fallback for legacy columns.
  if (typeof headerDef === 'string') {
    return <DataTableColumnHeader column={header.column} title={headerDef} />
  }
  if (meta?.label) {
    return <DataTableColumnHeader column={header.column} title={meta.label} />
  }
  return flexRender(headerDef, header.getContext())
}
