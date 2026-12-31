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
import type { ColumnDef } from '@tanstack/react-table'
import type { TFunction } from 'i18next'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { TimestampCell } from '@/components/activity-time-cell'
import { DataTableSelectAllCheckbox } from '@/components/data-table'
import { MaskedValueDisplay } from '@/components/masked-value-display'
import { RecordNumber } from '@/components/record-number'
import { StatusBadge } from '@/components/status-badge'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { useIsMobile } from '@/hooks/use-mobile'
import { toIntlLocale } from '@/i18n/languages'
import { formatTimestampToDate, formatWalletAmount } from '@/lib/format'
import { cn } from '@/lib/utils'

import { REDEMPTION_FILTER_EXPIRED } from '../constants'
import {
  getRedemptionDisplayStatus,
  isRedemptionExpired,
  isTimestampExpired,
} from '../lib'
import type { Redemption } from '../types'
import { DataTableRowActions } from './data-table-row-actions'

const REDEMPTION_ACTIONS_WIDTH = 88

export function useRedemptionsColumns(offset = 0): ColumnDef<Redemption>[] {
  const { t, i18n } = useTranslation()
  const mobile = useIsMobile()
  const language = i18n.resolvedLanguage || i18n.language
  // Keep the cell components mounted when the cleanup poll refreshes the list.
  return useMemo(
    () => buildRedemptionColumns(t, language, mobile, offset),
    [t, language, mobile, offset]
  )
}

function buildRedemptionColumns(
  t: TFunction,
  language: string,
  mobile: boolean,
  offset: number
): ColumnDef<Redemption>[] {
  const locale = toIntlLocale(language)
  return [
    {
      id: 'select',
      header: ({ table }) => (
        <DataTableSelectAllCheckbox
          table={table}
          className='translate-y-[2px]'
        />
      ),
      cell: ({ row }) => (
        <Checkbox
          checked={row.getIsSelected()}
          onCheckedChange={(value) => row.toggleSelected(!!value)}
          aria-label={t('Select row')}
          className='translate-y-[2px]'
        />
      ),
      enableSorting: false,
      enableHiding: false,
      size: 40,
    },
    {
      accessorKey: 'id',
      header: t('No.'),
      meta: { mobileHidden: mobile },
      cell: ({ row }) => (
        <RecordNumber id={row.original.id} number={offset + row.index + 1} />
      ),
      size: 80,
    },
    {
      accessorKey: 'name',
      header: t('Name'),
      meta: { mobileTitle: true },
      cell: ({ row }) => {
        const name = (
          <span className='min-w-0 font-medium wrap-anywhere'>
            {row.getValue('name')}
          </span>
        )
        if (
          !mobile ||
          !row.getVisibleCells().some((c) => c.column.id === 'id')
        ) {
          return name
        }
        return (
          <div className='flex items-center gap-2'>
            <RecordNumber
              id={row.original.id}
              number={offset + row.index + 1}
            />
            {name}
          </div>
        )
      },
      size: 180,
    },
    {
      accessorKey: 'status',
      header: t('Status'),
      meta: { mobileBadge: true },
      cell: ({ row }) => {
        const statusConfig = getRedemptionDisplayStatus(row.original)

        if (!statusConfig) {
          return null
        }

        return (
          <StatusBadge
            label={t(statusConfig.labelKey)}
            variant={statusConfig.variant}
            copyable={false}
          />
        )
      },
      filterFn: (row, id, value) => {
        const redemption = row.original
        const statusValue = row.getValue(id) as number

        // Check if expired status is being filtered
        if (value.includes(REDEMPTION_FILTER_EXPIRED)) {
          if (isRedemptionExpired(redemption.expired_time, statusValue)) {
            return true
          }
        }

        // Check regular status
        return value.includes(String(statusValue))
      },
      size: 120,
    },
    {
      id: 'code',
      accessorKey: 'key',
      header: t('Redemption Code'),
      meta: { mobileFullWidth: true },
      cell: ({ row }) => {
        const key = row.original.key
        // Same short mask as API keys; the full code stays one click away.
        const maskedKey = `${key.slice(0, 8)}${mobile ? '******' : '…'}${key.slice(-8)}`

        return (
          <MaskedValueDisplay
            label={t('Full Code')}
            fullValue={key}
            maskedValue={maskedKey}
            copyTooltip={t('Copy code')}
            copyAriaLabel={t('Copy redemption code')}
          />
        )
      },
      enableSorting: false,
      size: 320,
    },
    {
      accessorKey: 'quota',
      header: t('Amount'),
      cell: ({ row }) => {
        const quota = row.getValue('quota') as number
        return (
          <StatusBadge
            label={formatWalletAmount(quota, locale, 6)}
            variant='neutral'
            copyable={false}
          />
        )
      },
      size: 156,
    },
    {
      accessorKey: 'created_time',
      header: t('Created'),
      meta: { mobileDetail: true, detailsBelow: 1008 },
      cell: ({ row }) => (
        <TimestampCell
          timestamp={row.getValue('created_time')}
          format='absolute'
          justNowLabel={t('Just now')}
        />
      ),
      size: 180,
    },
    {
      accessorKey: 'expired_time',
      header: t('Expires'),
      meta: { detailsBelow: 816 },
      cell: ({ row }) => {
        const expiredTime = row.getValue('expired_time') as number
        if (expiredTime === 0) {
          return (
            <StatusBadge
              label={t('Never')}
              variant='neutral'
              copyable={false}
            />
          )
        }
        return (
          <TimestampCell
            timestamp={expiredTime}
            format='absolute'
            justNowLabel={t('Just now')}
            className={cn(
              isTimestampExpired(expiredTime) && 'text-destructive'
            )}
          />
        )
      },
      size: 180,
    },
    {
      accessorKey: 'used_user_id',
      header: t('Redeemed By'),
      meta: {
        mobileDetail: true,
        mobileFullWidth: true,
        detailsBelow: 1120,
        hasContent: (code) => code.used_user_id > 0,
      },
      cell: ({ row }) => {
        const userId = row.getValue('used_user_id') as number
        const redemption = row.original

        if (userId === 0) {
          return <span className='text-muted-foreground text-sm'>-</span>
        }

        if (mobile) {
          return (
            <div className='flex flex-wrap gap-x-2 gap-y-0.5'>
              <span>{t('User {{id}}', { id: userId })}</span>
              {redemption.redeemed_time > 0 && (
                <span className='text-muted-foreground'>
                  {t('Redeemed:')}{' '}
                  {formatTimestampToDate(redemption.redeemed_time)}
                </span>
              )}
            </div>
          )
        }
        return (
          <Tooltip>
            <TooltipTrigger
              render={
                <StatusBadge
                  label={t('User {{id}}', { id: userId })}
                  variant='neutral'
                  copyable={false}
                  className='cursor-help'
                />
              }
            />
            <TooltipContent>
              <div className='space-y-1 text-xs'>
                <div>
                  {t('User ID:')} {userId}
                </div>
                {redemption.redeemed_time > 0 && (
                  <div>
                    {t('Redeemed:')}{' '}
                    {formatTimestampToDate(redemption.redeemed_time)}
                  </div>
                )}
              </div>
            </TooltipContent>
          </Tooltip>
        )
      },
      size: 140,
    },
    {
      id: 'actions',
      header: () => t('Actions'),
      cell: ({ row }) => <DataTableRowActions row={row} />,
      meta: { pinned: 'right' as const },
      // The column is drawn at its content width (two 28 px buttons); without
      // a size the table's minimum width counts TanStack's 150 px default.
      size: REDEMPTION_ACTIONS_WIDTH,
    },
  ]
}
