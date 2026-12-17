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
import { ArrowRightIcon } from '@phosphor-icons/react'
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { StatusBadge } from '@/components/status-badge'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { buttonVariants } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { getUserAvatarFallback, getUserAvatarStyle } from '@/lib/avatar'
import { getGroupLabel } from '@/lib/group-options'
import { getRoleLabel } from '@/lib/roles'

import { getDisplayName } from '../lib'
import type { UserProfile } from '../types'

// ============================================================================
// Profile Header Component
// ============================================================================

interface ProfileHeaderProps {
  profile: UserProfile | null
  loading: boolean
  /** Whether the wallet is open to this user (an admin can hide it). */
  showWalletLink: boolean
}

/**
 * Who the account is: name, role, ID, username, email and group. Money
 * (balance, spend, requests) lives in the wallet and on the overview, so
 * the card points to the wallet instead of repeating its figures.
 */
export function ProfileHeader({
  profile,
  loading,
  showWalletLink,
}: ProfileHeaderProps) {
  const { t } = useTranslation()

  if (loading) {
    return (
      <Card className='gap-0 py-0 @3xl/profile:flex-row @3xl/profile:items-center'>
        <CardContent className='min-w-0 flex-1 p-4 sm:p-5'>
          <div className='flex flex-col items-center gap-4 text-center sm:flex-row sm:text-left'>
            <Skeleton className='size-11 rounded-lg' />
            <div className='space-y-3'>
              <div className='flex flex-col items-center gap-2 sm:flex-row sm:justify-start'>
                <Skeleton className='h-8 w-48' />
                <Skeleton className='h-5 w-16' />
              </div>
              <div className='flex flex-col items-center gap-1 sm:flex-row sm:justify-start sm:gap-4'>
                <Skeleton className='h-4 w-24' />
                <Skeleton className='h-4 w-40' />
                <Skeleton className='h-4 w-20' />
              </div>
            </div>
          </div>
        </CardContent>
        {showWalletLink && <WalletLink />}
      </Card>
    )
  }

  if (!profile) return null

  const displayName = getDisplayName(profile)
  const avatarName = profile.username || displayName
  const avatarFallback = getUserAvatarFallback(avatarName)
  const avatarFallbackStyle = getUserAvatarStyle(avatarName)
  const roleLabel = getRoleLabel(profile.role)

  return (
    <Card className='gap-0 py-0 @3xl/profile:flex-row @3xl/profile:items-center'>
      <CardContent className='min-w-0 flex-1 p-4 sm:p-5'>
        <div className='flex items-center gap-3 text-left sm:gap-4'>
          <Avatar className='size-11 rounded-lg text-sm'>
            <AvatarFallback
              className='rounded-lg font-semibold text-white'
              style={avatarFallbackStyle}
            >
              {avatarFallback}
            </AvatarFallback>
          </Avatar>

          <div className='flex min-w-0 flex-1 flex-col gap-1.5'>
            <div className='flex min-w-0 flex-wrap items-center gap-2'>
              {/* oxlint-disable-next-line project/heading-type-scale -- the user's own name, set in the reading font */}
              <h2 className='basis-full text-lg font-semibold tracking-tight [overflow-wrap:anywhere] sm:basis-auto'>
                {displayName}
              </h2>
              <StatusBadge
                label={roleLabel}
                variant='neutral'
                copyable={false}
              />
              <StatusBadge
                label={`#${profile.id}`}
                variant='info'
                copyText={String(profile.id)}
              />
            </div>

            <div className='text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm'>
              <span className='truncate'>@{profile.username}</span>
              {profile.email && (
                <>
                  <span>•</span>
                  <span className='truncate'>{profile.email}</span>
                </>
              )}
              {profile.group && profile.group !== 'default' && (
                <>
                  <span>•</span>
                  <span className='truncate'>
                    {t('Group: {{group}}', {
                      group: getGroupLabel(profile.group, t),
                    })}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>
      </CardContent>
      {showWalletLink && <WalletLink />}
    </Card>
  )
}

function WalletLink() {
  const { t } = useTranslation()
  return (
    <div className='flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t px-4 py-3 sm:px-5 @3xl/profile:max-w-1/2 @3xl/profile:flex-nowrap @3xl/profile:border-s @3xl/profile:border-t-0 @3xl/profile:py-1'>
      <p className='text-muted-foreground text-ui'>
        {t('Your balance, spend and top-ups are in the wallet.')}
      </p>
      <Link to='/wallet' className={buttonVariants({ variant: 'link' })}>
        {t('Wallet')}
        <ArrowRightIcon aria-hidden='true' data-icon='inline-end' />
      </Link>
    </div>
  )
}
