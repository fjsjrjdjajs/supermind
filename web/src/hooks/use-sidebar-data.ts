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
import {
  ChartBarIcon,
  PulseIcon,
  CubeIcon,
  StackIcon,
  ClipboardTextIcon,
  CreditCardIcon,
  FileTextIcon,
  KeyIcon,
  SquaresFourIcon,
  ListChecksIcon,
  ChatCircleTextIcon,
  PlugsConnectedIcon,
  BroadcastIcon,
  HardDrivesIcon,
  GearSixIcon,
  ShieldCheckIcon,
  TicketIcon,
  UserIcon,
  UsersIcon,
  WalletIcon,
  FlowArrowIcon,
} from '@phosphor-icons/react'
import { useTranslation } from 'react-i18next'

import type { SidebarBadges, SidebarData } from '@/components/layout/types'
import { getModelsSectionNavItems } from '@/features/models/section-registry'
import { ROLE } from '@/lib/roles'

import { useTaskLogNavigation } from './use-sidebar-config'

/**
 * Root navigation groups for the application sidebar.
 *
 * These are shown when the URL does not match any nested sidebar view
 * registered in `layout/lib/sidebar-view-registry.ts`.
 */
export function useSidebarData(badges: SidebarBadges = {}): SidebarData {
  const { t } = useTranslation()
  const { entry, tabs } = useTaskLogNavigation()

  return {
    navGroups: [
      {
        id: 'general',
        title: t('General'),
        items: [
          {
            title: t('Overview'),
            url: '/dashboard/overview',
            icon: SquaresFourIcon,
          },
          {
            title: t('Chat'),
            url: '/chat',
            icon: ChatCircleTextIcon,
          },
          {
            title: t('Models'),
            url: '/pricing',
            icon: CubeIcon,
            matchDescendants: true,
          },
          { title: t('Rankings'), url: '/rankings', icon: PulseIcon },
          {
            title: t('API Keys'),
            url: '/keys',
            icon: KeyIcon,
          },
        ],
      },
      {
        // What the account did: requests, sign-ins and other audited events,
        // asynchronous tasks, and the charts built from them.
        id: 'activity',
        title: t('Activity'),
        items: [
          {
            title: t('Usage Logs'),
            url: '/usage-logs/common',
            icon: FileTextIcon,
          },
          {
            title: t('Audit Logs'),
            url: '/usage-logs/audit',
            icon: ClipboardTextIcon,
          },
          ...(entry
            ? [
                {
                  title: t(entry.titleKey),
                  url: entry.url,
                  activeUrls: tabs.map((tab) => tab.url),
                  icon: ListChecksIcon,
                },
              ]
            : []),
          {
            // The models, flow and users tabs of the dashboard; the overview
            // keeps its own entry.
            title: t('Analytics'),
            url: '/dashboard/models',
            activeUrls: ['/dashboard/flow', '/dashboard/users'],
            icon: ChartBarIcon,
          },
        ],
      },
      {
        id: 'personal',
        title: t('Personal'),
        items: [
          {
            title: t('Wallet'),
            url: '/wallet',
            icon: WalletIcon,
          },
          {
            title: t('Profile'),
            url: '/profile',
            icon: UserIcon,
          },
          {
            title: t('Security'),
            url: '/security',
            icon: ShieldCheckIcon,
          },
        ],
      },
      {
        id: 'admin',
        title: t('Admin'),
        items: [
          {
            title: t('Channels'),
            url: '/channels',
            icon: BroadcastIcon,
          },
          {
            // Distinct from the user-facing "Models" catalog entry above.
            title: t('Model metadata'),
            url: '/models/metadata',
            tabs: getModelsSectionNavItems(t),
            icon: StackIcon,
          },
          {
            title: t('Users'),
            url: '/users',
            icon: UsersIcon,
          },
          {
            title: t('Redemption Codes'),
            url: '/redemption-codes',
            icon: TicketIcon,
          },
          {
            title: t('Subscriptions'),
            url: '/subscriptions',
            icon: CreditCardIcon,
          },
          {
            title: t('System Info'),
            url: '/system-info',
            icon: HardDrivesIcon,
            requiredRole: ROLE.SUPER_ADMIN,
          },
          {
            title: t('Plugins'),
            url: '/task-plugins',
            icon: PlugsConnectedIcon,
            requiredRole: ROLE.SUPER_ADMIN,
          },
          {
            title: t('Request processing'),
            url: '/request-processing',
            icon: FlowArrowIcon,
            requiredRole: ROLE.SUPER_ADMIN,
          },
          {
            title: t('System Settings'),
            url: '/system-settings/site',
            activeUrls: ['/system-settings'],
            icon: GearSixIcon,
            requiredRole: ROLE.SUPER_ADMIN,
            // Model pricing lives in System Settings.
            badge: badges.modelPricing,
          },
        ],
      },
    ],
  }
}
