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
import { ArrowsDownUpIcon } from '@phosphor-icons/react'
import { useContext } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu'

import { DetailColumnsContext } from '../core/detail-columns'
import { DataTableRowActionMenu } from '../core/row-action-menu'

/** Sorting for cards and tables whose sortable fields move to row details. */
export function DataTableSortMenu<T extends string>(props: {
  options: readonly { id: T; label: string }[]
  field?: T
  descending: boolean
  showLabel?: boolean
  onlyForDetailColumns?: boolean
  onChange: (field: T, descending: boolean) => void
  onReset?: () => void
}) {
  const { t } = useTranslation()
  const details = useContext(DetailColumnsContext)
  if (
    props.onlyForDetailColumns &&
    !props.options.some(({ id }) => details.has(id))
  ) {
    return null
  }
  const current = props.options.find((option) => option.id === props.field)
  const direction = props.descending ? t('Descending') : t('Ascending')
  const label = current
    ? `${t('Sort')}: ${current.label}, ${direction}`
    : t('Sort')
  return (
    <DataTableRowActionMenu
      ariaLabel={label}
      trigger={
        <Button
          type='button'
          variant='outline'
          size={props.showLabel ? 'sm' : 'default'}
          title={label}
          className={
            props.showLabel
              ? 'h-auto min-h-9 w-full justify-start whitespace-normal sm:w-fit'
              : 'w-9 px-0'
          }
        >
          <ArrowsDownUpIcon aria-hidden='true' />
          {props.showLabel && label}
        </Button>
      }
    >
      <DropdownMenuRadioGroup
        aria-label={t('Sort')}
        value={props.field ?? ''}
        onValueChange={(field: T) => props.onChange(field, props.descending)}
      >
        {props.options.map(({ id, label }) => (
          <DropdownMenuRadioItem key={id} value={id} closeOnClick={false}>
            {label}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
      <DropdownMenuSeparator />
      <DropdownMenuRadioGroup
        aria-label={t('Direction')}
        value={props.descending ? 'desc' : 'asc'}
        onValueChange={(value) => {
          if (current) props.onChange(current.id, value === 'desc')
        }}
      >
        <DropdownMenuRadioItem value='asc' disabled={!current} closeOnClick>
          {t('Ascending')}
        </DropdownMenuRadioItem>
        <DropdownMenuRadioItem value='desc' disabled={!current} closeOnClick>
          {t('Descending')}
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
      {props.onReset && current && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={props.onReset}>
            {t('Reset')}
          </DropdownMenuItem>
        </>
      )}
    </DataTableRowActionMenu>
  )
}
