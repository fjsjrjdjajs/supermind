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
import { PencilSimpleIcon, TrashIcon } from '@phosphor-icons/react'
import type { Ref } from 'react'

import { Button } from '@/components/ui/button'
import {
  DropdownMenuItem,
  DropdownMenuShortcut,
} from '@/components/ui/dropdown-menu'

import { DataTableRowActionMenu } from '../core/row-action-menu'

type StaticRowActionsProps = {
  editLabel: string
  editRef?: Ref<HTMLButtonElement>
  deleteLabel: string
  menuLabel: string
  onEdit: () => void
  /** Without it the row has nothing to delete and shows only the edit button. */
  onDelete?: () => void
  editDisabled?: boolean
  deleteDisabled?: boolean
}

export function StaticRowActions(props: StaticRowActionsProps) {
  return (
    <div className='flex justify-end gap-1'>
      <Button
        ref={props.editRef}
        variant='ghost'
        size='icon-sm'
        onClick={props.onEdit}
        disabled={props.editDisabled}
        aria-label={props.editLabel}
      >
        <PencilSimpleIcon />
      </Button>
      {props.onDelete && (
        <DataTableRowActionMenu ariaLabel={props.menuLabel}>
          <DropdownMenuItem
            onClick={props.onDelete}
            disabled={props.deleteDisabled}
            className='text-destructive focus:text-destructive'
          >
            {props.deleteLabel}
            <DropdownMenuShortcut>
              <TrashIcon size={16} />
            </DropdownMenuShortcut>
          </DropdownMenuItem>
        </DataTableRowActionMenu>
      )}
    </div>
  )
}
