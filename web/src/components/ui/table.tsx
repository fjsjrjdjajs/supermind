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
'use client'

import * as React from 'react'

import { cn } from '@/lib/utils'

import { useTableLayout } from './use-table-layout'

function Table({
  className,
  withContainer = true,
  ref,
  ...props
}: React.ComponentProps<'table'> & { withContainer?: boolean }) {
  const tableRef = useTableLayout(props.children)
  React.useImperativeHandle(ref, () => tableRef.current as HTMLTableElement, [
    tableRef,
  ])
  const table = (
    <table
      ref={tableRef}
      data-slot='table'
      className={cn(
        'w-full caption-bottom text-ui tabular-nums [font-family:var(--font-body)] [&_td]:text-ui [&_td]:font-normal [&_th]:text-xs [&_:is(th,td)_:not([data-slot$=badge],[data-slot$=badge]_*)]:[font-size:inherit] [&_:is(th,td)_:not([data-slot$=badge],[data-slot$=badge]_*)]:[font-weight:inherit]',
        '[&_:is(td,th)_[data-table-text=secondary]]:text-xs [&_[data-table-text=secondary]]:font-normal',
        // A number, amount or duration never breaks inside itself; a tight
        // table wraps between values instead.
        '[&_td_.tabular-nums]:whitespace-nowrap',
        className
      )}
      {...props}
    />
  )

  if (!withContainer) return table

  return (
    <div
      data-slot='table-container'
      className='visible-scrollbar relative w-full overflow-x-auto overflow-y-hidden'
    >
      {table}
    </div>
  )
}

function TableHeader({ className, ...props }: React.ComponentProps<'thead'>) {
  return (
    <thead
      data-slot='table-header'
      className={cn(
        'bg-table-header [--table-row-hover:var(--table-header-hover)] [&_tr]:border-b',
        className
      )}
      {...props}
    />
  )
}

function TableBody({ className, ...props }: React.ComponentProps<'tbody'>) {
  return (
    <tbody
      data-slot='table-body'
      className={cn('[&>tr]:h-10 [&_tr:last-child]:border-0', className)}
      {...props}
    />
  )
}

function TableFooter({ className, ...props }: React.ComponentProps<'tfoot'>) {
  return (
    <tfoot
      data-slot='table-footer'
      className={cn(
        'bg-table-header border-t font-medium [&>tr]:last:border-b-0',
        className
      )}
      {...props}
    />
  )
}

function TableRow({ className, ...props }: React.ComponentProps<'tr'>) {
  return (
    <tr
      data-slot='table-row'
      className={cn(
        'group border-b hover:bg-table-row-hover has-aria-expanded:bg-table-row-hover data-[state=selected]:bg-(--data-table-card-bg,var(--brand-subtle))',
        className
      )}
      {...props}
    />
  )
}

type TableColumnProps<Tag extends 'th' | 'td'> = React.ComponentProps<Tag> & {
  'data-column-id'?: string
}

// Align only the outer block. In a tight cell safe centring leaves the start
// of overflowing content reachable. Selection controls keep their own edge.
const columnContent =
  '[&>*]:mx-auto [&>.flex]:justify-center-safe [&>.grid]:justify-center-safe'

function TableHead({ className, ...props }: TableColumnProps<'th'>) {
  return (
    <th
      data-slot='table-head'
      className={cn(
        'text-muted-foreground h-8 px-3 py-1.5 @max-[75rem]/table:px-2 @max-[64rem]/table:px-1.5 align-middle font-medium text-balance [&:has([role=checkbox])]:pr-0.5',
        className,
        'text-center',
        props['data-column-id'] !== 'select' && columnContent
      )}
      {...props}
    />
  )
}

function TableCell({ className, ...props }: TableColumnProps<'td'>) {
  return (
    <td
      data-slot='table-cell'
      className={cn(
        'px-3 py-2 align-middle @max-[75rem]/table:px-2 @max-[64rem]/table:px-1.5 [&:has([role=checkbox])]:pr-0.5',
        className,
        props['data-column-id'] !== 'select' && [
          columnContent,
          // Preserve the internal alignment of paired labels and dates.
          'text-center [&>.flex-col]:w-fit [&>.grid]:text-start',
        ]
      )}
      {...props}
    />
  )
}

function TableCaption({
  className,
  ...props
}: React.ComponentProps<'caption'>) {
  return (
    <caption
      data-slot='table-caption'
      className={cn('text-muted-foreground mt-4 text-sm', className)}
      {...props}
    />
  )
}

export {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableHead,
  TableRow,
  TableCell,
  TableCaption,
}
