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
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout/components/section-page-layout'
import { Button } from '@/components/ui/button'
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { useFirstAnswers } from '@/hooks/use-first-answers'
import { statusQueryOptions } from '@/lib/status-query'
import { useAuthStore } from '@/stores/auth-store'

import { AccessTokensCard } from './components/access-tokens-card'
import { AccountActionCard } from './components/account-action-card'
import { AccountBindings } from './components/account-bindings'
import { LoginSessionsCard } from './components/login-sessions-card'
import { TwoFACard } from './components/two-fa-card'
import {
  accessTokenCatalogQueryOptions,
  accessTokenListQueryOptions,
  loginSessionsQueryOptions,
  securityProfileQueryOptions,
  twoFAStatusQueryOptions,
} from './lib/queries'

const pageGrid =
  'grid gap-4 sm:gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(360px,0.46fr)] xl:items-start'

export function Security() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const userId = useAuthStore((state) => state.auth.user?.id)
  const profileOptions = securityProfileQueryOptions(userId)
  const profileQuery = useQuery(profileOptions)
  const profile = profileQuery.data
  // Requested here so that every read starts at once; the panels read the
  // same cache entries.
  const statusQuery = useQuery(statusQueryOptions)
  const sessionsQuery = useQuery(loginSessionsQueryOptions)
  const tokensQuery = useQuery(accessTokenListQueryOptions(userId))
  const catalogQuery = useQuery(accessTokenCatalogQueryOptions(userId))
  const twoFAQuery = useQuery(twoFAStatusQueryOptions(userId))
  // Every panel is shaped by its answer: how many sessions and tokens there
  // are, whether two-factor is on, which bindings show. Shown one by one they
  // pushed each other down, so the page shows them together.
  const answered = useFirstAnswers([
    profileQuery,
    statusQuery,
    sessionsQuery,
    tokensQuery,
    catalogQuery,
    twoFAQuery,
  ])
  const refreshProfile = () =>
    void queryClient.invalidateQueries({ queryKey: profileOptions.queryKey })

  let content: ReactNode
  if (!answered || profileQuery.isLoading) {
    // The placeholder keeps the columns and the blocks whose size is known,
    // so the page does not change its layout when the panels arrive.
    content = (
      <div
        key='loading'
        role='status'
        aria-label={t('Loading...')}
        className={pageGrid}
      >
        <div className='min-w-0 space-y-4 sm:space-y-6'>
          <div className='space-y-3'>
            <Skeleton className='h-4.5 w-40' />
            <Skeleton className='h-16 w-full' />
          </div>
          <div className='space-y-4'>
            <Skeleton className='h-4.5 w-32' />
            <Skeleton className='h-64 w-full' />
            <Skeleton className='h-64 w-full' />
          </div>
        </div>
        <div className='min-w-0 space-y-3'>
          <Skeleton className='h-4.5 w-36' />
          <Skeleton className='h-56 w-full' />
        </div>
      </div>
    )
  } else if (!profile) {
    content = (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>{t('Failed to load profile')}</EmptyTitle>
          <EmptyDescription>
            {t('Refresh the list and try again.')}
          </EmptyDescription>
        </EmptyHeader>
        <Button
          type='button'
          variant='outline'
          onClick={() => void profileQuery.refetch()}
        >
          {t('Retry')}
        </Button>
      </Empty>
    )
  } else {
    content = (
      <div key='ready' className={pageGrid}>
        <div className='min-w-0 space-y-4 sm:space-y-6'>
          <section
            aria-labelledby='security-authentication'
            className='space-y-3'
          >
            <h2 id='security-authentication' className='text-ui font-semibold'>
              {t('Login & Authentication')}
            </h2>
            <AccountActionCard
              action='password'
              username={profile.username}
              hasPassword={profile.has_password}
              onUpdate={refreshProfile}
            />
            <AccountBindings profile={profile} onUpdate={refreshProfile} />
          </section>
          <section aria-labelledby='security-access' className='space-y-4'>
            <h2 id='security-access' className='text-ui font-semibold'>
              {t('Sessions & Access')}
            </h2>
            <LoginSessionsCard />
            <AccessTokensCard />
          </section>
        </div>
        <aside
          aria-labelledby='security-verification'
          className='min-w-0 space-y-4 sm:space-y-6 xl:sticky xl:top-0'
        >
          <div className='space-y-3'>
            <h2 id='security-verification' className='text-ui font-semibold'>
              {t('Security verification')}
            </h2>
            <TwoFACard />
          </div>
        </aside>
        <section
          aria-labelledby='security-account'
          className='min-w-0 space-y-4 xl:col-start-1'
        >
          <h2 id='security-account' className='text-ui font-semibold'>
            {t('Account Actions')}
          </h2>
          <AccountActionCard action='delete' username={profile.username} />
        </section>
      </div>
    )
  }

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>{t('Security')}</SectionPageLayout.Title>
      <SectionPageLayout.Content>{content}</SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
