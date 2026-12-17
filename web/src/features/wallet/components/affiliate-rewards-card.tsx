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
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { formatQuota } from '@/lib/format'

import { useAffiliate } from '../hooks/use-affiliate'
import type { UserWalletData } from '../types'
import { TransferDialog } from './dialogs/transfer-dialog'

export function WalletReferrals(props: {
  user: UserWalletData | null
  onTransferred: () => Promise<void>
}) {
  const { affiliateLink, loading, transferQuota, transferring } = useAffiliate()
  const [open, setOpen] = useState(false)
  return (
    <>
      <AffiliateRewardsCard
        user={props.user}
        affiliateLink={affiliateLink}
        loading={loading}
        onTransfer={() => setOpen(true)}
      />
      <TransferDialog
        open={open}
        onOpenChange={setOpen}
        availableQuota={props.user?.aff_quota ?? 0}
        transferring={transferring}
        onConfirm={async (amount) => {
          const success = await transferQuota(amount)
          if (success) await props.onTransferred()
          return success
        }}
      />
    </>
  )
}

interface AffiliateRewardsCardProps {
  user: UserWalletData | null
  affiliateLink: string
  onTransfer: () => void
  loading?: boolean
}

export function AffiliateRewardsCard({
  user,
  affiliateLink,
  onTransfer,
  loading,
}: AffiliateRewardsCardProps) {
  const { t } = useTranslation()
  if (loading) {
    return (
      <Card className='@container/referrals py-0'>
        <CardContent className='grid gap-4 p-4 @lg/referrals:px-5 @5xl/referrals:grid-cols-[minmax(200px,1fr)_auto_minmax(280px,1fr)] @5xl/referrals:items-center'>
          <div>
            <Skeleton className='h-5 w-32' />
            <Skeleton className='mt-2 h-4 w-48' />
          </div>
          <Skeleton className='h-10 @3xl/referrals:w-56' />
          <Skeleton className='h-8' />
        </CardContent>
      </Card>
    )
  }

  const hasRewards = (user?.aff_quota ?? 0) > 0

  return (
    <Card className='@container/referrals py-0'>
      <CardContent className='grid gap-4 p-4 @lg/referrals:px-5 @5xl/referrals:grid-cols-[minmax(200px,1fr)_auto_minmax(280px,1fr)] @5xl/referrals:items-center'>
        <div className='min-w-0'>
          <h2 className='text-title truncate font-medium'>
            {t('Referral Program')}
          </h2>
          <p className='text-muted-foreground text-ui'>
            {t(
              'Earn rewards when users join through your referral link. Transfer accumulated rewards to your balance anytime.'
            )}
          </p>
        </div>

        <div className='flex flex-wrap gap-x-6 gap-y-3 @5xl/referrals:text-center'>
          {[
            [t('Pending'), formatQuota(user?.aff_quota ?? 0)],
            [t('Total Earned'), formatQuota(user?.aff_history_quota ?? 0)],
            [t('Invites'), String(user?.aff_count ?? 0)],
          ].map(([label, value]) => (
            <div key={label}>
              <div className='text-muted-foreground text-xs font-medium'>
                {label}
              </div>
              <div className='mt-1 font-mono text-sm font-semibold wrap-anywhere tabular-nums'>
                {value}
              </div>
            </div>
          ))}
        </div>

        <div className='flex min-w-0 flex-wrap items-center gap-2'>
          <Input
            value={affiliateLink}
            readOnly
            aria-label={t('Referral link')}
            className='min-w-0 flex-1 basis-32 font-mono text-xs md:text-xs'
          />
          <CopyButton
            value={affiliateLink}
            variant='outline'
            className='shrink-0'
            tooltip={t('Copy referral link')}
            aria-label={t('Copy referral link')}
          />
          {hasRewards && (
            <Button onClick={onTransfer} className='shrink-0'>
              {t('Transfer to Balance')}
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
