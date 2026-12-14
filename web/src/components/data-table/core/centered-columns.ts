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
import type { DataTableColumnClassName } from './types'

// Selection checkboxes keep their own edge alignment.
const EDGE_COLUMNS = new Set(['select'])

/**
 * Centres every column under a centred header, for tables read as an even
 * grid. Cell content that is a block (badges, stacked lines) is centred too.
 */
export const centeredColumnClassName: DataTableColumnClassName = (
  columnId,
  kind
) => {
  if (EDGE_COLUMNS.has(columnId)) return undefined
  if (kind === 'header') {
    // Sortable headers are a button that may wrap; centre its lines too.
    return 'text-center [&>div]:justify-center [&_button]:text-center'
  }
  // Label/value grids (created, last used) stay start-aligned inside their
  // centred block so the values line up under each other.
  return 'text-center [&>*]:mx-auto [&>div]:items-center [&>div]:justify-center [&>.grid]:text-start'
}
