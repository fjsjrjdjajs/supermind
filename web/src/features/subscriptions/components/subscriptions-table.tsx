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
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import {
  DataTablePage,
  DataTableSortMenu,
  useDataTable,
} from '@/components/data-table'
import { useIsMobile } from '@/hooks/use-mobile'

import { adminPlansQueryOptions } from '../api'
import { useSubscriptionsColumns } from './subscriptions-columns'
import { useSubscriptions } from './subscriptions-provider'

export function SubscriptionsTable() {
  const { t } = useTranslation()
  const mobile = useIsMobile()
  const columns = useSubscriptionsColumns()
  const { refreshTrigger } = useSubscriptions()

  const { data, isLoading, isError, refetch } = useQuery({
    ...adminPlansQueryOptions,
    queryKey: [...adminPlansQueryOptions.queryKey, refreshTrigger],
    placeholderData: (prev) => prev,
  })

  const plans = useMemo(() => data || [], [data])

  const { table } = useDataTable({
    data: plans,
    getRowId: ({ plan }) => String(plan.id),
    columns,
    withFilteredRowModel: false,
    withFacetedRowModel: false,
  })

  const sort = table.getState().sorting[0]
  return (
    <DataTablePage
      table={table}
      columns={columns}
      isLoading={isLoading}
      isError={isError}
      onRetry={() => void refetch()}
      emptyTitle={t('No subscription plans yet')}
      emptyDescription={t(
        'Click "Create Plan" to create your first subscription plan'
      )}
      skeletonKeyPrefix='subscriptions-skeleton'
      toolbar={
        mobile && plans.length > 1 ? (
          <DataTableSortMenu
            showLabel
            options={table.getVisibleLeafColumns().flatMap((column) => {
              const label = column.columnDef.header
              return column.getCanSort() && typeof label === 'string'
                ? [{ id: column.id, label }]
                : []
            })}
            field={sort?.id}
            descending={sort?.desc ?? false}
            onChange={(id, desc) => table.setSorting([{ id, desc }])}
            onReset={() => table.setSorting([])}
          />
        ) : undefined
      }
      applyHeaderSize
    />
  )
}
