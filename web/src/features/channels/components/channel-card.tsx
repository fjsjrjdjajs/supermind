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
import { flexRender, type Row } from '@tanstack/react-table'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'

import { GroupBadge } from '@/components/group-badge'
import { StatusBadgeTypeContext } from '@/components/status-badge'
import { cn } from '@/lib/utils'

import { isTagAggregateRow, parseGroupsList } from '../lib'
import type { Channel } from '../types'
import { ChannelRowActionsLayoutContext } from './channel-row-actions-context'
import { useChannels } from './channels-provider'

const SENSITIVE_MASK = '••••'

/**
 * Bespoke channel card for the card view. Reuses every column's existing cell
 * renderer via `flexRender`, so the table's information and interactions are
 * preserved: row selection, provider/multi-key type badge, id,
 * name/remark + warning icons, status (with tooltips), groups, inline
 * priority/weight spinners, balance refresh, response/test times, tag
 * expand-collapse, and the per-row (or per-tag) actions menu.
 */
function ChannelCardComponent({
  row,
  isSelected,
  reorderEnabled = false,
}: {
  row: Row<Channel>
  isSelected: boolean
  reorderEnabled?: boolean
}) {
  const { t } = useTranslation()
  const { sensitiveVisible } = useChannels()
  const isTagRow = isTagAggregateRow(row.original)
  const cells = row.getAllCells()

  const renderCell = (id: string) => {
    const cell = cells.find((c) => c.column.id === id)
    if (!cell || !cell.column.columnDef.cell) {
      return null
    }
    return flexRender(cell.column.columnDef.cell, cell.getContext())
  }

  const groups = parseGroupsList(row.original.group ?? '')

  const reorderCell = reorderEnabled ? renderCell('reorder') : null
  const selectCell = renderCell('select')
  const typeCell = renderCell('type')
  const nameCell = renderCell('name')
  const statusCell = renderCell('status')
  const actionsCell = renderCell('actions')
  const priorityCell = renderCell('priority')
  const weightCell = renderCell('weight')
  const balanceCell = renderCell('balance')
  const responseCell = renderCell('response_time')
  const testCell = renderCell('test_time')

  const labelClass =
    'text-muted-foreground text-2xs font-medium wrap-anywhere select-none'

  return (
    <ChannelRowActionsLayoutContext.Provider value='card'>
      <div
        data-state={isSelected ? 'selected' : undefined}
        className='@container/channel flex h-full min-w-0 flex-col gap-3 py-1'
      >
        {/* Row 1: selection + type, then the state badge and the actions
          (enable and disable are in the "…" menu, not an icon whose color
          alone would tell the state). When both do not fit, as with a long
          state on a phone, the badge and actions move under the provider
          instead of squeezing its name away, and the buttons go under the
          badge if even that line is too narrow. */}
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <div className='flex min-w-0 flex-auto items-center gap-2'>
            {reorderCell}
            {!isTagRow && selectCell && (
              <span className='shrink-0'>{selectCell}</span>
            )}
            <div className='min-w-0 overflow-hidden'>{typeCell}</div>
          </div>
          <div className='ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1.5'>
            {statusCell}
            {actionsCell}
          </div>
        </div>

        <StatusBadgeTypeContext.Provider value='text'>
          {/* 8rem for the name, a 0.75rem gap and 15rem for the pair.
            Wrap both fields together, independent of the number of digits. */}
          <div className='flex flex-1 flex-wrap content-between items-start gap-3 @max-[23.75rem]/channel:content-end'>
            <div
              className={cn(
                'text-title flex min-w-32 flex-1 flex-col gap-1 overflow-hidden',
                !isTagRow &&
                  '@max-[23.75rem]/channel:flex-row @max-[23.75rem]/channel:flex-wrap @max-[23.75rem]/channel:items-center @max-[23.75rem]/channel:gap-x-2'
              )}
            >
              {!isTagRow && (
                <div className='text-muted-foreground text-2xs shrink-0 font-mono tabular-nums select-none'>
                  #{sensitiveVisible ? row.original.id : SENSITIVE_MASK}
                </div>
              )}
              {nameCell}
            </div>
            <div
              className={cn(
                'grid grid-cols-2 gap-3 @max-[23.75rem]/channel:w-full',
                isTagRow && '@max-[29rem]/channel:w-full'
              )}
            >
              <div data-column-id='priority' className='flex flex-col gap-1'>
                <span className={labelClass}>{t('Priority')}</span>
                {priorityCell}
              </div>
              <div className='flex flex-col gap-1'>
                <span className={labelClass}>{t('Weight')}</span>
                {weightCell}
              </div>
            </div>
          </div>
          {/* Equal columns: a long label or value wraps or truncates inside
            its own column instead of running into the next one. */}
          <dl className='grid grid-cols-3 gap-x-2 gap-y-1 border-t pt-3 tabular-nums @xs/channel:gap-x-3'>
            <div className='row-span-2 grid min-w-0 grid-rows-subgrid'>
              <dt className={labelClass}>
                {isTagRow ? t('Used') : t('Used / Remaining')}
              </dt>
              <dd className='min-w-0 font-mono text-xs [&_[data-slot=status-badge]]:!ml-0 [&_button]:max-w-full [&>div]:ml-0 [&>div]:flex-col [&>div]:items-start [&>div]:gap-0.5'>
                {balanceCell ?? (
                  <span className='text-muted-foreground'>-</span>
                )}
              </dd>
            </div>
            <div className='row-span-2 grid min-w-0 grid-rows-subgrid @xs/channel:border-s @xs/channel:ps-3'>
              <dt className={labelClass}>{t('Response')}</dt>
              <dd className='min-w-0 text-xs [&_[data-slot=status-badge]]:!ml-0 [&_[data-slot=status-badge]]:h-auto [&_[data-slot=status-badge]>span]:wrap-anywhere [&_[data-slot=status-badge]>span]:whitespace-normal'>
                {responseCell ?? (
                  <span className='text-muted-foreground'>-</span>
                )}
              </dd>
            </div>
            <div className='row-span-2 grid min-w-0 grid-rows-subgrid @xs/channel:border-s @xs/channel:ps-3'>
              <dt className={labelClass}>{t('Last Tested')}</dt>
              <dd className='min-w-0 text-xs [&_[data-slot=status-badge]]:!ml-0'>
                {testCell ?? <span className='text-muted-foreground'>-</span>}
              </dd>
            </div>
          </dl>
        </StatusBadgeTypeContext.Provider>

        {/* Groups retain their compact, full-width footer. */}
        <div className='mt-auto min-w-0'>
          {groups.length > 0 ? (
            <div className='flex min-w-0 flex-wrap gap-1.5'>
              {groups.map((g) => (
                <GroupBadge
                  key={g}
                  group={g}
                  label={sensitiveVisible ? undefined : SENSITIVE_MASK}
                  size='sm'
                />
              ))}
            </div>
          ) : (
            <span className='text-muted-foreground text-sm'>-</span>
          )}
        </div>
      </div>
    </ChannelRowActionsLayoutContext.Provider>
  )
}

/**
 * Memoized so each card only re-renders when its own react-table row reference
 * changes, instead of every card re-rendering whenever the parent table state
 * (filters, pagination, sensitive toggle, etc.) updates.
 */
export const ChannelCard = memo(ChannelCardComponent)
