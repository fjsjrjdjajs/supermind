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
import { CaretDownIcon } from '@phosphor-icons/react'
import type { Cell, Row } from '@tanstack/react-table'
import { Fragment } from 'react'
import { useTranslation } from 'react-i18next'

import { StatusBadgeTypeContext } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { cn } from '@/lib/utils'

import { getCellLabel, renderCellContent } from './card-cell-utils'

function orderCardCells<TData>(
  cells: Cell<TData, unknown>[]
): Cell<TData, unknown>[] {
  return [...cells].sort((a, b) => {
    const aOrder = a.column.columnDef.meta?.mobileOrder
    const bOrder = b.column.columnDef.meta?.mobileOrder

    if (aOrder == null && bOrder == null) return 0
    if (aOrder == null) return 1
    if (bOrder == null) return -1
    return aOrder - bOrder
  })
}

/**
 * Shared, column-meta-driven card content rendering for TanStack rows.
 *
 * Both {@link MobileCardList} (mobile) and {@link DataTableCardGrid} (desktop
 * card view) render the same inner content; only the surrounding container
 * differs (single bordered list vs. responsive grid of cards). Keeping the
 * per-row content here guarantees the two stay visually consistent.
 *
 * Column meta extensions (see `card-cell-utils.ts`):
 * - `mobileTitle`  — visible title cells share the left side of the header
 * - `mobileBadge`  — inline with title (right, e.g. status badge)
 * - `mobileHidden` — hidden in card content
 */

/**
 * Compact content — structured layout with title header + side-by-side fields.
 * Used when columns define mobileTitle or mobileBadge meta.
 *
 * Visual structure:
 *   [Title content]             [Badge]
 *   [Field1 label] [Field2 label]
 *   [Field1 value] [Field2 value]
 *                          [Actions ⋯]
 */
function CompactContent<TData>({ row }: { row: Row<TData> }) {
  const { t } = useTranslation()
  const allCells = row
    .getVisibleCells()
    .filter((cell) => cell.column.id !== 'select')

  const titleCells = allCells.filter(
    (cell) => cell.column.columnDef.meta?.mobileTitle
  )
  const badgeCell = allCells.find(
    (cell) => cell.column.columnDef.meta?.mobileBadge
  )
  const actionsCell = allCells.find((c) => c.column.id === 'actions')
  const fieldCells = orderCardCells(
    allCells.filter(
      (c) =>
        !c.column.columnDef.meta?.mobileTitle &&
        c !== badgeCell &&
        c !== actionsCell &&
        !c.column.columnDef.meta?.mobileHidden
    )
  )

  const details = fieldCells.filter(
    (cell) => cell.column.columnDef.meta?.mobileDetail
  )
  return (
    <>
      {/* Row 1: Title + Badge */}
      <div className='flex flex-wrap items-center justify-between gap-2'>
        {titleCells.length > 0 && (
          <div
            className={cn(
              'min-w-0 flex-[1_1_10rem] text-sm font-medium [&_[data-slot=status-badge]]:max-w-full [&_[data-slot=status-badge]]:whitespace-normal',
              titleCells.length > 1 && 'flex items-center gap-2'
            )}
          >
            {titleCells.map((cell) => (
              <Fragment key={cell.id}>{renderCellContent(cell)}</Fragment>
            ))}
          </div>
        )}
        {badgeCell && (
          <div className='max-w-full min-w-0 [&_[data-slot=status-badge]]:max-w-full'>
            {renderCellContent(badgeCell)}
          </div>
        )}
      </div>

      <CardFields
        cells={fieldCells.filter(
          (cell) => !cell.column.columnDef.meta?.mobileDetail
        )}
      />
      {details.length ? (
        <Collapsible>
          <div className='mt-1 flex flex-wrap items-center justify-between gap-1'>
            <CollapsibleTrigger
              render={
                <Button
                  type='button'
                  variant='ghost'
                  size='sm'
                  className='group px-0'
                />
              }
            >
              {t('Details')}
              <CaretDownIcon
                aria-hidden='true'
                className='group-aria-expanded:rotate-180'
              />
            </CollapsibleTrigger>
            {actionsCell && renderCellContent(actionsCell)}
          </div>
          <CollapsibleContent className='mt-1 border-t pt-1'>
            <CardFields cells={details} />
          </CollapsibleContent>
        </Collapsible>
      ) : (
        actionsCell && (
          <div className='mt-1 -mb-0.5 flex justify-end'>
            {renderCellContent(actionsCell)}
          </div>
        )
      )}
    </>
  )
}

function CardFields<TData>({ cells }: { cells: Cell<TData, unknown>[] }) {
  if (!cells.length) return null

  // Place each label/value pair in the same grid. A shared baseline keeps text
  // level with buttons, and stable cell keys keep focus when columns are hidden.
  let valueRow = 0
  let halfFilled = false
  return (
    <StatusBadgeTypeContext.Provider value='text'>
      <div className='mt-1.5 grid min-w-0 grid-cols-2 gap-x-3 gap-y-1'>
        {cells.map((cell) => {
          const label = getCellLabel(cell)
          const fullWidth = cell.column.columnDef.meta?.mobileFullWidth
          if (!halfFilled || fullWidth) valueRow += 2
          halfFilled = !halfFilled && !fullWidth
          return (
            <div
              key={cell.id}
              className={cn('contents', fullWidth && '*:col-span-full')}
            >
              {label && (
                <div
                  className='text-muted-foreground text-2xs min-w-0 wrap-anywhere select-none'
                  style={{ gridRow: valueRow - 1 }}
                >
                  {label}
                </div>
              )}
              <div
                className='mb-1 min-w-0 self-baseline overflow-hidden text-xs wrap-anywhere only:self-stretch focus-within:overflow-visible [&_:is([data-slot=badge-cell],[data-slot=provider-badge],[data-slot=status-badge])]:ml-0'
                style={{
                  gridRow: label ? valueRow : `${valueRow - 1} / span 2`,
                }}
              >
                {renderCellContent(cell) ?? '-'}
              </div>
            </div>
          )
        })}
      </div>
    </StatusBadgeTypeContext.Provider>
  )
}

/**
 * Fallback content — condensed label:value pairs for tables without
 * mobileTitle/mobileBadge. Still respects mobileHidden.
 */
function FallbackContent<TData>({ row }: { row: Row<TData> }) {
  const allCells = row
    .getVisibleCells()
    .filter((cell) => cell.column.id !== 'select')

  const actionsCell = allCells.find((c) => c.column.id === 'actions')
  const contentCells = orderCardCells(
    allCells.filter(
      (c) => c.column.id !== 'actions' && !c.column.columnDef.meta?.mobileHidden
    )
  )

  return (
    <>
      {contentCells.map((cell) => {
        const label = getCellLabel(cell)

        if (!label) {
          return (
            <div
              key={cell.id}
              className='flex justify-end overflow-hidden [&_:is([data-slot=badge-cell],[data-slot=provider-badge],[data-slot=status-badge])]:ml-0'
            >
              <StatusBadgeTypeContext.Provider value='text'>
                {renderCellContent(cell)}
              </StatusBadgeTypeContext.Provider>
            </div>
          )
        }

        return (
          <div
            key={cell.id}
            className='flex items-start justify-between gap-2 overflow-hidden'
          >
            <span className='text-muted-foreground text-2xs shrink-0 font-medium select-none'>
              {label}
            </span>
            <div className='flex min-w-0 flex-1 items-center justify-end overflow-hidden text-xs [&_:is([data-slot=badge-cell],[data-slot=provider-badge],[data-slot=status-badge])]:ml-0'>
              <StatusBadgeTypeContext.Provider value='text'>
                {renderCellContent(cell) ?? '-'}
              </StatusBadgeTypeContext.Provider>
            </div>
          </div>
        )
      })}
      {actionsCell && (
        <div className='-mb-0.5 flex justify-end pt-0.5'>
          {renderCellContent(actionsCell)}
        </div>
      )}
    </>
  )
}

/**
 * Renders a single row's card content, auto-selecting the compact or fallback
 * layout. Callers compute `compact` once per table (via `tableHasCompactMeta`)
 * and pass it down to avoid recomputation per row.
 */
export function CardRowContent<TData>(props: {
  row: Row<TData>
  compact: boolean
}) {
  return props.compact ? (
    <CompactContent row={props.row} />
  ) : (
    <FallbackContent row={props.row} />
  )
}
