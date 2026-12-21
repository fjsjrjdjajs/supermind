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
import { useMemo } from 'react'

import type { NavGroup, NavItem } from '@/components/layout/types'
import { useStatus } from '@/hooks/use-status'
import {
  getTaskLogNavigation,
  parseSidebarModulesAdmin,
} from '@/lib/sidebar-modules'

const URL_TO_CONFIG_MAP: Record<string, [string, string?]> = {
  '/pricing': ['console', 'pricing'],
  '/rankings': ['console', 'rankings'],
  '/chat': ['chat', 'playground'],
  '/dashboard': ['console', 'detail'],
  '/dashboard/overview': ['console', 'detail'],
  '/dashboard/models': ['console', 'detail'],
  '/dashboard/flow': ['console', 'detail'],
  '/dashboard/users': ['console', 'detail'],
  '/keys': ['console', 'token'],
  '/usage-logs': ['console', 'log'],
  '/usage-logs/common': ['console', 'log'],
  '/usage-logs/audit': ['console', 'audit'],
  '/usage-logs/drawing': ['console', 'midjourney'],
  '/usage-logs/task': ['console', 'task'],
  '/wallet': ['personal', 'topup'],
  '/profile': ['personal', 'personal'],
  '/security': ['personal', 'security'],
  '/channels': ['admin', 'channel'],
  '/models': ['admin', 'models'],
  '/models/metadata': ['admin', 'models'],
  '/users': ['admin', 'user'],
  '/redemption-codes': ['admin', 'redemption'],
  '/subscriptions': ['admin', 'subscription'],
  '/system-info': ['admin', 'system_info'],
  '/task-plugins': ['admin', 'task_plugins'],
  '/request-processing': ['admin', 'request_processing'],
  '/system-settings': ['admin', 'setting'],
  '/system-settings/site': ['admin', 'setting'],
}

function useSidebarModules() {
  const { status } = useStatus()
  const raw = status?.SidebarModulesAdmin
  return useMemo(() => parseSidebarModulesAdmin(raw), [raw])
}

export function useTaskLogNavigation() {
  return getTaskLogNavigation(useSidebarModules())
}

export function useSidebarModuleVisibility() {
  const config = useSidebarModules()
  return useMemo(() => {
    return (url: string | undefined): boolean => {
      const mapping = url && URL_TO_CONFIG_MAP[url]
      if (!mapping) return true
      const [section, module] = mapping
      return config[section].enabled && (!module || config[section][module])
    }
  }, [config])
}

export function useSidebarConfig(navGroups: NavGroup[]): NavGroup[] {
  const isVisible = useSidebarModuleVisibility()
  return useMemo(
    () =>
      navGroups
        .map((group) => ({
          ...group,
          items: group.items.flatMap<NavItem>((item) => {
            if (item.items) {
              const items = item.items.filter((link) => isVisible(link.url))
              return items.length ? [{ ...item, items }] : []
            }
            return isVisible(item.url) ? [item] : []
          }),
        }))
        .filter((group) => group.items.length > 0),
    [isVisible, navGroups]
  )
}
