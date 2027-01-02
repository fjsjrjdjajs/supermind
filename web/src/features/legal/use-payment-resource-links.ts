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
  BookOpenTextIcon,
  CoinsIcon,
  HeadsetIcon,
  FileTextIcon,
  ShieldCheckIcon,
  WalletIcon,
  type Icon,
} from '@phosphor-icons/react'
import { useTranslation } from 'react-i18next'

import { useSidebarModuleVisibility } from '@/hooks/use-sidebar-config'
import { useStatus } from '@/hooks/use-status'
import { isHttpUrl } from '@/lib/content-format'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { getSupportContactHref } from './support-contact'

interface ResourceLink {
  label: string
  href: string
  icon: Icon
  detail?: string
}

export function usePaymentResourceLinks(location: 'sidebar' | 'wallet') {
  const { t } = useTranslation()
  const { status } = useStatus()
  const isVisible = useSidebarModuleVisibility()
  const docs = useSystemConfigStore((s) => s.config.docsLink?.trim())
  const support = getSupportContactHref(status?.support_contact)
  const links: ResourceLink[] = []
  if (
    location === 'sidebar' &&
    !status?.user_agreement_enabled &&
    !status?.privacy_policy_enabled &&
    !support
  ) {
    return links
  }
  if (isVisible('/pricing')) {
    links.push({ label: t('Model prices'), href: '/pricing', icon: CoinsIcon })
  }
  if (location === 'sidebar' && isVisible('/wallet')) {
    links.push({
      label: t('Wallet and plans'),
      href: '/wallet',
      icon: WalletIcon,
    })
  }
  if (location === 'wallet' && docs && isHttpUrl(docs)) {
    links.push({ label: t('Docs'), href: docs, icon: BookOpenTextIcon })
  }
  if (status?.user_agreement_enabled) {
    links.push({
      label: t('User Agreement'),
      href: '/user-agreement',
      icon: FileTextIcon,
    })
  }
  if (status?.privacy_policy_enabled) {
    links.push({
      label: t('Privacy Policy'),
      href: '/privacy-policy',
      icon: ShieldCheckIcon,
    })
  }
  if (support) {
    links.push({
      label: t('Support contact'),
      href: support,
      detail: status?.support_contact,
      icon: HeadsetIcon,
    })
  }
  return links
}
