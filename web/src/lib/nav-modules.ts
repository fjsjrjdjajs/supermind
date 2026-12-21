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
import type { QueryClient } from '@tanstack/react-query'

import { parseSidebarModulesAdmin } from '@/lib/sidebar-modules'
import { statusQueryOptions } from '@/lib/status-query'

export type ModuleAccess = { enabled: boolean; requireAuth: boolean }

export type HeaderNavModule = 'rankings' | 'pricing' | 'playground'

export async function fetchSidebarModules(queryClient: QueryClient) {
  const status = await queryClient.fetchQuery(statusQueryOptions)
  return parseSidebarModulesAdmin(status?.SidebarModulesAdmin)
}

/**
 * Resolve module access for a router `beforeLoad` guard.
 *
 * Reads through the shared `['status']` cache, so a guard on a fresh page load
 * reuses the request already started during boot instead of issuing its own.
 *
 * Fresh entries resolve immediately. Stale or invalidated entries await a
 * shared refresh before deciding navigation; a background refresh cannot undo
 * a redirect already made by a guard. The backend still authorizes requests.
 *
 * On failure this fails closed, reporting the module as disabled and
 * auth-required.
 */
export async function getModuleAccessForGuard(
  queryClient: QueryClient,
  module: HeaderNavModule
): Promise<ModuleAccess> {
  try {
    const config = await fetchSidebarModules(queryClient)
    const section = module === 'playground' ? config.chat : config.console
    return { enabled: section.enabled && section[module], requireAuth: true }
  } catch {
    return { enabled: false, requireAuth: true }
  }
}
