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
  TrashIcon,
  CopyIcon,
  BuildingsIcon,
  LinkBreakIcon,
} from '@phosphor-icons/react'
import { useQueryClient } from '@tanstack/react-query'
import type { Table } from '@tanstack/react-table'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  DataTableBulkActions as BulkActionsToolbar,
  clearBulkActionTargets,
} from '@/components/data-table'
import { Button } from '@/components/ui/button'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { copyToClipboard } from '@/lib/copy-to-clipboard'

import { handleBatchEnableModels, handleBatchDisableModels } from '../lib'
import type { Model } from '../types'
import type { VendorOperation } from '../vendor-api'
import { ModelDeleteDialog } from './dialogs/model-delete-dialog'
import { VendorOperationDialog } from './dialogs/vendor-operation-dialog'

type ModelTarget = Pick<Model, 'id' | 'model_name' | 'name_rule'> & {
  rowId: string
}

export function DataTableBulkActions({ table }: { table: Table<Model> }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [vendorOperation, setVendorOperation] =
    useState<VendorOperation | null>(null)
  const [deleteTargets, setDeleteTargets] = useState<ModelTarget[] | null>(null)

  const selectedRows = table.getFilteredSelectedRowModel().rows
  const selectedModels = selectedRows.map((row) => row.original)
  const selectedIds = selectedModels
    .map((model) => model.id)
    .filter((id) => id > 0)
  const hasMissingMetadata = selectedIds.length !== selectedRows.length

  const handleClearSelection = () => {
    table.resetRowSelection()
  }

  const handleEnableAll = () => {
    handleBatchEnableModels(selectedIds, queryClient, handleClearSelection)
  }

  const handleDisableAll = () => {
    handleBatchDisableModels(selectedIds, queryClient, handleClearSelection)
  }

  const handleCopyNames = async () => {
    const names = selectedModels.map((m) => m.model_name).join(',')
    const success = await copyToClipboard(names)
    if (success) {
      toast.success(t('Model names copied to clipboard'))
    } else {
      toast.error(t('Failed to copy model names'))
    }
  }

  return (
    <>
      {vendorOperation && (
        <VendorOperationDialog
          selection={vendorOperation}
          onClose={() => setVendorOperation(null)}
          onSuccess={handleClearSelection}
        />
      )}
      <BulkActionsToolbar table={table}>
        {hasMissingMetadata && (
          <Tooltip>
            <TooltipTrigger
              aria-description={t('Add metadata to all selected models first.')}
              className='text-muted-foreground max-w-28 cursor-help truncate text-xs'
            >
              {t('Missing metadata')}
            </TooltipTrigger>
            <TooltipContent>
              {t('Add metadata to all selected models first.')}
            </TooltipContent>
          </Tooltip>
        )}
        <Button
          variant='outline'
          size='icon'
          className='size-8'
          disabled={hasMissingMetadata}
          title={t(
            hasMissingMetadata
              ? 'Add metadata to all selected models first.'
              : 'Change vendor'
          )}
          aria-label={t('Change vendor')}
          onClick={() =>
            setVendorOperation({ action: 'assign', model_ids: selectedIds })
          }
        >
          <BuildingsIcon />
        </Button>
        <Button
          variant='outline'
          size='icon'
          className='size-8'
          disabled={hasMissingMetadata}
          title={t(
            hasMissingMetadata
              ? 'Add metadata to all selected models first.'
              : 'Clear vendor'
          )}
          aria-label={t('Clear vendor')}
          onClick={() =>
            setVendorOperation({
              action: 'assign',
              model_ids: selectedIds,
              target_vendor_id: 0,
            })
          }
        >
          <LinkBreakIcon />
        </Button>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant='outline'
                size='icon'
                disabled={hasMissingMetadata}
                onClick={handleEnableAll}
                className='size-8'
                aria-label={t('Show selected models in model square')}
                title={t('Show selected models in model square')}
              />
            }
          >
            <EyeIcon />
            <span className='sr-only'>
              {t('Show selected models in model square')}
            </span>
          </TooltipTrigger>
          <TooltipContent>
            <p>
              {t(
                hasMissingMetadata
                  ? 'Add metadata to all selected models first.'
                  : 'Show selected models in model square'
              )}
            </p>
          </TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant='outline'
                size='icon'
                disabled={hasMissingMetadata}
                onClick={handleDisableAll}
                className='size-8'
                aria-label={t('Hide selected models from model square')}
                title={t('Hide selected models from model square')}
              />
            }
          >
            <EyeSlashIcon />
            <span className='sr-only'>
              {t('Hide selected models from model square')}
            </span>
          </TooltipTrigger>
          <TooltipContent>
            <p>
              {t(
                hasMissingMetadata
                  ? 'Add metadata to all selected models first.'
                  : 'Hide selected models from model square'
              )}
            </p>
          </TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant='outline'
                size='icon'
                onClick={handleCopyNames}
                className='size-8'
                aria-label={t('Copy model names')}
                title={t('Copy model names')}
              />
            }
          >
            <CopyIcon />
            <span className='sr-only'>{t('Copy model names')}</span>
          </TooltipTrigger>
          <TooltipContent>
            <p>{t('Copy model names')}</p>
          </TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant='destructive'
                size='icon'
                disabled={hasMissingMetadata}
                onClick={() =>
                  setDeleteTargets(
                    selectedRows.map(({ id: rowId, original }) => ({
                      rowId,
                      id: original.id,
                      model_name: original.model_name,
                      name_rule: original.name_rule,
                    }))
                  )
                }
                className='size-8'
                aria-label={t('Delete selected models')}
                title={t('Delete selected models')}
              />
            }
          >
            <TrashIcon />
            <span className='sr-only'>{t('Delete selected models')}</span>
          </TooltipTrigger>
          <TooltipContent>
            <p>
              {t(
                hasMissingMetadata
                  ? 'Add metadata to all selected models first.'
                  : 'Delete selected models'
              )}
            </p>
          </TooltipContent>
        </Tooltip>
      </BulkActionsToolbar>

      {deleteTargets && (
        <ModelDeleteDialog
          models={deleteTargets}
          onClose={() => setDeleteTargets(null)}
          onSuccess={() => clearBulkActionTargets(table, deleteTargets)}
        />
      )}
    </>
  )
}
