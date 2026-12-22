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
import { ArrowRightIcon } from '@phosphor-icons/react'
import type { UseQueryResult } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useId } from 'react'
import { useTranslation } from 'react-i18next'

import { StaticDataTable } from '@/components/data-table'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { buttonVariants } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { RECENT_REQUEST_COUNT } from '@/features/dashboard/lib/overview-queries'
import { ModelBadge } from '@/features/usage-logs/components/model-badge'
import type { UsageLog } from '@/features/usage-logs/data/schema'
import { logTokenName } from '@/features/usage-logs/lib/format'
import { toIntlLocale } from '@/i18n/languages'
import {
  formatLogQuota,
  formatNumber,
  formatTimestampRelative,
  formatTimestampToDate,
} from '@/lib/format'
import { cn } from '@/lib/utils'

/** The latest requests the signed-in user made, with a way to the full log. */
export function RecentRequestsPanel(props: {
  query: UseQueryResult<UsageLog[]>
  showLogsLink: boolean
}) {
  const { t, i18n } = useTranslation()
  const headingId = useId()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const logs = props.query.data ?? []

  let body
  if (props.query.isPending) {
    body = (
      <ul role='status' aria-label={t('Loading...')} className='divide-y'>
        {Array.from({ length: RECENT_REQUEST_COUNT }, (_, index) => (
          <li
            key={index}
            className='flex h-10 items-center justify-between gap-3 px-4 sm:px-5'
          >
            <Skeleton className='hidden h-3 w-20 @2xl/recent:block' />
            <Skeleton className='h-5 w-40 max-w-full' />
            <Skeleton className='hidden h-3 w-16 @2xl/recent:block' />
            <Skeleton className='hidden h-3 w-24 @2xl/recent:block' />
            <Skeleton className='h-3 w-14' />
          </li>
        ))}
      </ul>
    )
  } else if (props.query.isError) {
    body = (
      <div role='alert' className='flex flex-1 flex-col justify-center'>
        <ErrorState className='min-h-36' title={t('Failed to load')} />
      </div>
    )
  } else if (logs.length === 0) {
    body = (
      <div className='flex flex-1 flex-col justify-center'>
        <EmptyState compact title={t('No requests yet')} />
      </div>
    )
  } else {
    body = (
      <StaticDataTable
        className='rounded-none border-0'
        tableProps={{ 'aria-labelledby': headingId }}
        tableClassName='table-fixed @max-2xl/recent:[&_td]:p-0 @max-2xl/recent:[&_td]:text-start'
      >
        <TableHeader className='bg-transparent @max-2xl/recent:sr-only'>
          <TableRow>
            <TableHead className='w-[18%]'>{t('Time')}</TableHead>
            <TableHead className='w-[25%]'>{t('Model')}</TableHead>
            <TableHead className='w-[17%]'>{t('Source')}</TableHead>
            <TableHead className='w-[23%]'>
              {t('Tokens, input → output')}
            </TableHead>
            <TableHead>{t('Cost')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody className='@max-2xl/recent:[&>tr]:h-auto'>
          {logs.map((log) => (
            <TableRow
              key={log.id}
              className='@max-2xl/recent:grid @max-2xl/recent:grid-cols-[minmax(0,1fr)_minmax(0,40%)] @max-2xl/recent:items-center @max-2xl/recent:gap-x-2 @max-2xl/recent:py-2'
            >
              <TableCell className='text-subtle-foreground @max-2xl/recent:col-start-2 @max-2xl/recent:row-start-2'>
                <time
                  dateTime={new Date(log.created_at * 1000).toISOString()}
                  title={formatTimestampToDate(log.created_at)}
                  className='block @max-2xl/recent:text-end'
                >
                  {formatTimestampRelative(
                    log.created_at,
                    'seconds',
                    locale,
                    'short'
                  )}
                </time>
              </TableCell>
              <TableCell className='@max-2xl/recent:col-start-1 @max-2xl/recent:row-start-1'>
                <ModelBadge
                  modelName={log.model_name}
                  wrapText='full'
                  className='max-w-full border-transparent bg-transparent px-0'
                />
              </TableCell>
              <TableCell className='text-muted-foreground wrap-anywhere @max-2xl/recent:col-start-1 @max-2xl/recent:row-start-2'>
                {logTokenName(log, t)}
              </TableCell>
              <TableCell className='text-muted-foreground font-mono wrap-anywhere @max-2xl/recent:hidden'>
                {formatNumber(log.prompt_tokens, locale)} →{' '}
                {formatNumber(log.completion_tokens, locale)}
              </TableCell>
              <TableCell className='font-mono wrap-anywhere @max-2xl/recent:col-start-2 @max-2xl/recent:row-start-1'>
                <span className='block @max-2xl/recent:text-end'>
                  {formatLogQuota(log.quota)}
                </span>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </StaticDataTable>
    )
  }

  return (
    <section
      aria-labelledby={headingId}
      className='bg-card @container/recent flex min-w-0 flex-col overflow-hidden rounded-lg border px-4 pb-1 sm:px-5'
    >
      <header className='flex min-h-12 flex-wrap items-center justify-between gap-x-2 py-2.5'>
        <h2 id={headingId} className='text-title font-medium'>
          {t('Recent requests')}
        </h2>
        {props.showLogsLink && (
          <Link
            to='/usage-logs/$section'
            params={{ section: 'common' }}
            className={cn(
              buttonVariants({
                variant: 'link',
                size: 'sm',
                className: 'ml-auto px-0 has-data-[icon=inline-end]:pr-0',
              })
            )}
          >
            {t('All usage logs')}
            <ArrowRightIcon aria-hidden='true' data-icon='inline-end' />
          </Link>
        )}
      </header>
      {body}
    </section>
  )
}
