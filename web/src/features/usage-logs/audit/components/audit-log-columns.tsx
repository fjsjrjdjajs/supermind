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

import { TruncatedCell } from '@/components/data-table'
import { StatusBadge } from '@/components/status-badge'
import dayjs from '@/lib/dayjs'

import type { AuditLog } from '../api'
import { buildAuditDetails } from '../lib/audit-details'
import { AuditLogDetailsDialog } from './audit-log-details-dialog'

export function useAuditLogColumns(
  accessOnly?: boolean
): ColumnDef<AuditLog>[] {
  const { t } = useTranslation()
  return useMemo(() => {
    const eventPreview = 'line-clamp-2 wrap-anywhere whitespace-normal'
    const columns: ColumnDef<AuditLog>[] = [
      {
        accessorKey: 'created_at',
        header: t('Time'),
        size: 180,
        cell: ({ row }) => {
          const date = dayjs.unix(row.original.created_at)
          if (!date.isValid()) return '—'
          return (
            <time className='font-mono' dateTime={date.toISOString()}>
              <span className='inline-block'>{date.format('YYYY-MM-DD')}</span>{' '}
              <span className='inline-block'>{date.format('HH:mm:ss')}</span>
            </time>
          )
        },
        meta: { label: t('Time'), mobileTitle: true },
      },
    ]
    if (!accessOnly) {
      columns.push(
        {
          accessorKey: 'username',
          header: t('Username'),
          size: 100,
          cell: ({ row }) => (
            <TruncatedCell className='max-w-40 @max-[60rem]/table:max-w-24 @max-[36rem]/table:max-w-20'>
              {row.original.username}
            </TruncatedCell>
          ),
          meta: {
            label: t('Username'),
            hasContent: (entry) => !!entry.username?.trim(),
            detailsBelow: 544,
          },
        },
        {
          id: 'event',
          header: t('Event'),
          size: 360,
          accessorFn: (entry) => {
            const detail = buildAuditDetails(entry, t)
            return [detail.summary, detail.operation?.description]
              .filter(Boolean)
              .join(' · ')
          },
          cell: ({ row, getValue }) => {
            const operation = buildAuditDetails(row.original, t).operation
            if (!operation) {
              return (
                <TruncatedCell
                  contentClassName={eventPreview}
                  className='max-w-64 @max-[56rem]/table:max-w-36 @max-[36rem]/table:max-w-28'
                >
                  {getValue<string>()}
                </TruncatedCell>
              )
            }
            return (
              <div className='max-w-72 min-w-0 space-y-1 @max-[75rem]/table:max-w-52 @max-[56rem]/table:max-w-40 @max-[36rem]/table:max-w-28'>
                <div className='flex min-w-0 items-baseline gap-1 in-data-[slot=table-cell]:justify-center-safe'>
                  <TruncatedCell
                    className='min-w-0 font-medium'
                    contentClassName={eventPreview}
                    tooltipContent={operation.summary}
                  >
                    {operation.headline}
                  </TruncatedCell>
                  {operation.identifier && (
                    <span className='shrink-0 whitespace-nowrap'>
                      {operation.identifier}
                    </span>
                  )}
                </div>
                {operation.description && (
                  <TruncatedCell
                    className='text-muted-foreground'
                    contentClassName='line-clamp-2 whitespace-normal break-words'
                    tooltipContent={operation.description}
                  >
                    {operation.description}
                  </TruncatedCell>
                )}
              </div>
            )
          },
          meta: { label: t('Event') },
        }
      )
    }
    columns.push(
      {
        accessorKey: 'ip',
        header: 'IP',
        size: 120,
        cell: ({ row }) => (
          <TruncatedCell className='max-w-36 font-mono'>
            {row.original.ip || '—'}
          </TruncatedCell>
        ),
        meta: {
          label: 'IP',
          hasContent: (entry) => !!entry.ip?.trim(),
          detailsBelow: accessOnly ? undefined : 800,
        },
      },
      {
        accessorKey: 'user_agent',
        header: t('Client'),
        size: 180,
        cell: ({ row }) => (
          <TruncatedCell className='max-w-48 @max-[75rem]/table:max-w-32'>
            {row.original.user_agent || '—'}
          </TruncatedCell>
        ),
        meta: {
          label: t('Client'),
          hasContent: (entry) => !!entry.user_agent?.trim(),
          mobileHidden: !accessOnly,
          detailsBelow: 1160,
        },
      },
      {
        accessorKey: 'method',
        header: t('Method'),
        size: 76,
        cell: ({ row }) => (
          <span className='text-muted-foreground font-mono'>
            {row.original.method || '—'}
          </span>
        ),
        meta: {
          label: t('Method'),
          hasContent: (entry) => !!entry.method?.trim(),
          detailsBelow: 704,
        },
      },
      {
        accessorKey: 'route',
        header: t('Route'),
        size: 220,
        cell: ({ row }) => (
          <TruncatedCell className='max-w-60 font-mono @max-[75rem]/table:max-w-36'>
            {row.original.route || '—'}
          </TruncatedCell>
        ),
        meta: {
          label: t('Route'),
          hasContent: (entry) => !!entry.route?.trim(),
          detailsBelow: 960,
        },
      },
      {
        accessorKey: 'status',
        header: 'HTTP',
        size: 60,
        cell: ({ row }) => (
          <span className='font-mono tabular-nums'>
            {row.original.status || '—'}
          </span>
        ),
        meta: {
          label: 'HTTP',
          hasContent: (entry) => !!entry.status,
          detailsBelow: 608,
        },
      },
      {
        accessorKey: 'success',
        header: t('Result'),
        size: 82,
        cell: ({ row }) => (
          <StatusBadge
            label={row.original.success ? t('Success') : t('Failed')}
            variant={row.original.success ? 'success' : 'danger'}
            copyable={false}
          />
        ),
        meta: { label: t('Result'), mobileBadge: true },
      },
      {
        id: 'actions',
        header: t('Details'),
        size: 70,
        enableHiding: false,
        cell: ({ row }) => <AuditLogDetailsDialog entry={row.original} />,
        meta: { label: t('Details') },
      }
    )
    return columns
  }, [accessOnly, t])
}
