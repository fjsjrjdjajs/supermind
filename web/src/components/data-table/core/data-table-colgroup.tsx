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
import type { Table as TanstackTable } from '@tanstack/react-table'
import { useContext } from 'react'

import { isContentSizedColumn } from './content-sized-columns'
import { DetailColumnsContext } from './detail-columns'

export function DataTableColgroup<TData>({
  table,
}: {
  table: TanstackTable<TData>
}) {
  const columns = table.getVisibleLeafColumns()
  const details = useContext(DetailColumnsContext)

  return (
    <colgroup>
      {details.size > 0 && <col className='w-9' />}
      {columns.map((column) => {
        if (details.has(column.id)) return null
        const width = getColumnWidth(table, column.id, column.getSize())

        return <col key={column.id} style={{ width }} />
      })}
    </colgroup>
  )
}

function getColumnWidth<TData>(
  table: TanstackTable<TData>,
  columnId: string,
  columnSize: number
) {
  if (isContentSizedColumn(columnId)) {
    return '1%'
  }

  if (table.options.enableColumnResizing === true) {
    return `${columnSize}px`
  }

  return undefined
}
