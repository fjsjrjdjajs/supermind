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
type SidebarSectionConfig = {
  enabled: boolean
  [key: string]: boolean
}

export type SidebarModulesAdminConfig = Record<string, SidebarSectionConfig>

export const SIDEBAR_MODULES_DEFAULT: SidebarModulesAdminConfig = {
  chat: {
    enabled: true,
    playground: true,
  },
  console: {
    enabled: true,
    pricing: true,
    rankings: true,
    detail: true,
    token: true,
    log: true,
    audit: true,
    midjourney: true,
    task: true,
  },
  personal: {
    enabled: true,
    topup: true,
    personal: true,
    security: true,
  },
  admin: {
    enabled: true,
    channel: true,
    models: true,
    redemption: true,
    user: true,
    setting: true,
    subscription: true,
    system_info: true,
    task_plugins: true,
    request_processing: true,
  },
}

const taskLogTabs = [
  {
    section: 'drawing',
    module: 'midjourney',
    titleKey: 'Drawing Logs',
    url: '/usage-logs/drawing',
  },
  {
    section: 'task',
    module: 'task',
    titleKey: 'Task Logs',
    url: '/usage-logs/task',
  },
] as const

export function getTaskLogNavigation(config: SidebarModulesAdminConfig) {
  const tabs = taskLogTabs.filter(
    (tab) => config.console.enabled && config.console[tab.module]
  )
  const entry = tabs.find((tab) => tab.section === 'task') ?? tabs.at(0)
  return { tabs, entry }
}

export function getTaskLogRedirect(
  section: string,
  { tabs, entry }: ReturnType<typeof getTaskLogNavigation>
) {
  if (section === 'common' || tabs.some((tab) => tab.section === section)) {
    return
  }
  if (!entry) return { to: '/dashboard', replace: true } as const
  return {
    to: '/usage-logs/$section',
    params: { section: entry.section },
    search: {},
    replace: true,
  } as const
}

const toBoolean = (value: unknown, fallback: boolean): boolean => {
  if (typeof value === 'boolean') return value
  if (value === 1) return true
  if (value === 0) return false
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase()
    if (normalized === 'true' || normalized === '1') return true
    if (normalized === 'false' || normalized === '0') return false
  }
  return fallback
}

export function parseSidebarModulesAdmin(
  value: unknown
): SidebarModulesAdminConfig {
  const config: SidebarModulesAdminConfig = structuredClone(
    SIDEBAR_MODULES_DEFAULT
  )
  if (typeof value === 'string') {
    if (!value.trim()) return config
    try {
      value = JSON.parse(value)
    } catch {
      return config
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return config

  const overrides: SidebarModulesAdminConfig = Object.create(null)
  for (const [key, section] of Object.entries(value)) {
    if (!section || typeof section !== 'object' || Array.isArray(section)) {
      continue
    }
    const defaults = Object.hasOwn(config, key)
      ? config[key]
      : { enabled: true }
    const modules = Object.fromEntries(
      Object.entries(section).map(([module, raw]) => [
        module,
        toBoolean(raw, defaults[module] ?? true),
      ])
    )
    overrides[key] = { ...defaults, ...modules }
  }
  return { ...config, ...overrides }
}
