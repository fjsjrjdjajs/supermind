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
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { ActivityTimeCell } from '@/components/activity-time-cell'
import {
  BadgeCell,
  BadgeListCell,
  DataTableSelectAllCheckbox,
} from '@/components/data-table'
import { GroupBadge } from '@/components/group-badge'
import { LongText } from '@/components/long-text'
import { StatusBadge } from '@/components/status-badge'
import { TableId } from '@/components/table-id'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { toIntlLocale } from '@/i18n/languages'
import { getCurrencyDisplay } from '@/lib/currency'
import { formatNumber, formatQuota } from '@/lib/format'
import { useSystemConfigStore } from '@/stores/system-config-store'

import {
  USER_STATUS,
  USER_STATUSES,
  USER_ROLES,
  isUserDeleted,
} from '../constants'
import type { User } from '../types'
import { DataTableRowActions } from './data-table-row-actions'
import { UserQuotaCell } from './user-quota-cell'

function hasInviteInfo(user: User) {
  return (
    (user.aff_count ?? 0) > 0 ||
    (user.aff_history_quota ?? 0) !== 0 ||
    (user.inviter_id ?? 0) > 0
  )
}

export function useUsersColumns(isMobile = false): ColumnDef<User>[] {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const currencyConfig = useSystemConfigStore((state) => state.config.currency)
  const { meta: currency } = getCurrencyDisplay()
  // Amounts carry their currency sign; token counts name their unit here.
  const balanceHeader =
    currency.kind === 'tokens'
      ? `${t('Available Balance')} (${t('Tokens')})`
      : t('Available Balance')
  return useMemo<ColumnDef<User>[]>(
    () => [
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
        header: t('ID'),
        cell: ({ row }) => {
          return (
            <TableId
              value={row.getValue('id') as number}
              className='[font-family:inherit]'
            />
          )
        },
        size: 80,
        meta: { mobileOrder: 10 },
      },
      {
        accessorKey: 'username',
        header: t('Username'),
        cell: ({ row }) => {
          const username = row.getValue('username') as string
          const displayName = row.original.display_name
          const remark = row.original.remark

          if (isMobile) {
            return (
              <div className='min-w-0 space-y-0.5'>
                <span className='block font-medium wrap-anywhere'>
                  {username}
                </span>
                {displayName && displayName !== username && (
                  <span className='text-muted-foreground block text-xs wrap-anywhere'>
                    {displayName}
                  </span>
                )}
                {remark && (
                  <LongText lines={2} className='text-muted-foreground text-xs'>
                    {remark}
                  </LongText>
                )}
              </div>
            )
          }
          return (
            <div className='flex min-w-0 flex-col gap-1'>
              <div className='flex flex-wrap items-center gap-1.5'>
                <LongText className='max-w-36 text-sm font-normal @max-[75rem]/table:max-w-28 @max-[44rem]/table:max-w-20'>
                  {username}
                </LongText>
                {remark && (
                  <StatusBadge
                    variant='success'
                    copyable={false}
                    className='font-normal'
                  >
                    <LongText className='max-w-[80px]'>{remark}</LongText>
                  </StatusBadge>
                )}
              </div>
              {displayName && displayName !== username && (
                <div
                  data-table-text='secondary'
                  className='text-muted-foreground max-w-44 text-xs font-normal @max-[75rem]/table:max-w-28 @max-[44rem]/table:max-w-20'
                >
                  <LongText>{displayName}</LongText>
                </div>
              )}
            </div>
          )
        },
        enableHiding: false,
        size: 220,
        meta: { mobileTitle: true },
      },
      {
        accessorKey: 'status',
        header: t('Status'),
        cell: ({ row }) => {
          const user = row.original
          const requestCount = user.request_count

          const statusConfig = isUserDeleted(user)
            ? USER_STATUSES[USER_STATUS.DELETED]
            : USER_STATUSES[user.status as keyof typeof USER_STATUSES]

          if (!statusConfig) {
            return null
          }

          return (
            <Tooltip>
              <TooltipTrigger render={<div className='cursor-help' />}>
                <StatusBadge
                  label={t(statusConfig.labelKey)}
                  variant={
                    isUserDeleted(user) ? 'neutral' : statusConfig.variant
                  }
                  copyable={false}
                  className='font-normal'
                />
              </TooltipTrigger>
              <TooltipContent>
                <p className='text-xs'>
                  {t('Requests:')} {formatNumber(requestCount, locale)}
                </p>
              </TooltipContent>
            </Tooltip>
          )
        },
        filterFn: (row, id, value) => {
          return value.includes(String(row.getValue(id)))
        },
        enableSorting: false,
        size: 120,
        meta: { mobileBadge: true, detailsBelow: 704 },
      },
      {
        id: 'quota',
        accessorKey: 'quota',
        header: balanceHeader,
        cell: ({ row }) => {
          const user = row.original
          return <UserQuotaCell remaining={user.quota} used={user.used_quota} />
        },
        size: 180,
        minSize: 160,
        meta: { mobileOrder: 40 },
      },
      {
        accessorKey: 'group',
        header: t('Group'),
        cell: ({ row }) => {
          const group = row.getValue('group') as string
          return (
            <BadgeCell>
              <GroupBadge
                group={group}
                type='text'
                className='h-auto max-w-36 font-normal @max-[54rem]/table:max-w-24 @max-[54rem]/table:[&_.truncate]:wrap-break-word @max-[54rem]/table:[&_.truncate]:whitespace-normal'
              />
            </BadgeCell>
          )
        },
        filterFn: (row, id, value) => {
          const group = String(
            row.getValue(id) || t('User Group')
          ).toLowerCase()
          const searchValue = String(value).toLowerCase()
          return group.includes(searchValue)
        },
        size: 140,
        meta: { mobileOrder: 30, detailsBelow: 544, hasToolbarSort: true },
      },
      {
        accessorKey: 'active_subscriptions',
        header: t('Active subscriptions'),
        cell: ({ row }) => {
          const subscriptions = row.original.active_subscriptions ?? []
          if (!subscriptions.length) {
            return (
              <span className='text-muted-foreground text-sm'>{t('None')}</span>
            )
          }
          return (
            <BadgeListCell
              expandable
              expandLabel={t('Active subscriptions')}
              items={subscriptions.map((sub) => (
                <StatusBadge
                  key={sub.id}
                  variant='success'
                  copyable={false}
                  label={sub.title || `#${sub.plan_id}`}
                />
              ))}
            />
          )
        },
        enableSorting: false,
        size: 200,
        meta: { mobileOrder: 35, detailsBelow: 960 },
      },
      {
        accessorKey: 'role',
        header: t('Role'),
        cell: ({ row }) => {
          const roleValue = row.getValue('role') as number
          const roleConfig = USER_ROLES[roleValue as keyof typeof USER_ROLES]

          if (!roleConfig) {
            return null
          }

          const label = t(roleConfig.labelKey)
          const Icon = roleConfig.icon
          return (
            <Tooltip>
              <TooltipTrigger
                render={<span tabIndex={0} />}
                className='inline-flex min-h-6 items-center'
              >
                <Icon className='text-muted-foreground hidden size-4 @max-[78rem]/table:in-data-[column-id=role]:block' />
                <span className='wrap-anywhere in-data-[column-id=role]:wrap-normal @max-[78rem]/table:in-data-[column-id=role]:sr-only'>
                  {label}
                </span>
              </TooltipTrigger>
              <TooltipContent>{label}</TooltipContent>
            </Tooltip>
          )
        },
        filterFn: (row, id, value) => {
          return value.includes(String(row.getValue(id)))
        },
        enableSorting: false,
        size: 120,
        meta: { mobileOrder: 20, detailsBelow: 832 },
      },
      {
        id: 'invite_info',
        header: t('Invites'),
        cell: ({ row }) => {
          const user = row.original
          const affCount = user.aff_count || 0
          const affHistoryQuota = user.aff_history_quota || 0
          const inviterId = user.inviter_id || 0

          if (!hasInviteInfo(user)) {
            return <span className='text-muted-foreground text-sm'>—</span>
          }

          return (
            <div
              data-table-text='secondary'
              className='max-w-48 min-w-0 space-y-1 text-xs font-normal @max-[75rem]/table:max-w-28'
            >
              {(affCount > 0 || affHistoryQuota !== 0) && (
                <LongText>
                  {t('Invited {{count}} users', { count: affCount })} ·{' '}
                  {t('Earnings')}:{' '}
                  <span className='tabular-nums'>
                    {formatQuota(affHistoryQuota)}
                  </span>
                </LongText>
              )}
              {inviterId > 0 && (
                <LongText className='text-muted-foreground'>
                  {t('Inviter ID: {{id}}', { id: inviterId })}
                </LongText>
              )}
            </div>
          )
        },
        size: 240,
        enableSorting: false,
        meta: {
          mobileHidden: true,
          detailsBelow: 1160,
          hasContent: hasInviteInfo,
        },
      },
      {
        accessorKey: 'created_at',
        header: t('Time'),
        cell: ({ row }) => (
          <ActivityTimeCell
            createdAt={row.original.created_at ?? 0}
            lastAt={row.original.last_login_at ?? 0}
            lastLabel={t('Last Login')}
            format='responsive'
          />
        ),
        size: 260,
        minSize: 240,
        meta: { mobileHidden: true, detailsBelow: 640, hasToolbarSort: true },
      },
      {
        id: 'actions',
        header: () => t('Actions'),
        cell: ({ row }) => <DataTableRowActions row={row} />,
        meta: { pinned: 'right' as const },
      },
    ],
    // formatQuota reads the currency configuration from the store.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, locale, balanceHeader, currencyConfig, isMobile]
  )
}
