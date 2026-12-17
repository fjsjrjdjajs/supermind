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
import { useTranslation } from 'react-i18next'

import type { ConsoleSetupItem } from '@/features/dashboard/hooks/use-console-setup'
import {
  apiKeyCountQueryOptions,
  firstAnswerPending,
} from '@/features/dashboard/lib/overview-queries'
import { selfSubscriptionQueryOptions } from '@/features/wallet/lib/queries'
import { useSelfQuery } from '@/hooks/use-self-query'
import { useSidebarModuleVisibility } from '@/hooks/use-sidebar-config'

/**
 * The first steps of an account that has not made a request yet: money to
 * spend (a payment, a redemption code or a subscription), an API key, then a
 * request. `show` turns false with the account's first request, or when the
 * account cannot be read; `pending` holds until each read has answered once
 * (or failed). A step links to its page unless the sidebar hides that page.
 */
export function useGetStarted(enabled: boolean): {
  items: ConsoleSetupItem[]
  show: boolean
  pending: boolean
} {
  const { t } = useTranslation()
  const isVisible = useSidebarModuleVisibility()
  // The overview's balance reads the same entry.
  const self = useSelfQuery({ staleTime: 0 })
  // A cached account from before the first request (the sidebar keeps one)
  // would show the steps, then lose them to this visit's read. Only an account
  // that has made requests is trusted before that read answers.
  const settled =
    self.isFetchedAfterMount ||
    !self.isFetching ||
    self.failureCount > 0 ||
    (self.data?.request_count ?? 0) > 0
  const account =
    enabled &&
    self.isFetchedAfterMount &&
    self.isSuccess &&
    self.failureCount === 0
      ? self.data
      : undefined
  const show = account?.request_count === 0
  const apiKeys = useQuery({ ...apiKeyCountQueryOptions, enabled: show })
  const subscription = useQuery({
    ...selfSubscriptionQueryOptions,
    enabled: show,
  })
  if (!enabled) return { items: [], show: false, pending: false }

  const pending =
    !settled ||
    (show && (firstAnswerPending(apiKeys) || firstAnswerPending(subscription)))
  if (!account || !show || !apiKeys.isSuccess || !subscription.isSuccess) {
    return { items: [], show: false, pending }
  }

  const step = (to: '/wallet' | '/keys' | '/chat', action: string) =>
    isVisible(to) ? { link: { to }, action } : {}
  const funded =
    (account.quota ?? 0) > 0 ||
    (account.used_quota ?? 0) > 0 ||
    (subscription.data?.subscriptions.length ?? 0) > 0
  const items: ConsoleSetupItem[] = [
    {
      id: 'funds',
      label: funded
        ? t('Balance or subscription')
        : t('Add funds or redeem a code'),
      done: funded,
      ...step('/wallet', t('Wallet')),
    },
    {
      id: 'api-key',
      label: t('Create an API key'),
      done: (apiKeys.data ?? 0) > 0,
      ...step('/keys', t('API Keys')),
    },
    {
      id: 'first-request',
      label: t('Send your first request'),
      done: false,
      ...step('/chat', t('Chat')),
    },
  ]
  return { items, show, pending }
}
