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
import { DatabaseIcon, MagnifyingGlassIcon } from '@phosphor-icons/react'
import { useQuery } from '@tanstack/react-query'
import { getRouteApi, useRouter } from '@tanstack/react-router'
import {
  flexRender,
  functionalUpdate,
  type ColumnFiltersState,
  type Row,
  type Table as TanstackTable,
} from '@tanstack/react-table'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  centeredColumnClassName,
  DISABLED_ROW_DESKTOP,
  DISABLED_ROW_MOBILE,
  DataTablePage,
  DataTableSelectAllCheckbox,
  useDebouncedColumnFilter,
  useDataTable,
} from '@/components/data-table'
import { LongText } from '@/components/long-text'
import { StatusBadge } from '@/components/status-badge'
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@/components/ui/input-group'
import { Skeleton } from '@/components/ui/skeleton'
import { useTableUrlState } from '@/hooks/use-table-url-state'
import { createServerError } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

import { getApiKeys, searchApiKeys } from '../api'
import {
  API_KEY_STATUS,
  API_KEY_STATUS_OPTIONS,
  API_KEY_STATUSES,
  ERROR_MESSAGES,
} from '../constants'
import type { ApiKey } from '../types'
import { ApiKeyQuotaCell } from './api-key-quota-cell'
import { ApiKeyActivityCell } from './api-key-timestamp-cell'
import {
  ApiKeyCell,
  ModelLimitsCell,
  IpRestrictionsCell,
} from './api-keys-cells'
import { useApiKeysColumns } from './api-keys-columns'
import { useApiKeys } from './api-keys-provider'
import { DataTableBulkActions } from './data-table-bulk-actions'
import { DataTableRowActions } from './data-table-row-actions'

const route = getRouteApi('/_authenticated/keys/')
const API_KEYS_COLUMN_VISIBILITY_STORAGE_KEY = 'api-keys:column-visibility'
const API_KEYS_MOBILE_SKELETON_IDS = Array.from(
  { length: 5 },
  (_, index) => `api-key-mobile-skeleton-${index + 1}`
)

// The status column holds the key's effective status (see useApiKeysColumns).
function isDisabledApiKeyRow(row: Row<ApiKey>) {
  return row.getValue<number>('status') !== API_KEY_STATUS.ENABLED
}

function ApiKeysMobileSkeleton() {
  return (
    <div className='min-w-0 space-y-3'>
      {API_KEYS_MOBILE_SKELETON_IDS.map((id) => (
        <div
          key={id}
          className='border-border/60 bg-card space-y-2 rounded-xl border p-3.5'
        >
          <div className='flex items-center justify-between'>
            <Skeleton className='h-4 w-32' />
            <Skeleton className='h-5 w-16 rounded-md' />
          </div>
          <div className='flex items-center justify-between gap-3'>
            <Skeleton className='h-7 w-44' />
            <Skeleton className='h-8 w-16' />
          </div>
          <Skeleton className='h-3 w-28' />
        </div>
      ))}
    </div>
  )
}

function ApiKeysMobileList({
  table,
  isLoading,
  now,
}: {
  table: TanstackTable<ApiKey>
  isLoading: boolean
  now: number
}) {
  const { t } = useTranslation()
  const rows = table.getRowModel().rows

  if (isLoading) return <ApiKeysMobileSkeleton />

  if (!rows.length) {
    return (
      <div className='rounded-lg border p-8'>
        <Empty className='border-none p-0'>
          <EmptyHeader>
            <EmptyMedia variant='icon'>
              <DatabaseIcon className='size-6' />
            </EmptyMedia>
            <EmptyTitle>{t('No API Keys Found')}</EmptyTitle>
            <EmptyDescription>
              {t(
                'No API keys available. Create your first API key to get started.'
              )}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </div>
    )
  }

  return (
    <div className='min-w-0 space-y-3'>
      <label className='text-muted-foreground flex min-h-8 items-center gap-2 px-3.5 text-xs font-medium'>
        <DataTableSelectAllCheckbox table={table} labelledByParent />
        {t('Select all')}
      </label>
      {rows.map((row) => {
        const apiKey = row.original
        const selection = row
          .getAllCells()
          .find((cell) => cell.column.id === 'select')
        const statusConfig = API_KEY_STATUSES[row.getValue<number>('status')]
        const groupCell = row
          .getAllCells()
          .find((cell) => cell.column.id === 'group')
        const expiryCell = row
          .getAllCells()
          .find((cell) => cell.column.id === 'expired_time')

        return (
          <div
            key={row.id}
            data-state={row.getIsSelected() ? 'selected' : undefined}
            className={cn(
              'border-border/60 bg-card @container/key-card min-w-0 space-y-2 rounded-xl border p-3.5 text-xs leading-4 data-[state=selected]:border-brand data-[state=selected]:bg-brand-subtle',
              isDisabledApiKeyRow(row) && DISABLED_ROW_MOBILE
            )}
          >
            <div className='flex items-start justify-between gap-3'>
              <div className='flex min-w-0 items-start gap-2'>
                {selection &&
                  flexRender(
                    selection.column.columnDef.cell,
                    selection.getContext()
                  )}
                <LongText
                  lines={2}
                  className='text-sm leading-5 font-semibold'
                  contentClassName='wrap-anywhere'
                >
                  {apiKey.name}
                </LongText>
              </div>
              {statusConfig && (
                <StatusBadge
                  label={t(statusConfig.label)}
                  variant={statusConfig.variant}
                  copyable={false}
                  className='shrink-0 text-xs font-normal'
                />
              )}
            </div>

            <div className='flex min-w-0 items-center justify-between gap-2'>
              <div className='min-w-0 flex-1'>
                <ApiKeyCell apiKey={apiKey} />
              </div>
              <DataTableRowActions row={row} />
            </div>

            <div className='min-w-0 space-y-3 py-1'>
              <div className='min-w-0'>
                {groupCell &&
                  flexRender(
                    groupCell.column.columnDef.cell,
                    groupCell.getContext()
                  )}
              </div>
              <ApiKeyQuotaCell apiKey={apiKey} now={now} variant='card' />
            </div>

            <div className='flex flex-wrap items-center gap-x-5 gap-y-1'>
              <ModelLimitsCell apiKey={apiKey} detailsTrigger='click' />
              <IpRestrictionsCell apiKey={apiKey} detailsTrigger='click' />
            </div>

            <div className='grid grid-cols-3 items-start gap-x-3 gap-y-1 border-t pt-2 @max-[14rem]/key-card:grid-cols-2 @max-[14rem]/key-card:gap-y-1.5 @max-[14rem]/key-card:[&_dd]:text-end [&>dl]:col-span-2 [&>dl]:row-span-2 [&>dl]:grid-rows-subgrid [&>dl]:gap-x-3 @max-[14rem]/key-card:[&>dl]:grid-flow-row'>
              <ApiKeyActivityCell apiKey={apiKey} now={now} layout='columns' />
              <div className='text-muted-foreground'>{t('Expires')}</div>
              <div className='min-w-0 @max-[14rem]/key-card:justify-self-end @max-[14rem]/key-card:text-end [&_[data-slot=status-badge]]:text-xs [&_[data-slot=status-badge]]:font-normal [&_time]:wrap-anywhere [&_time]:whitespace-normal'>
                {expiryCell &&
                  flexRender(
                    expiryCell.column.columnDef.cell,
                    expiryCell.getContext()
                  )}
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )
}

export function ApiKeysTable() {
  const { t } = useTranslation()
  const { refreshTrigger } = useApiKeys()
  const [now, setNow] = useState(() => Date.now())
  const columns = useApiKeysColumns(now)

  useEffect(() => {
    const intervalId = window.setInterval(() => {
      setNow(Date.now())
    }, 30_000)

    return () => window.clearInterval(intervalId)
  }, [])

  const navigate = route.useNavigate()
  const router = useRouter()
  const {
    globalFilter,
    onGlobalFilterChange,
    columnFilters,
    onColumnFiltersChange,
    pagination,
    onPaginationChange,
    ensurePageInRange,
  } = useTableUrlState({
    search: route.useSearch(),
    navigate,
    pagination: { defaultPage: 1, defaultPageSize: 20 },
    globalFilter: { enabled: true, key: 'filter' },
    columnFilters: [{ columnId: 'status', searchKey: 'status', type: 'array' }],
  })

  // The key stays local. Only a non-secret revision identifies its results.
  const instance = useId()
  const revision = useRef(0)
  const [privateSearch, setPrivateSearch] = useState({
    filters: [] as ColumnFiltersState,
    revision: 0,
    navigating: false,
  })
  const {
    value: tokenFilter,
    inputValue: tokenFilterInput,
    resetInput: resetTokenFilterInput,
    onChange: onTokenFilterChange,
    onCompositionStart: onTokenCompositionStart,
    onCompositionEnd: onTokenCompositionEnd,
  } = useDebouncedColumnFilter({
    columnFilters: privateSearch.filters,
    columnId: '_tokenSearch',
    onColumnFiltersChange: async (updater) => {
      const current = ++revision.current
      setPrivateSearch((previous) => ({
        filters: functionalUpdate(updater, previous.filters),
        revision: current,
        navigating: true,
      }))
      // Commit the new page and pending status changes before searching.
      try {
        await navigate({ search: (prev) => ({ ...prev, page: undefined }) })
      } finally {
        setPrivateSearch((previous) =>
          previous.revision === current
            ? { ...previous, navigating: false }
            : previous
        )
      }
    },
  })
  const clearPrivateSearch = useCallback(() => {
    resetTokenFilterInput()
    setPrivateSearch({ filters: [], revision: 0, navigating: false })
  }, [resetTokenFilterInput])
  useEffect(() => {
    const unsubscribe = router.history.subscribe(({ action }) => {
      if (
        action.type === 'BACK' ||
        action.type === 'FORWARD' ||
        action.type === 'GO'
      ) {
        clearPrivateSearch()
      }
    })
    window.addEventListener('pagehide', clearPrivateSearch)
    return () => {
      unsubscribe()
      window.removeEventListener('pagehide', clearPrivateSearch)
    }
  }, [clearPrivateSearch, router])
  const shouldSearch = Boolean(globalFilter?.trim() || tokenFilter.trim())
  // The server pages the keys, so it filters them by status too: filtering
  // the loaded page would hide the matches on other pages.
  const statusFilterValue = (
    columnFilters.find((filter) => filter.id === 'status')?.value as
      | string[]
      | undefined
  )?.[0]
  const statusFilter = statusFilterValue ? Number(statusFilterValue) : undefined

  // Fetch data with React Query
  // eslint-disable-next-line @tanstack/query/exhaustive-deps
  const listQuery = useQuery({
    queryKey: [
      'keys',
      pagination.pageIndex + 1,
      pagination.pageSize,
      globalFilter,
      tokenFilter ? [instance, privateSearch.revision] : null,
      statusFilter,
      refreshTrigger,
    ],
    enabled: !privateSearch.navigating,
    gcTime: tokenFilter ? 0 : undefined,
    queryFn: async ({ signal }) => {
      const result = shouldSearch
        ? await searchApiKeys(
            {
              keyword: globalFilter,
              token: tokenFilter.trim(),
              status: statusFilter,
              p: pagination.pageIndex + 1,
              size: pagination.pageSize,
            },
            signal
          )
        : await getApiKeys({
            status: statusFilter,
            p: pagination.pageIndex + 1,
            size: pagination.pageSize,
          })

      if (!result.success) {
        throw createServerError(
          result,
          t(
            shouldSearch
              ? ERROR_MESSAGES.SEARCH_FAILED
              : ERROR_MESSAGES.LOAD_FAILED
          )
        )
      }

      return {
        items: result.data?.items || [],
        total: result.data?.total || 0,
      }
    },
    placeholderData: (previousData) => previousData,
    // The table shows the failure with a Retry action; keep the console
    // layout instead of switching to the full-page 500 screen.
    retry: 1,
    meta: { redirectOn500: false },
  })
  const { data, isLoading, isFetching, isPlaceholderData, isError, refetch } =
    listQuery

  const apiKeys = data?.items
  // A key's status follows the clock (see useApiKeysColumns), but the table
  // caches row values until its data changes; a new array on each tick keeps
  // the badge and the dimmed rows on the current time. The status filter is
  // the server's, so it follows the clock at the next fetch.
  const tableData = useMemo(
    () => (apiKeys ? [...apiKeys] : []),
    // `now` is the point: each tick must hand the table a new array.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [apiKeys, now]
  )

  const { table } = useDataTable({
    data: tableData,
    columns,
    // The server answers each page and status with other keys, so a
    // selection must follow the key, not its position in the list.
    getRowId: (apiKey) => String(apiKey.id),
    enableRowSelection: true,
    columnFilters,
    columnVisibilityStorageKey: API_KEYS_COLUMN_VISIBILITY_STORAGE_KEY,
    globalFilter,
    pagination,
    globalFilterFn: () => true,
    onPaginationChange,
    onGlobalFilterChange,
    onColumnFiltersChange,
    manualPagination: true,
    manualFiltering: true,
    totalCount: data?.total || 0,
    isPlaceholderData,
    ensurePageInRange,
  })

  const columnVisibility = table.getState().columnVisibility
  useEffect(() => {
    // Restore the dates hidden by the previous default when adopting the combined time column.
    if (
      columnVisibility.activity_time === undefined &&
      columnVisibility.created_time === false &&
      columnVisibility.accessed_time === false &&
      columnVisibility.expired_time === false
    ) {
      table.setColumnVisibility((previous) => ({
        ...previous,
        activity_time: true,
        expired_time: true,
      }))
    }
  }, [columnVisibility, table])

  return (
    <DataTablePage
      table={table}
      columns={columns}
      isLoading={isLoading}
      isFetching={isFetching}
      isError={isError}
      onRetry={() => void refetch()}
      emptyTitle={t('No API Keys Found')}
      emptyDescription={t(
        'No API keys available. Create your first API key to get started.'
      )}
      skeletonKeyPrefix='api-keys-skeleton'
      applyHeaderSize
      getColumnClassName={centeredColumnClassName}
      // Statuses and limits are short words: shown whole, the column takes
      // their width instead of cutting «Срок истёк» to «Срок…» when the table
      // sizes its columns by content. A badge in a capped cell (the group,
      // up to 200 px with a tooltip) still ends in an ellipsis.
      tableClassName='[&_.truncate_[data-slot=status-badge]]:min-w-0 [&_[data-slot=status-badge]]:min-w-max'
      toolbarProps={{
        collapsibleOnMobile: true,
        searchPlaceholder: t('Search by name'),
        searchDebounceMs: 500,
        hasAdditionalFilters: Boolean(tokenFilterInput || tokenFilter),
        onReset: clearPrivateSearch,
        additionalSearch: (
          <InputGroup className='w-full @lg/toolbar:max-w-88 @lg/toolbar:flex-[1_1_17rem]'>
            <InputGroupAddon aria-hidden='true'>
              <MagnifyingGlassIcon />
            </InputGroupAddon>
            <InputGroupInput
              placeholder={t('Search by API key')}
              aria-label={t('Search by API key')}
              autoComplete='off'
              spellCheck={false}
              value={tokenFilterInput}
              onChange={onTokenFilterChange}
              onCompositionStart={onTokenCompositionStart}
              onCompositionEnd={onTokenCompositionEnd}
            />
          </InputGroup>
        ),
        filters: [
          {
            columnId: 'status',
            title: t('Status'),
            options: API_KEY_STATUS_OPTIONS,
            singleSelect: true,
          },
        ],
      }}
      mobile={
        <ApiKeysMobileList table={table} isLoading={isLoading} now={now} />
      }
      getRowClassName={(row) =>
        isDisabledApiKeyRow(row) ? DISABLED_ROW_DESKTOP : undefined
      }
      showMobileBulkActions
      bulkActions={<DataTableBulkActions table={table} />}
    />
  )
}
