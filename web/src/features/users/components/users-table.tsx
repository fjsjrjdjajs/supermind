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
import type { OnChangeFn, SortingState } from '@tanstack/react-table'
import { useTranslation } from 'react-i18next'

import {
  centeredColumnClassName,
  DISABLED_ROW_DESKTOP,
  DISABLED_ROW_MOBILE,
  DataTablePage,
  DataTableSortMenu,
  useDataTable,
} from '@/components/data-table'
import { useIsMobile } from '@/hooks/use-mobile'
import { useTableUrlState } from '@/hooks/use-table-url-state'
import { getAccountGroupOptions } from '@/lib/group-options'
import {
  createServerError,
  requireServerSuccess,
} from '@/lib/server-error-message'

import { getGroups, getUsers, searchUsers } from '../api'
import {
  USER_STATUS,
  getUserStatusOptions,
  getUserRoleOptions,
  isUserDeleted,
} from '../constants'
import { USER_SORT_FIELDS, type User, type UserSortBy } from '../types'
import { DataTableBulkActions } from './data-table-bulk-actions'
import { useUsersColumns } from './users-columns'
import { useUsers } from './users-provider'

const route = getRouteApi('/_authenticated/users/')

function isDisabledUserRow(user: User) {
  return isUserDeleted(user) || user.status === USER_STATUS.DISABLED
}

export function UsersTable() {
  const { t } = useTranslation()
  const isMobile = useIsMobile()
  const columns = useUsersColumns(isMobile)
  const sortLabels: Record<UserSortBy, string> = {
    id: t('ID'),
    username: t('Username'),
    quota: t('Available Balance'),
    group: t('Group'),
    created_at: t('Created At'),
    last_login_at: t('Last Login'),
  }

  const { refreshTrigger } = useUsers()
  const search = route.useSearch()
  const navigate = route.useNavigate()
  const sorting: SortingState =
    search.sort_by && search.sort_order
      ? [{ id: search.sort_by, desc: search.sort_order === 'desc' }]
      : []

  const {
    globalFilter,
    onGlobalFilterChange,
    columnFilters,
    onColumnFiltersChange,
    pagination,
    onPaginationChange,
    ensurePageInRange,
  } = useTableUrlState({
    search,
    navigate,
    pagination: { defaultPage: 1, defaultPageSize: isMobile ? 10 : 20 },
    globalFilter: { enabled: true, key: 'filter' },
    columnFilters: [
      { columnId: 'status', searchKey: 'status', type: 'array' },
      { columnId: 'role', searchKey: 'role', type: 'array' },
      { columnId: 'group', searchKey: 'group', type: 'array' },
      {
        columnId: 'active_subscriptions',
        searchKey: 'active_subscription',
        type: 'array',
      },
    ],
  })
  const statusFilter =
    (columnFilters.find((filter) => filter.id === 'status')?.value as
      | string[]
      | undefined) ?? []
  const roleFilter =
    (columnFilters.find((filter) => filter.id === 'role')?.value as
      | string[]
      | undefined) ?? []
  const groupFilter =
    (columnFilters.find((filter) => filter.id === 'group')?.value as
      | string[]
      | undefined) ?? []

  const { data: groupsData } = useQuery({
    queryKey: ['groups'],
    queryFn: async () => requireServerSuccess(await getGroups()),
    staleTime: 5 * 60 * 1000,
  })

  const activeSubscription = (
    columnFilters.find((filter) => filter.id === 'active_subscriptions')
      ?.value as string[] | undefined
  )?.[0]

  const sortParams = sorting.length
    ? { sort_by: search.sort_by, sort_order: search.sort_order }
    : {}
  const handleSortingChange: OnChangeFn<SortingState> = (updater) => {
    const next = typeof updater === 'function' ? updater(sorting) : updater
    const sort = next[0]
    const field = USER_SORT_FIELDS.find((id) => id === sort?.id)
    const direction = sort?.desc ? 'desc' : 'asc'
    void navigate({
      search: (previous) => ({
        ...previous,
        page: undefined,
        sort_by: field,
        sort_order: field ? direction : undefined,
      }),
    })
  }

  // Fetch data with React Query
  const listQuery = useQuery({
    queryKey: [
      'users',
      pagination.pageIndex + 1,
      pagination.pageSize,
      globalFilter,
      statusFilter,
      roleFilter,
      groupFilter,
      activeSubscription,
      sortParams,
      refreshTrigger,
    ],
    queryFn: async () => {
      const hasFilter = globalFilter?.trim()
      const hasColumnFilter =
        statusFilter.length > 0 ||
        roleFilter.length > 0 ||
        groupFilter.length > 0 ||
        activeSubscription !== undefined
      const params = {
        p: pagination.pageIndex + 1,
        page_size: pagination.pageSize,
        ...sortParams,
      }

      const result =
        hasFilter || hasColumnFilter
          ? await searchUsers({
              ...params,
              keyword: globalFilter,
              status: statusFilter[0] ?? '',
              role: roleFilter[0] ?? '',
              group: groupFilter[0] ?? '',
              active_subscription: activeSubscription,
            })
          : await getUsers(params)

      if (!result.success) {
        throw createServerError(
          result,
          t(hasFilter ? 'Failed to search users' : 'Failed to load users')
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

  const users = data?.items || []

  const { table } = useDataTable({
    data: users,
    getRowId: (user) => String(user.id),
    columns,
    enableRowSelection: true,
    columnFilters,
    globalFilter,
    pagination,
    sorting,
    globalFilterFn: (row, _columnId, filterValue) => {
      const searchValue = String(filterValue).toLowerCase()
      const fields = [
        row.getValue('username'),
        row.original.display_name,
        row.original.email,
      ]
      return fields.some((field) =>
        String(field || '')
          .toLowerCase()
          .includes(searchValue)
      )
    },
    onPaginationChange,
    onGlobalFilterChange,
    onColumnFiltersChange,
    onSortingChange: handleSortingChange,
    manualPagination: true,
    manualFiltering: true,
    manualSorting: true,
    totalCount: data?.total || 0,
    isPlaceholderData,
    ensurePageInRange,
  })

  return (
    <DataTablePage
      table={table}
      columns={columns}
      isLoading={isLoading}
      isFetching={isFetching}
      isError={isError}
      onRetry={() => void refetch()}
      emptyTitle={t('No Users Found')}
      emptyDescription={t(
        'No users available. Try adjusting your search or filters.'
      )}
      skeletonKeyPrefix='users-skeleton'
      applyHeaderSize
      getColumnClassName={centeredColumnClassName}
      toolbarProps={{
        collapsibleOnMobile: true,
        preActions: (
          <DataTableSortMenu
            onlyForDetailColumns={!isMobile}
            options={USER_SORT_FIELDS.map((id) => ({
              id,
              label: sortLabels[id],
            }))}
            field={search.sort_order && search.sort_by ? search.sort_by : 'id'}
            descending={sorting[0]?.desc ?? true}
            onChange={(id, desc) => table.setSorting([{ id, desc }])}
          />
        ),
        searchPlaceholder: t('Search by username, name, or email'),
        searchDebounceMs: 500,
        filters: [
          {
            columnId: 'status',
            title: t('Status'),
            options: getUserStatusOptions(t),
            singleSelect: true,
          },
          {
            columnId: 'role',
            title: t('Role'),
            options: getUserRoleOptions(t),
            singleSelect: true,
          },
          {
            columnId: 'group',
            title: t('User Group'),
            options: getAccountGroupOptions(groupsData?.data, t),
            singleSelect: true,
          },
          {
            columnId: 'active_subscriptions',
            title: t('Active subscriptions'),
            options: [
              { value: 'true', label: t('With active subscriptions') },
              { value: 'false', label: t('Without active subscriptions') },
            ],
            singleSelect: true,
          },
        ],
      }}
      getRowClassName={(row, { isMobile }) => {
        if (!isDisabledUserRow(row.original)) return undefined
        return isMobile ? DISABLED_ROW_MOBILE : DISABLED_ROW_DESKTOP
      }}
      bulkActions={<DataTableBulkActions table={table} />}
    />
  )
}
