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
import { useQuery } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { toIntlLocale } from '@/i18n/languages'
import { formatLogQuota, formatNumber } from '@/lib/format'
import { requireServerSuccess } from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

import { getLogStats, getUserLogStats } from '../api'
import { DEFAULT_LOG_STATS } from '../constants'
import { buildApiParams, isValidLogChannelId } from '../lib/utils'
import { useLogsViewScope, useUsageLogsContext } from './usage-logs-provider'

const route = getRouteApi('/_authenticated/usage-logs/$section')

function UsageMetric(props: { label: string; value: string }) {
  return (
    <div className='flex min-w-0 flex-col gap-0.5 px-1.5 @lg/toolbar:px-4'>
      <dt className='text-muted-foreground text-xs'>{props.label}</dt>
      <dd className='font-mono text-sm leading-tight font-semibold [overflow-wrap:anywhere] tabular-nums'>
        {props.value}
      </dd>
    </div>
  )
}

export function CommonLogsStats() {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { isAdminView: isAdmin } = useLogsViewScope()
  const searchParams = route.useSearch()
  const userId = useAuthStore((state) => state.auth.user?.id)
  const { sensitiveVisible } = useUsageLogsContext()

  const invalidChannel = isAdmin && !isValidLogChannelId(searchParams.channel)
  const {
    data: stats,
    isLoading,
    isError,
    refetch,
  } = useQuery({
    enabled: !invalidChannel,
    meta: { redirectOn500: false },
    queryKey: ['usage-logs-stats', isAdmin, userId, searchParams],
    queryFn: async () => {
      const params = buildApiParams({
        page: 1,
        pageSize: 1,
        searchParams,
        columnFilters: [],
        isAdmin,
      })

      const result = isAdmin
        ? requireServerSuccess(await getLogStats(params))
        : requireServerSuccess(await getUserLogStats(params))

      return result.success
        ? result.data || DEFAULT_LOG_STATS
        : DEFAULT_LOG_STATS
    },
    placeholderData: (previousData, previousQuery) =>
      previousQuery?.queryKey[1] === isAdmin &&
      previousQuery.queryKey[2] === userId
        ? previousData
        : undefined,
  })

  if (invalidChannel) return null
  if (isError) {
    return (
      <div
        role='alert'
        className='text-muted-foreground flex min-h-9 flex-wrap items-center gap-2 text-xs'
      >
        {t('Statistics unavailable')}
        <Button
          type='button'
          variant='outline'
          size='sm'
          onClick={() => void refetch()}
        >
          {t('Retry')}
        </Button>
      </div>
    )
  }
  if (isLoading) {
    return (
      <div className='grid w-full grid-cols-3 gap-3 @lg/toolbar:max-w-xs'>
        <Skeleton className='h-9' />
        <Skeleton className='h-9' />
        <Skeleton className='h-9' />
      </div>
    )
  }

  return (
    <dl className='grid min-w-0 grid-cols-3 divide-x text-center @max-sm/toolbar:grid-cols-[auto_auto_auto] @lg/toolbar:flex @lg/toolbar:text-start @lg/toolbar:[&>div:first-child]:ps-0'>
      <UsageMetric
        label={t('Spend')}
        value={sensitiveVisible ? formatLogQuota(stats?.quota || 0) : '••••'}
      />
      <UsageMetric
        label={t('RPM')}
        value={formatNumber(stats?.rpm || 0, locale)}
      />
      <UsageMetric
        label={t('TPM')}
        value={formatNumber(stats?.tpm || 0, locale)}
      />
    </dl>
  )
}
