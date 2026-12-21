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

import { Dashboard } from '@/features/dashboard'
import { OVERVIEW_PERIODS } from '@/features/dashboard/lib/overview'
import {
  canViewDashboardSection,
  DASHBOARD_DEFAULT_SECTION,
} from '@/features/dashboard/section-registry'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

const dashboardSearchSchema = z.object({
  // The overview's period, so a shared or reloaded link keeps it. The other
  // sections keep their filters in page state.
  period: z.enum(OVERVIEW_PERIODS).optional().catch(undefined),
})

export const Route = createFileRoute('/_authenticated/dashboard/$section')({
  validateSearch: dashboardSearchSchema,
  beforeLoad: ({ params }) => {
    const role = useAuthStore.getState().auth.user?.role ?? ROLE.GUEST
    if (!canViewDashboardSection(params.section, role >= ROLE.ADMIN)) {
      throw redirect({
        to: '/dashboard/$section',
        params: {
          section:
            params.section === 'users' ? 'models' : DASHBOARD_DEFAULT_SECTION,
        },
        replace: true,
      })
    }
  },
  component: Dashboard,
})
