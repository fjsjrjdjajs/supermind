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

import { BadgeCell } from '@/components/data-table'
import { GroupBadge } from '@/components/group-badge'
import { LongText } from '@/components/long-text'
import { StatusBadge } from '@/components/status-badge'
import { TableId } from '@/components/table-id'
import { toIntlLocale } from '@/i18n/languages'
import { formatUSD } from '@/lib/currency'
import { formatQuota } from '@/lib/format'

import { formatDuration } from '../lib'
import type { PlanRecord } from '../types'
import { DataTableRowActions } from './data-table-row-actions'
import { PlanResetPeriod } from './plan-reset-period'

export function useSubscriptionsColumns(): ColumnDef<PlanRecord>[] {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)

  return useMemo(
    (): ColumnDef<PlanRecord>[] => [
      {
        accessorFn: (row) => row.plan.id,
        id: 'id',
        header: t('ID'),
        meta: { mobileDetail: true },
        cell: ({ row }) => <TableId value={row.original.plan.id} />,
        size: 60,
      },
      {
        accessorFn: (row) => row.plan.title,
        id: 'title',
        header: t('Plan'),
        meta: { mobileTitle: true },
        cell: ({ row }) => {
          const plan = row.original.plan
          return (
            <div className='max-w-60 min-w-0 @max-[60rem]/table:max-w-36'>
              <LongText className='font-medium'>{plan.title}</LongText>
              {plan.subtitle && (
                <LongText lines={2} className='text-muted-foreground text-xs'>
                  {plan.subtitle}
                </LongText>
              )}
            </div>
          )
        },
        size: 200,
      },
      {
        accessorFn: (row) => row.plan.price_amount,
        id: 'price',
        header: t('Price'),
        meta: { mobileOrder: 0 },
        cell: ({ row }) => (
          <span className='text-success font-semibold'>
            {formatUSD(Number(row.original.plan.price_amount || 0), locale)}
          </span>
        ),
        size: 100,
      },
      {
        id: 'duration',
        header: t('Validity'),
        meta: { detailsBelow: 704 },
        cell: ({ row }) => (
          <span className='text-muted-foreground'>
            {formatDuration(row.original.plan, locale)}
          </span>
        ),
        size: 100,
      },
      {
        id: 'reset',
        header: t('Allowance reset'),
        meta: { detailsBelow: 1088 },
        cell: ({ row }) => (
          <span className='text-muted-foreground'>
            <PlanResetPeriod plan={row.original.plan} />
          </span>
        ),
        size: 100,
      },
      {
        accessorFn: (row) => row.plan.sort_order,
        id: 'sort_order',
        header: t('Priority'),
        meta: { mobileDetail: true },
        cell: ({ row }) => (
          <span className='text-muted-foreground'>
            {row.original.plan.sort_order}
          </span>
        ),
        size: 100,
      },
      {
        accessorFn: (row) => row.plan.enabled,
        id: 'enabled',
        header: t('Status'),
        meta: { mobileBadge: true },
        cell: ({ row }) =>
          row.original.plan.enabled ? (
            <StatusBadge
              label={t('Enabled')}
              variant='success'
              copyable={false}
            />
          ) : (
            <StatusBadge
              label={t('Disabled')}
              variant='neutral'
              copyable={false}
            />
          ),
        size: 80,
      },
      {
        id: 'payment',
        header: t('Payment Channel'),
        meta: { mobileDetail: true, mobileFullWidth: true, detailsBelow: 1184 },
        cell: ({ row }) => {
          const plan = row.original.plan
          return (
            <BadgeCell className='flex-wrap justify-center-safe'>
              {!plan.stripe_price_id &&
                !plan.creem_product_id &&
                !plan.waffo_pancake_product_id && (
                  <span className='text-muted-foreground landscape-phone:block! md:hidden'>
                    —
                  </span>
                )}
              {plan.stripe_price_id && (
                <StatusBadge
                  label='Stripe'
                  variant='neutral'
                  copyable={false}
                />
              )}
              {plan.creem_product_id && (
                <StatusBadge label='Creem' variant='neutral' copyable={false} />
              )}
              {plan.waffo_pancake_product_id && (
                <StatusBadge
                  label='Waffo Pancake'
                  variant='neutral'
                  copyable={false}
                />
              )}
            </BadgeCell>
          )
        },
        size: 140,
      },
      {
        id: 'total_amount',
        header: t('Plan allowance'),
        meta: { mobileOrder: 1, detailsBelow: 848 },
        cell: ({ row }) => {
          const total = Number(row.original.plan.total_amount || 0)
          return (
            <span className='text-muted-foreground'>
              {total > 0 ? formatQuota(total) : t('Unlimited')}
            </span>
          )
        },
        size: 150,
      },
      {
        id: 'upgrade_group',
        header: t('Upgrade Group'),
        meta: { mobileDetail: true, mobileFullWidth: true, detailsBelow: 1008 },
        cell: ({ row }) => {
          const group = row.original.plan.upgrade_group
          if (!group) {
            return (
              <span className='text-muted-foreground'>{t('No Upgrade')}</span>
            )
          }
          return (
            <BadgeCell className='max-w-48'>
              <GroupBadge
                group={group}
                className='h-auto min-h-5 [&>.truncate]:wrap-anywhere [&>.truncate]:whitespace-normal'
              />
            </BadgeCell>
          )
        },
        size: 120,
      },
      {
        id: 'actions',
        header: () => t('Actions'),
        cell: ({ row }) => <DataTableRowActions row={row} />,
        meta: { pinned: 'right' as const },
      },
    ],
    [t, locale]
  )
}
