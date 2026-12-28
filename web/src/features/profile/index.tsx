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
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { Skeleton } from '@/components/ui/skeleton'
import { useSidebarModuleVisibility } from '@/hooks/use-sidebar-config'
import { useStatus } from '@/hooks/use-status'
import { useAuthStore } from '@/stores/auth-store'

import { CheckinCalendarCard } from './components/checkin-calendar-card'
import { ProfileHeader } from './components/profile-header'
import { NotificationTab } from './components/tabs/notification-tab'
import { useProfile } from './hooks'

export function Profile() {
  const userId = useAuthStore((state) => state.auth.user?.id)
  return <AccountProfile key={userId} />
}

function AccountProfile() {
  const { t } = useTranslation()
  const { profile, loading, refreshProfile } = useProfile()
  const { status } = useStatus()
  const isVisible = useSidebarModuleVisibility()

  const checkinEnabled = status?.checkin_enabled === true
  const turnstileEnabled = !!(
    status?.turnstile_check && status?.turnstile_site_key
  )
  const turnstileSiteKey = status?.turnstile_site_key || ''
  // Older cached status payloads lack these fields; the site default is on.
  const quotaRemindEnabled = status?.quota_remind_enabled !== false
  const quotaRemindThreshold = status?.quota_remind_threshold ?? 0

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>{t('Profile')}</SectionPageLayout.Title>
      <SectionPageLayout.Content>
        <div className='@container/profile flex w-full flex-col gap-6'>
          <ProfileHeader
            profile={profile}
            loading={loading}
            showWalletLink={isVisible('/wallet')}
          />

          <section
            aria-labelledby='profile-settings'
            className='flex flex-col gap-3'
          >
            <h2 id='profile-settings' className='text-title font-medium'>
              {t('Settings')}
            </h2>
            <div className='bg-card rounded-lg border p-4 @3xl/profile:p-5'>
              {loading ? (
                <div className='flex flex-col gap-4'>
                  {['notifications', 'threshold', 'preferences'].map((key) => (
                    <Skeleton key={key} className='h-20 w-full' />
                  ))}
                </div>
              ) : (
                <NotificationTab
                  profile={profile}
                  onUpdate={refreshProfile}
                  emailDeliveryConfigured={status?.email_delivery_configured}
                  quotaRemindEnabled={quotaRemindEnabled}
                  quotaRemindThreshold={quotaRemindThreshold}
                />
              )}
            </div>
          </section>

          {checkinEnabled && (
            <CheckinCalendarCard
              onCheckin={refreshProfile}
              checkinEnabled={checkinEnabled}
              turnstileEnabled={turnstileEnabled}
              turnstileSiteKey={turnstileSiteKey}
            />
          )}
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
