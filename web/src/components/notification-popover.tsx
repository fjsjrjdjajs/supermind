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
import { BellIcon, MegaphoneIcon } from '@phosphor-icons/react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'

import { RichContent } from '@/components/rich-content'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useNotifications } from '@/hooks/use-notifications'
import { toIntlLocale } from '@/i18n/languages'
import { getAnnouncementColorClass } from '@/lib/colors'
import { formatDateTimeObject } from '@/lib/time'
import { cn } from '@/lib/utils'

interface AnnouncementItem {
  id?: number | string
  type?: string
  content?: string
  extra?: string
  publishDate?: string | Date
}

interface NotificationPopoverProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  unreadCount: number
  unreadNoticeCount?: number
  unreadAnnouncementsCount?: number
  activeTab: 'notice' | 'announcements'
  onTabChange: (tab: 'notice' | 'announcements') => void
  notice: string
  announcements: AnnouncementItem[]
  loading: boolean
  className?: string
}

const RELATIVE_TIME_UNITS = [
  ['year', 31_536_000],
  ['month', 2_592_000],
  ['week', 604_800],
  ['day', 86_400],
  ['hour', 3600],
  ['minute', 60],
] as const

/**
 * How long ago an announcement was published, in the interface language:
 * "Just now", "5 minutes ago", "3 weeks ago". Intl.RelativeTimeFormat picks
 * the grammatical form the number takes. A future date, or one two years old
 * or more, reads as the date itself.
 */
function getRelativeTime(
  publishDate: Date,
  t: TFunction,
  locale: string | undefined
): string {
  if (Number.isNaN(publishDate.getTime())) return ''

  const diffSeconds = Math.floor((Date.now() - publishDate.getTime()) / 1000)
  if (diffSeconds < 0 || diffSeconds >= 2 * 31_536_000) {
    return formatDateTimeObject(publishDate)
  }

  const formatter = new Intl.RelativeTimeFormat(locale, { numeric: 'always' })
  for (const [unit, seconds] of RELATIVE_TIME_UNITS) {
    if (diffSeconds >= seconds) {
      return formatter.format(-Math.floor(diffSeconds / seconds), unit)
    }
  }
  return t('Just now')
}

/**
 * Announcement status dot indicator
 */
function AnnouncementDot({ type }: { type?: string }) {
  return (
    <span
      className={cn(
        'mt-1.5 inline-block size-2 shrink-0 rounded-full',
        getAnnouncementColorClass(type)
      )}
    />
  )
}

function getAnnouncementRenderKey(announcement: AnnouncementItem): string {
  if (announcement.id !== undefined && announcement.id !== null) {
    return `id:${announcement.id}`
  }

  return JSON.stringify({
    content: announcement.content ?? '',
    extra: announcement.extra ?? '',
    publishDate: announcement.publishDate ?? '',
    type: announcement.type ?? '',
  })
}

/**
 * Empty state component
 */
function EmptyState({
  icon,
  title,
  description,
}: {
  icon: React.ReactNode
  title: string
  description?: string
}) {
  return (
    <Empty className='min-h-36 border-0 p-4'>
      <EmptyHeader>
        <EmptyMedia variant='icon' className='bg-brand-subtle text-signal'>
          {icon}
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        {description ? (
          <EmptyDescription>{description}</EmptyDescription>
        ) : null}
      </EmptyHeader>
    </Empty>
  )
}

/**
 * Notice tab content
 */
function NoticeContent({
  notice,
  loading,
  t,
}: {
  notice: string
  loading: boolean
  t: TFunction
}) {
  if (loading) {
    return (
      <EmptyState
        icon={<BellIcon />}
        title={t('Loading...')}
        description={t('Latest platform updates and notices')}
      />
    )
  }

  if (!notice) {
    return (
      <EmptyState
        icon={<BellIcon />}
        title={t('No announcements at this time')}
      />
    )
  }

  return (
    <ScrollArea className='h-[clamp(8rem,calc(100dvh-17rem),28rem)] pe-3 wrap-anywhere'>
      <RichContent breaks content={notice} />
    </ScrollArea>
  )
}

/**
 * Announcements tab content
 */
function AnnouncementsContent({
  announcements,
  loading,
  t,
}: {
  announcements: AnnouncementItem[]
  loading: boolean
  t: TFunction
}) {
  const { i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  if (loading) {
    return (
      <EmptyState
        icon={<MegaphoneIcon />}
        title={t('Loading...')}
        description={t('Latest platform updates and notices')}
      />
    )
  }

  if (announcements.length === 0) {
    return (
      <EmptyState
        icon={<MegaphoneIcon />}
        title={t('No system announcements')}
      />
    )
  }

  return (
    <ScrollArea className='h-[clamp(8rem,calc(100dvh-17rem),28rem)] pe-3 wrap-anywhere'>
      <div className='flex flex-col'>
        {announcements.map((item, idx) => {
          const announcementKey = getAnnouncementRenderKey(item)
          const publishDate = item.publishDate
            ? new Date(item.publishDate)
            : null
          const relativeTime = publishDate
            ? getRelativeTime(publishDate, t, locale)
            : ''
          const absoluteTime = publishDate
            ? formatDateTimeObject(publishDate)
            : ''

          return (
            <div key={announcementKey}>
              <div className='py-3'>
                <div className='flex items-start gap-3'>
                  <AnnouncementDot type={item.type} />
                  <div className='flex min-w-0 flex-1 flex-col gap-2'>
                    <div className='text-sm'>
                      <RichContent breaks content={item.content || ''} />
                    </div>

                    {item.extra ? (
                      <div className='text-muted-foreground text-xs'>
                        <RichContent breaks content={item.extra} />
                      </div>
                    ) : null}

                    {absoluteTime ? (
                      <div className='text-subtle-foreground text-xs tabular-nums'>
                        {relativeTime && relativeTime !== absoluteTime
                          ? `${relativeTime} • `
                          : null}
                        {absoluteTime}
                      </div>
                    ) : null}
                  </div>
                </div>
              </div>
              {idx < announcements.length - 1 ? <Separator /> : null}
            </div>
          )
        })}
      </div>
    </ScrollArea>
  )
}

export function HeaderNotifications() {
  const notifications = useNotifications()
  return (
    <NotificationPopover
      open={notifications.popoverOpen}
      onOpenChange={(open) => {
        if (open) notifications.openPopover()
        else notifications.closePopover()
      }}
      unreadNoticeCount={notifications.unreadNoticeCount}
      unreadAnnouncementsCount={notifications.unreadAnnouncementsCount}
      unreadCount={notifications.unreadCount}
      activeTab={notifications.activeTab}
      onTabChange={notifications.setActiveTab}
      notice={notifications.notice}
      announcements={notifications.announcements}
      loading={notifications.loading}
    />
  )
}

/**
 * Notification popover with Notice and Announcements tabs
 */
export function NotificationPopover({
  open,
  onOpenChange,
  unreadCount,
  unreadNoticeCount = 0,
  unreadAnnouncementsCount = 0,
  activeTab,
  onTabChange,
  notice,
  announcements,
  loading,
  className,
}: NotificationPopoverProps) {
  const { t } = useTranslation()
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger
        render={
          <Button
            variant='ghost'
            size='icon'
            className={cn('relative', className)}
            aria-label={t('Notifications')}
          />
        }
      >
        <BellIcon className='size-[1.2rem]' />
        {unreadCount > 0 ? (
          <Badge
            tone='danger'
            className='text-2xs absolute -top-1 -right-1 flex h-5 min-w-5 items-center justify-center px-1 font-semibold tabular-nums'
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </Badge>
        ) : null}
      </PopoverTrigger>

      <PopoverContent
        align='end'
        sideOffset={8}
        className='border-border-strong max-h-[var(--available-height)] w-[min(26rem,calc(100vw-1rem))] gap-4 overflow-y-auto overscroll-contain rounded-xl p-3 sm:p-4 [&>*]:shrink-0'
      >
        <PopoverHeader className='gap-1'>
          <PopoverTitle className='text-title tracking-tight'>
            {t('System Announcements')}
          </PopoverTitle>
          <p className='text-muted-foreground text-xs'>
            {t('Latest platform updates and notices')}
          </p>
        </PopoverHeader>

        <Tabs
          value={activeTab}
          onValueChange={onTabChange as (value: string) => void}
        >
          <TabsList className='[&_[data-active]]:bg-brand-subtle! [&_[data-active]]:text-signal! grid w-full grid-cols-2'>
            <TabsTrigger
              value='notice'
              aria-description={unreadNoticeCount > 0 ? t('Unread') : undefined}
              className='gap-1.5'
            >
              <span className='relative shrink-0' aria-hidden='true'>
                <BellIcon className='size-3.5' />
                {unreadNoticeCount > 0 && (
                  <span className='bg-brand absolute -end-0.5 -top-0.5 size-1.5 rounded-full' />
                )}
              </span>
              {t('Notice')}
            </TabsTrigger>
            <TabsTrigger
              value='announcements'
              aria-description={
                unreadAnnouncementsCount > 0 ? t('Unread') : undefined
              }
              className='gap-1.5'
            >
              <span className='relative shrink-0' aria-hidden='true'>
                <MegaphoneIcon className='size-3.5' />
                {unreadAnnouncementsCount > 0 && (
                  <span className='bg-brand absolute -end-0.5 -top-0.5 size-1.5 rounded-full' />
                )}
              </span>
              {t('Announcements')}
            </TabsTrigger>
          </TabsList>

          <TabsContent value='notice' className='mt-2'>
            <NoticeContent notice={notice} loading={loading} t={t} />
          </TabsContent>

          <TabsContent value='announcements' className='mt-2'>
            <AnnouncementsContent
              announcements={announcements}
              loading={loading}
              t={t}
            />
          </TabsContent>
        </Tabs>

        <div className='bg-muted/50 -mx-3 -mb-3 flex justify-end border-t px-3 py-2.5 sm:-mx-4 sm:-mb-4 sm:px-4'>
          <Button
            size='sm'
            variant='outline'
            onClick={() => onOpenChange(false)}
          >
            {t('Close')}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
