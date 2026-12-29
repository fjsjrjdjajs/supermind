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
import { createFileRoute, redirect } from '@tanstack/react-router'
import z from 'zod'

import { UsageLogs } from '@/features/usage-logs'
import {
  isUsageLogsSectionId,
  USAGE_LOGS_DEFAULT_SECTION,
} from '@/features/usage-logs/section-registry'
import { fetchSidebarModules } from '@/lib/nav-modules'
import { getTaskLogNavigation, getTaskLogRedirect } from '@/lib/sidebar-modules'

// The values of LOG_TYPE_FILTERS; any other type in the address means all.
const logTypeValues = ['0', '1', '2', '4', '5', '6'] as const
const logTypeSearchSchema = z
  .preprocess(
    (value) => {
      if (value == null || value === '') return undefined
      return Array.isArray(value) ? value : [value]
    },
    z.array(z.enum(logTypeValues)).optional()
  )
  .catch([])

// Router parses unquoted query values as JSON. Keep typed and pasted links
// equivalent, including invalid values that must not clear an active filter.
const textFilter = z.preprocess(
  (value) => (typeof value === 'string' ? value : JSON.stringify(value)),
  z.string().optional()
)

const usageLogsSearchSchema = z.object({
  page: z.number().optional().catch(1),
  pageSize: z.number().optional().catch(undefined),
  type: logTypeSearchSchema.optional(),
  filter: textFilter,
  model: textFilter,
  token: textFilter,
  channel: textFilter,
  group: textFilter,
  username: textFilter,
  requestId: textFilter,
  upstreamRequestId: textFilter,
  startTime: z.number().optional(),
  endTime: z.number().optional(),
})

export const Route = createFileRoute('/_authenticated/usage-logs/$section')({
  beforeLoad: async ({ params, search, context }) => {
    if (!isUsageLogsSectionId(params.section)) {
      throw redirect({
        to: '/usage-logs/$section',
        params: { section: USAGE_LOGS_DEFAULT_SECTION },
      })
    }
    if (params.section === 'common') {
      // Only the common log API treats channel zero as the unfiltered list.
      if (search.channel === '0') {
        throw redirect({
          to: '/usage-logs/$section',
          params: { section: 'common' },
          search: { ...search, channel: undefined },
          replace: true,
        })
      }
      return
    }

    const config = await fetchSidebarModules(context.queryClient)
    const destination = getTaskLogRedirect(
      params.section,
      getTaskLogNavigation(config)
    )
    if (destination) throw redirect(destination)

    // Only the common section uses type; remove it from the URL for other sections.
    const hasTypeSearch = Array.isArray(search?.type)
      ? search.type.length > 0
      : search?.type != null && search.type !== ''
    if (hasTypeSearch) {
      throw redirect({
        to: '/usage-logs/$section',
        params: { section: params.section },
        search: { ...search, type: undefined },
        replace: true,
      })
    }
  },
  validateSearch: usageLogsSearchSchema,
  component: UsageLogs,
})
