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
import type { Table } from '@tanstack/react-table'
import { useTranslation } from 'react-i18next'

import { Checkbox } from '@/components/ui/checkbox'

/**
 * The checkbox that selects every row of the current page. It is disabled
 * while the page has no rows, where it would have nothing to select.
 */
export function DataTableSelectAllCheckbox<TData>(props: {
  table: Table<TData>
  className?: string
  /** A surrounding label already supplies the visible and accessible name. */
  labelledByParent?: boolean
}) {
  const { t } = useTranslation()
  const { table } = props
  return (
    <>
      <Checkbox
        checked={table.getIsAllPageRowsSelected()}
        indeterminate={table.getIsSomePageRowsSelected()}
        disabled={table.getRowModel().rows.length === 0}
        onCheckedChange={(value) => table.toggleAllPageRowsSelected(!!value)}
        aria-label={props.labelledByParent ? undefined : t('Select all')}
        className={props.className}
      />
      {!props.labelledByParent && (
        <span
          aria-hidden='true'
          className='ms-2 hidden in-data-[layout=stacked]:inline'
        >
          {t('Select all')}
        </span>
      )}
    </>
  )
}
