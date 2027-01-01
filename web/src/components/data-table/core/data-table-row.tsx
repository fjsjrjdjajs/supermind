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
import { CaretRightIcon } from '@phosphor-icons/react'
import {
  flexRender,
  type Cell,
  type Row,
  type Table as TanstackTable,
} from '@tanstack/react-table'
import * as React from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { TableCell, TableRow } from '@/components/ui/table'
import { cn } from '@/lib/utils'

import { getCellLabel } from '../layout/card-cell-utils'
import { DetailColumnsContext } from './detail-columns'
import { TruncatedCell } from './truncated-cell'
import type { DataTableColumnClassName } from './types'

type DataTableRowProps<TData> = {
  row: Row<TData>
  className?: string
  detailListClassName?: string
  getColumnClassName?: DataTableColumnClassName
  recordLayout?: boolean
  cellRenderColumns?: TanstackTable<TData>['options']['columns']
} & Omit<React.ComponentProps<typeof TableRow>, 'children'>

type DataTableRowInnerProps<TData> = DataTableRowProps<TData> & {
  isSelected: boolean
  isExpanded: boolean
  /**
   * Stable signature of currently visible leaf columns for this row.
   * Captured outside the memo comparator so visibility toggles re-render
   * even when the TanStack row object reference stays the same.
   */
  visibleColumnIds: string
}

function retainFocusOnRow(field: HTMLElement | null) {
  if (!field) return
  return () => {
    if (!field.contains(document.activeElement)) return
    const row = field.closest('tr')
    const owner = row?.hasAttribute('data-sortable-id')
      ? row
      : row?.previousElementSibling
    if (owner instanceof HTMLElement) owner.focus({ preventScroll: true })
  }
}

function DataTableRowInner<TData>({
  row,
  isSelected,
  isExpanded,
  className,
  detailListClassName,
  getColumnClassName,
  cellRenderColumns,
  visibleColumnIds,
  recordLayout,
  ...rowProps
}: DataTableRowInnerProps<TData>) {
  // Destructured only to keep them out of `rowProps` (not valid DOM attrs)
  // and to feed the memo comparator below; intentionally unused here.
  void cellRenderColumns
  void visibleColumnIds
  void isExpanded

  const { t } = useTranslation()
  const details = React.useContext(DetailColumnsContext)
  const detailId = React.useId()
  const [open, setOpen] = React.useState(false)
  if (open && !details.size) setOpen(false)
  const expanded = details.size > 0 && open
  const cells = row.getVisibleCells()
  const labelCell = details.size
    ? row
        .getAllCells()
        .find((cell) => cell.column.columnDef.meta?.rowDetailsLabel)
    : undefined
  const detailsLabel = labelCell?.column.columnDef.meta?.rowDetailsLabel?.(
    labelCell.getContext()
  )

  return (
    <>
      <TableRow
        data-sortable-id={row.id}
        tabIndex={-1}
        data-state={isSelected ? 'selected' : undefined}
        className={className}
        {...rowProps}
      >
        {details.size > 0 && (
          <TableCell ref={retainFocusOnRow} className='w-9 px-1'>
            <Button
              type='button'
              variant='ghost'
              size='icon-sm'
              className='aria-expanded:bg-accent aria-expanded:text-signal'
              aria-label={
                detailsLabel ??
                t('Details for row {{number}}', {
                  number: row.index + 1,
                })
              }
              aria-expanded={expanded}
              aria-controls={expanded ? detailId : undefined}
              onClick={() => setOpen(!expanded)}
            >
              <CaretRightIcon
                className={cn('size-4', expanded && 'rotate-90')}
              />
            </Button>
          </TableCell>
        )}
        {cells.map((cell) => {
          if (details.has(cell.column.id)) return null
          const renderedCell = renderCellContent(cell)

          return (
            <TableCell
              key={cell.id}
              ref={
                cell.column.columnDef.meta?.detailsBelow ||
                cell.column.columnDef.meta?.detailPriority !== undefined
                  ? retainFocusOnRow
                  : undefined
              }
              data-column-id={cell.column.id}
              data-record-field={recordLayout ? cell.column.id : undefined}
              data-label={
                recordLayout ? getCellLabel(cell) || undefined : undefined
              }
              data-half={
                recordLayout &&
                !cell.column.columnDef.meta?.mobileTitle &&
                cell.column.id !== 'actions'
                  ? ''
                  : undefined
              }
              className={cn(
                'max-w-full min-w-0',
                renderedCell.isPrimitive && 'overflow-hidden',
                getColumnClassName?.(cell.column.id, 'cell')
              )}
            >
              {renderedCell.content}
            </TableCell>
          )
        })}
      </TableRow>
      {expanded && (
        <TableRow id={detailId} className='bg-muted/40'>
          <TableCell colSpan={cells.length - details.size + 1}>
            <dl
              className={cn(
                'grid grid-cols-[repeat(auto-fit,minmax(min(10rem,100%),1fr))] gap-3 px-2 py-1',
                detailListClassName
              )}
            >
              {cells
                .filter((cell) => details.has(cell.column.id))
                .map((cell) => (
                  <div
                    key={cell.id}
                    ref={retainFocusOnRow}
                    data-column-id={cell.column.id}
                    className='flex min-w-0 flex-col items-center gap-1 text-center'
                  >
                    <dt className='text-muted-foreground text-xs'>
                      {getCellLabel(cell)}
                    </dt>
                    <dd className='max-w-full min-w-0 wrap-anywhere'>
                      {renderCellContent(cell).content}
                    </dd>
                  </div>
                ))}
            </dl>
          </TableCell>
        </TableRow>
      )}
    </>
  )
}

const MemoizedDataTableRow = React.memo(DataTableRowInner, (prev, next) => {
  // TanStack retains each row object through selection, expansion and
  // visibility changes. Compare the values captured at render time so
  // a parent row's disclosure follows its children opening and closing.
  //
  // Column cell renderers (and getColumnClassName) can close over external
  // state while the row stays stable, so column definitions and the class
  // resolver are part of the render identity and must be compared too.
  return (
    prev.row === next.row &&
    prev.className === next.className &&
    prev.detailListClassName === next.detailListClassName &&
    prev.recordLayout === next.recordLayout &&
    prev.isSelected === next.isSelected &&
    prev.isExpanded === next.isExpanded &&
    prev.visibleColumnIds === next.visibleColumnIds &&
    prev.getColumnClassName === next.getColumnClassName &&
    prev.cellRenderColumns === next.cellRenderColumns
  )
}) as typeof DataTableRowInner

export function DataTableRow<TData>(props: DataTableRowProps<TData>) {
  const visibleColumnIds = props.row
    .getVisibleCells()
    .map((cell) => cell.column.id)
    .join('\0')

  return (
    <MemoizedDataTableRow
      {...props}
      isSelected={props.row.getIsSelected()}
      isExpanded={props.row.getIsExpanded()}
      visibleColumnIds={visibleColumnIds}
    />
  )
}

function renderCellContent<TData>(cell: Cell<TData, unknown>) {
  const content = flexRender(cell.column.columnDef.cell, cell.getContext())
  const textContent = getPrimitiveTextContent(content)

  if (!textContent) {
    return { content, isPrimitive: false }
  }

  return {
    content: (
      <TruncatedCell tooltipContent={textContent}>{content}</TruncatedCell>
    ),
    isPrimitive: true,
  }
}

function getPrimitiveTextContent(content: React.ReactNode): string | null {
  if (typeof content === 'string' || typeof content === 'number') {
    return String(content)
  }

  return null
}
