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
import type { Row, Table } from '@tanstack/react-table'

export type BulkActionTarget = {
  rowId: string
  id: number
  name: string
}

export function getBulkActionTargets<T extends { id: number; name: string }>(
  rows: Row<T>[]
): BulkActionTarget[] {
  return rows.map(({ id: rowId, original }) => ({
    rowId,
    id: original.id,
    name: original.name,
  }))
}

export function clearBulkActionTargets<T>(
  table: Table<T>,
  targets: readonly { rowId: string }[]
) {
  table.setRowSelection((previous) => {
    const next = { ...previous }
    for (const { rowId } of targets) delete next[rowId]
    return next
  })
}
