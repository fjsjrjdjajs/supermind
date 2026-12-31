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
  PencilSimpleIcon,
  PowerIcon,
  ProhibitIcon,
  TrashIcon,
  ArrowCounterClockwiseIcon,
} from '@phosphor-icons/react'
import type { Row } from '@tanstack/react-table'
import { useId } from 'react'
import { useTranslation } from 'react-i18next'

import { DataTableRowActionMenu } from '@/components/data-table/core/row-action-menu'
import { Button } from '@/components/ui/button'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'

import type { PlanRecord } from '../types'
import { useSubscriptions } from './subscriptions-provider'

interface DataTableRowActionsProps {
  row: Row<PlanRecord>
}

export function DataTableRowActions({ row }: DataTableRowActionsProps) {
  const { t } = useTranslation()
  const { setOpen, setCurrentRow } = useSubscriptions()
  const isEnabled = row.original.plan.enabled
  const toggleLabel = isEnabled ? t('Disable') : t('Enable')
  const reasonId = useId()
  const deleteReasons = [
    row.original.has_subscriptions && t('This plan has subscriptions'),
    row.original.has_open_orders && t('This plan has pending orders'),
  ].filter(Boolean)
  const blocked = deleteReasons.length > 0

  const handleEdit = () => {
    setCurrentRow(row.original)
    setOpen('update')
  }

  const handleToggleStatus = () => {
    setCurrentRow(row.original)
    setOpen('toggle-status')
  }

  const handleResetSubscriptions = () => {
    setCurrentRow(row.original)
    setOpen('reset-subscriptions')
  }

  return (
    <div className='-ml-1.5 flex items-center gap-1 [&>button]:size-7'>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant='ghost'
              size='icon-sm'
              onClick={handleEdit}
              aria-label={t('Edit')}
            />
          }
        >
          <PencilSimpleIcon />
        </TooltipTrigger>
        <TooltipContent>{t('Edit')}</TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant='ghost'
              size='icon-sm'
              onClick={handleResetSubscriptions}
              aria-label={t('Reset plan allowance')}
            />
          }
        >
          <ArrowCounterClockwiseIcon />
        </TooltipTrigger>
        <TooltipContent>{t('Reset plan allowance')}</TooltipContent>
      </Tooltip>

      <DataTableRowActionMenu
        ariaLabel={t('Actions')}
        contentClassName={blocked ? 'w-60 max-w-[calc(100vw-2rem)]' : undefined}
      >
        <DropdownMenuItem onClick={handleToggleStatus}>
          {isEnabled ? <ProhibitIcon /> : <PowerIcon />}
          {toggleLabel}
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={blocked}
          aria-describedby={blocked ? reasonId : undefined}
          variant={blocked ? 'default' : 'destructive'}
          onClick={() => {
            setCurrentRow(row.original)
            setOpen('delete-plan')
          }}
        >
          <TrashIcon />
          {t('Delete plan')}
        </DropdownMenuItem>
        {blocked && (
          <div
            id={reasonId}
            className='text-muted-foreground ps-7 pe-1.5 pt-0.5 pb-1.5 text-xs'
          >
            {deleteReasons.map((reason) => (
              <p key={String(reason)}>{reason}</p>
            ))}
          </div>
        )}
      </DataTableRowActionMenu>
    </div>
  )
}
