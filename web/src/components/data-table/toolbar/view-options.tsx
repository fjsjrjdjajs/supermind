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
import { ColumnsIcon } from '@phosphor-icons/react'
import type { Table } from '@tanstack/react-table'
import * as React from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

import { DetailColumnsContext } from '../core/detail-columns'

type DataTableViewOptionsProps<TData> = {
  table: Table<TData>
  mobileList?: boolean
}

export function DataTableViewOptions<TData>({
  table,
  mobileList,
}: DataTableViewOptionsProps<TData>) {
  const { t } = useTranslation()

  const details = React.useContext(DetailColumnsContext)
  const hideableColumns = table
    .getAllColumns()
    .filter(
      (column) =>
        typeof column.accessorFn !== 'undefined' &&
        column.getCanHide() &&
        !(mobileList && column.columnDef.meta?.mobileHidden)
    )

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        render={
          <Button
            variant='outline'
            className='shrink-0 @max-5xl/toolbar:w-9 @max-5xl/toolbar:px-0'
            aria-label={t('Columns')}
            title={t('Columns')}
          />
        }
      >
        <ColumnsIcon className='hidden @max-5xl/toolbar:block' />
        <span className='@max-5xl/toolbar:hidden'>{t('Columns')}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align='end' className='w-auto min-w-40'>
        <DropdownMenuGroup>
          <DropdownMenuLabel>{t('Toggle columns')}</DropdownMenuLabel>
          {hideableColumns.map((column) => {
            const location = details.has(column.id)
              ? t('In row details')
              : undefined
            return (
              <DropdownMenuCheckboxItem
                key={column.id}
                aria-description={location}
                checked={column.getIsVisible()}
                onCheckedChange={(value) => column.toggleVisibility(!!value)}
              >
                {typeof column.columnDef.header === 'string'
                  ? column.columnDef.header
                  : (column.columnDef.meta?.label ?? column.id)}
                {location && (
                  <span
                    aria-hidden='true'
                    className='text-muted-foreground ms-auto text-xs'
                  >
                    {location}
                  </span>
                )}
              </DropdownMenuCheckboxItem>
            )
          })}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
