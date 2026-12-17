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
import type { LinkProps } from '@tanstack/react-router'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'

import {
  apiKeyCountQueryOptions,
  channelCountQueryOptions,
  firstAnswerPending,
  modelsWithoutMetadataCountQueryOptions,
  uptimeQueryOptions,
} from '@/features/dashboard/lib/overview-queries'
import { useSidebarModuleVisibility } from '@/hooks/use-sidebar-config'
import { useStatus } from '@/hooks/use-status'

export interface ConsoleSetupItem {
  id: string
  label: string
  done: boolean
  /** Where the step is done; none when that page is switched off. */
  link?: Pick<LinkProps, 'to' | 'params'>
  /** The link's text when it is not "Set up", such as the page it opens. */
  action?: string
}

/**
 * Models the catalog lists without a description of their own. The count
 * leads while any are left; a failed read shows the step as not done.
 */
function modelMetadataItem(
  undescribed: number | undefined,
  visible: boolean,
  t: TFunction
): ConsoleSetupItem {
  const link: ConsoleSetupItem['link'] = visible
    ? {
        to: '/models/$section',
        params: { section: 'metadata' },
      }
    : undefined
  if (!undescribed) {
    return {
      id: 'model-metadata',
      label: t('Model metadata'),
      done: undescribed === 0,
      link,
    }
  }
  return {
    id: 'model-metadata',
    label: t('Missing metadata: {{count}}', { count: undescribed }),
    done: false,
    link,
    action: t('Model metadata'),
  }
}

/**
 * What a super admin still has to set up for the console to show its work:
 * a channel, metadata for every model it serves, an API key, usage
 * statistics, and every content module that is switched on but empty. A
 * module switched off is not asked for. `pending` holds until each read has
 * answered once (or failed).
 */
export function useConsoleSetup(enabled: boolean): {
  items: ConsoleSetupItem[]
  pending: boolean
} {
  const { t } = useTranslation()
  const { status, error: statusError } = useStatus()
  const isVisible = useSidebarModuleVisibility()
  const isOn = (flag: unknown) => Boolean(status) && flag !== false
  const uptimeOn = isOn(status?.uptime_kuma_enabled)
  const channels = useQuery({ ...channelCountQueryOptions, enabled })
  const apiKeys = useQuery({ ...apiKeyCountQueryOptions, enabled })
  const undescribed = useQuery({
    ...modelsWithoutMetadataCountQueryOptions,
    enabled,
  })
  const uptime = useQuery({
    ...uptimeQueryOptions,
    enabled: enabled && uptimeOn,
  })
  if (!enabled) return { items: [], pending: false }

  const pending =
    (!status && !statusError) ||
    firstAnswerPending(channels) ||
    firstAnswerPending(apiKeys) ||
    firstAnswerPending(undescribed) ||
    firstAnswerPending(uptime)
  const listed = (key: string) =>
    Array.isArray(status?.[key]) && (status[key] as unknown[]).length > 0
  const contentSection = (section: string): ConsoleSetupItem['link'] =>
    isVisible('/system-settings')
      ? { to: '/system-settings/content/$section', params: { section } }
      : undefined

  const items: ConsoleSetupItem[] = [
    {
      id: 'channels',
      label: t('Channels'),
      done: (channels.data ?? 0) > 0,
      link: isVisible('/channels') ? { to: '/channels' } : undefined,
    },
    modelMetadataItem(undescribed.data, isVisible('/models/metadata'), t),
    {
      id: 'api-keys',
      label: t('API Keys'),
      done: (apiKeys.data ?? 0) > 0,
      link: isVisible('/keys') ? { to: '/keys' } : undefined,
    },
    {
      id: 'statistics',
      label: t('Data Dashboard'),
      done: status?.enable_data_export !== false,
      link: contentSection('dashboard'),
    },
  ]
  if (isOn(status?.announcements_enabled)) {
    items.push({
      id: 'announcements',
      label: t('Announcements'),
      done: listed('announcements'),
      link: contentSection('announcements'),
    })
  }
  if (isOn(status?.faq_enabled)) {
    items.push({
      id: 'faq',
      label: t('FAQ'),
      done: listed('faq'),
      link: contentSection('faq'),
    })
  }
  if (isOn(status?.api_info_enabled)) {
    items.push({
      id: 'api-info',
      label: t('API Addresses'),
      done: listed('api_info'),
      link: contentSection('api-info'),
    })
  }
  if (uptimeOn) {
    items.push({
      id: 'uptime-kuma',
      label: t('Uptime Kuma'),
      done: (uptime.data?.length ?? 0) > 0,
      link: contentSection('uptime-kuma'),
    })
  }
  return { items, pending }
}
