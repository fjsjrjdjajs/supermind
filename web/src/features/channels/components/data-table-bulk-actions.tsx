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
  PowerIcon,
  ProhibitIcon,
  TagIcon,
  TrashIcon,
} from '@phosphor-icons/react'
import { useQueryClient } from '@tanstack/react-query'
import type { Table } from '@tanstack/react-table'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  type BulkActionTarget,
  BulkActionTargetList,
  DataTableBulkActions as BulkActionsToolbar,
  clearBulkActionTargets,
  getBulkActionTargets,
} from '@/components/data-table'
import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import {
  ADMIN_PERMISSION_ACTIONS,
  ADMIN_PERMISSION_RESOURCES,
  hasPermission,
} from '@/lib/admin-permissions'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import {
  handleBatchDelete,
  handleBatchDisable,
  handleBatchEnable,
  handleBatchSetTag,
} from '../lib'
import type { Channel } from '../types'

interface ChannelAction {
  kind: 'delete' | 'tag'
  targets: BulkActionTarget[]
}

export function DataTableBulkActions({ table }: { table: Table<Channel> }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [action, setAction] = useState<ChannelAction | null>(null)
  const [tagValue, setTagValue] = useState('')
  const [batchPending, setBatchPending] = useState(false)
  const batchInFlight = useRef(false)
  const currentUser = useAuthStore((s) => s.auth.user)
  const canEditSensitive = hasPermission(
    currentUser,
    ADMIN_PERMISSION_RESOURCES.CHANNEL,
    ADMIN_PERMISSION_ACTIONS.SENSITIVE_WRITE
  )

  const selectedRows = table.getFilteredSelectedRowModel().rows
  const selectedIds = selectedRows.map((row) => row.original.id)

  const handleClearSelection = () => {
    table.resetRowSelection()
  }

  const runBatch = async (action: () => Promise<void>) => {
    if (batchInFlight.current) return
    batchInFlight.current = true
    setBatchPending(true)
    try {
      await action()
    } finally {
      batchInFlight.current = false
      setBatchPending(false)
    }
  }

  const handleEnableAll = () =>
    handleBatchEnable(selectedIds, queryClient, handleClearSelection)

  const handleDisableAll = () =>
    handleBatchDisable(selectedIds, queryClient, handleClearSelection)

  const closeDialog = () => {
    setAction(null)
    setTagValue('')
  }

  const confirmAction = async () => {
    if (!action || !action.targets.length) return
    const ids = action.targets.map((target) => target.id)
    const onSuccess = () => {
      clearBulkActionTargets(table, action.targets)
      closeDialog()
    }
    if (action.kind === 'tag') {
      await handleBatchSetTag(ids, tagValue || null, queryClient, onSuccess)
    } else if (canEditSensitive) {
      await handleBatchDelete(ids, queryClient, onSuccess)
    }
  }

  return (
    <>
      <BulkActionsToolbar table={table}>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant='outline'
                size='icon'
                onClick={() => runBatch(handleEnableAll)}
                disabled={batchPending}
                className='size-8'
                aria-label={t('Enable selected channels')}
                title={t('Enable selected channels')}
              />
            }
          >
            <PowerIcon />
            <span className='sr-only'>{t('Enable selected channels')}</span>
          </TooltipTrigger>
          <TooltipContent>
            <p>{t('Enable selected channels')}</p>
          </TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant='outline'
                size='icon'
                onClick={() => runBatch(handleDisableAll)}
                disabled={batchPending}
                className='size-8'
                aria-label={t('Disable selected channels')}
                title={t('Disable selected channels')}
              />
            }
          >
            <ProhibitIcon />
            <span className='sr-only'>{t('Disable selected channels')}</span>
          </TooltipTrigger>
          <TooltipContent>
            <p>{t('Disable selected channels')}</p>
          </TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant='outline'
                size='icon'
                onClick={() =>
                  setAction({
                    kind: 'tag',
                    targets: getBulkActionTargets(selectedRows),
                  })
                }
                disabled={batchPending}
                className='size-8'
                aria-label={t('Set tag for selected channels')}
                title={t('Set tag for selected channels')}
              />
            }
          >
            <TagIcon />
            <span className='sr-only'>
              {t('Set tag for selected channels')}
            </span>
          </TooltipTrigger>
          <TooltipContent>
            <p>{t('Set tag for selected channels')}</p>
          </TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant='destructive'
                size='icon'
                onClick={() => {
                  if (!canEditSensitive) return
                  setAction({
                    kind: 'delete',
                    targets: getBulkActionTargets(selectedRows),
                  })
                }}
                disabled={batchPending}
                aria-disabled={!canEditSensitive || batchPending}
                className={cn(
                  'size-8',
                  !canEditSensitive && 'cursor-not-allowed opacity-50'
                )}
                aria-label={t('Delete selected channels')}
                title={
                  canEditSensitive
                    ? t('Delete selected channels')
                    : t('No permission to perform this action')
                }
              />
            }
          >
            <TrashIcon />
            <span className='sr-only'>{t('Delete selected channels')}</span>
          </TooltipTrigger>
          <TooltipContent>
            <p>
              {canEditSensitive
                ? t('Delete selected channels')
                : t('No permission to perform this action')}
            </p>
          </TooltipContent>
        </Tooltip>
      </BulkActionsToolbar>

      {/* Set Tag Dialog */}
      <Dialog
        open={action?.kind === 'tag'}
        onOpenChange={(open) => {
          if (!open && !batchInFlight.current) closeDialog()
        }}
        showCloseButton={!batchPending}
        title={t('Set Tag')}
        description={t(
          'Set a tag for the selected channels (selected: {{count}}). Leave empty to remove the tag.',
          { count: action?.targets.length ?? 0 }
        )}
        contentHeight='auto'
        bodyClassName='space-y-4'
        footer={
          <>
            <Button
              variant='outline'
              disabled={batchPending}
              onClick={closeDialog}
            >
              {t('Cancel')}
            </Button>
            <Button
              onClick={() => runBatch(confirmAction)}
              disabled={batchPending || action?.kind !== 'tag'}
            >
              {t('Set Tag')}
            </Button>
          </>
        }
      >
        {action?.kind === 'tag' && (
          <BulkActionTargetList targets={action.targets} />
        )}
        <div className='grid gap-4'>
          <div className='grid gap-2'>
            <Label htmlFor='tag'>{t('Tag')}</Label>
            <Input
              id='tag'
              placeholder={t('Enter tag name (optional)')}
              value={tagValue}
              disabled={batchPending}
              onChange={(e) => setTagValue(e.target.value)}
            />
          </div>
        </div>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <Dialog
        open={action?.kind === 'delete'}
        onOpenChange={(open) => {
          if (!open && !batchInFlight.current) closeDialog()
        }}
        showCloseButton={!batchPending}
        title={t('Delete Channels?')}
        description={t(
          'Delete the selected channels (selected: {{count}})? This action cannot be undone.',
          { count: action?.targets.length ?? 0 }
        )}
        contentHeight='auto'
        footer={
          <>
            <Button
              variant='outline'
              disabled={batchPending}
              onClick={closeDialog}
            >
              {t('Cancel')}
            </Button>
            <Button
              variant='destructive'
              onClick={() => runBatch(confirmAction)}
              disabled={
                !canEditSensitive || batchPending || action?.kind !== 'delete'
              }
            >
              {t('Delete')}
            </Button>
          </>
        }
      >
        {action?.kind === 'delete' && (
          <BulkActionTargetList targets={action.targets} />
        )}
      </Dialog>
    </>
  )
}
