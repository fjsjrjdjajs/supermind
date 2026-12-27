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
import { flexRender, type Table } from '@tanstack/react-table'
import { useTranslation } from 'react-i18next'

import { DataTableSelectAllCheckbox } from '@/components/data-table'

import type { ModelRow } from './model-pricing-snapshots'

export function ModelPriceMobileList({ table }: { table: Table<ModelRow> }) {
  const { t } = useTranslation()
  return (
    <div className='min-w-0 rounded-md border'>
      <div className='bg-muted/30 flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-1'>
        <DataTableSelectAllCheckbox table={table} />
        {table
          .getFlatHeaders()
          .filter((header) => header.column.getCanSort())
          .map((header) => (
            <div key={header.id}>
              {flexRender(header.column.columnDef.header, header.getContext())}
            </div>
          ))}
      </div>
      <ul className='divide-y' aria-label={t('Model prices')}>
        {table.getRowModel().rows.map((row) => (
          <li
            key={row.id}
            className='data-[selected=true]:bg-brand-subtle grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2 gap-y-1 px-3 py-2'
            data-selected={row.getIsSelected()}
          >
            {row
              .getVisibleCells()
              .filter((cell) => cell.column.id !== 'priceSummary')
              .map((cell) => (
                <div
                  key={cell.id}
                  className={
                    cell.column.id === 'actions'
                      ? 'col-start-2 justify-self-end'
                      : 'min-w-0'
                  }
                >
                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                </div>
              ))}
          </li>
        ))}
      </ul>
    </div>
  )
}
