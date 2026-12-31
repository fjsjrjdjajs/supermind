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
import { queryOptions } from '@tanstack/react-query'

import {
  getPublicPlans,
  getSelfSubscriptionFull,
} from '@/features/subscriptions/api'
import { selfQueryOptions } from '@/hooks/use-self-query'
import { requireServerSuccess } from '@/lib/server-error-message'

import { getAffiliateCode } from '../api'

// The wallet page starts every read at once and shows its cards when the
// first answers are in (see `Wallet`); the cards read the same cache entries.
// A failed read shows a toast and leaves its card in its fallback state
// rather than opening the 500 page.

// The balance is the one the sidebar shows, so a top-up updates both.
export const walletUserQueryOptions = queryOptions({
  ...selfQueryOptions,
  // Every request spends the balance: read it again on each visit.
  staleTime: 0,
})

export const subscriptionPlansQueryOptions = queryOptions({
  queryKey: ['wallet', 'subscription-plans'],
  queryFn: async () => requireServerSuccess(await getPublicPlans()).data ?? [],
  refetchOnWindowFocus: 'always',
  meta: { redirectOn500: false },
})

export const selfSubscriptionQueryOptions = queryOptions({
  queryKey: ['wallet', 'subscription-self'],
  refetchOnWindowFocus: 'always',
  queryFn: async () =>
    requireServerSuccess(await getSelfSubscriptionFull()).data ?? null,
  meta: { redirectOn500: false },
})

export const affiliateCodeQueryOptions = queryOptions({
  queryKey: ['wallet', 'affiliate-code'],
  queryFn: async () =>
    requireServerSuccess(await getAffiliateCode()).data ?? '',
  meta: { redirectOn500: false },
})
