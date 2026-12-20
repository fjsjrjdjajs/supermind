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
import {
  EyeIcon,
  EyeSlashIcon,
  PencilSimpleIcon,
  PlusIcon,
  TagIcon,
  TrashIcon,
} from '@phosphor-icons/react'
import { useQueryClient } from '@tanstack/react-query'
import type { Row } from '@tanstack/react-table'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { DataTableRowActionMenu } from '@/components/data-table/core/row-action-menu'
import { Button } from '@/components/ui/button'
import {
  DropdownMenuItem,
  DropdownMenuShortcut,
} from '@/components/ui/dropdown-menu'
import { useCanEditModelPricing } from '@/features/model-pricing/api'

import { handleToggleModelStatus, isModelEnabled } from '../lib'
import type { Model } from '../types'
import { ModelDeleteDialog } from './dialogs/model-delete-dialog'
import { useModels } from './models-provider'

interface DataTableRowActionsProps {
  row: Row<Model>
}

export function DataTableRowActions({ row }: DataTableRowActionsProps) {
  const { t } = useTranslation()
  const canPrice = useCanEditModelPricing()
  const model = row.original
  const { setOpen, setCurrentRow } = useModels()
  const queryClient = useQueryClient()
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false)

  const isEnabled = isModelEnabled(model)

  const handleEdit = () => {
    setCurrentRow(model)
    setOpen('update-model')
  }

  const handleToggleStatus = () => {
    handleToggleModelStatus(model.id, model.status, queryClient)
  }

  const toggleLabel = isEnabled
    ? t('Hide from model square')
    : t('Show in model square')

  return (
    <div className='flex min-w-0 items-center gap-1 [&>button]:min-w-0 [&>button]:shrink'>
      <Button
        variant='ghost'
        size='sm'
        onClick={handleEdit}
        title={model.id > 0 ? t('Edit') : t('Add metadata')}
        className='@max-[75rem]/table:size-8 @max-[75rem]/table:px-0'
      >
        {model.id > 0 ? (
          <PencilSimpleIcon className='hidden @max-[75rem]/table:block' />
        ) : (
          <PlusIcon className='hidden @max-[75rem]/table:block' />
        )}
        <span className='truncate @max-[75rem]/table:sr-only'>
          {model.id > 0 ? t('Edit') : t('Add metadata')}
        </span>
      </Button>

      {canPrice && (
        <Button
          variant='ghost'
          size='sm'
          title={t('Pricing')}
          className='@max-[75rem]/table:size-8 @max-[75rem]/table:px-0'
          onClick={() => {
            setCurrentRow(model)
            setOpen('price-model')
          }}
        >
          <TagIcon className='hidden @max-[75rem]/table:block' />
          <span className='truncate @max-[75rem]/table:sr-only'>
            {t('Pricing')}
          </span>
        </Button>
      )}

      {model.id > 0 && (
        <DataTableRowActionMenu ariaLabel={t('Open menu')}>
          <DropdownMenuItem onClick={handleToggleStatus}>
            {toggleLabel}
            <DropdownMenuShortcut>
              {isEnabled ? <EyeSlashIcon size={16} /> : <EyeIcon size={16} />}
            </DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={(e) => {
              e.preventDefault()
              setDeleteConfirmOpen(true)
            }}
            className='text-destructive focus:text-destructive'
          >
            {t('Delete')}
            <DropdownMenuShortcut>
              <TrashIcon size={16} />
            </DropdownMenuShortcut>
          </DropdownMenuItem>
        </DataTableRowActionMenu>
      )}

      {deleteConfirmOpen && (
        <ModelDeleteDialog
          models={[model]}
          onClose={() => setDeleteConfirmOpen(false)}
        />
      )}
    </div>
  )
}
