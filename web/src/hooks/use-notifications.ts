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
import { useEffect, useMemo, useState } from 'react'

import { useStatus } from '@/hooks/use-status'
import { getNotice } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'
import { STATUS_QUERY_KEY } from '@/lib/status-query'
import { useNotificationStore } from '@/stores/notification-store'

function hashString(input: string): string {
  let hash = 0
  if (!input) return '0'

  for (let i = 0; i < input.length; i += 1) {
    const chr = input.charCodeAt(i)
    hash = (hash << 5) - hash + chr
    hash |= 0
  }

  return hash.toString(36)
}

/**
 * Generate a unique key for an announcement
 * Prefer backend id, fall back to a content hash so edits register
 */
export function getAnnouncementKey(item: Record<string, unknown>): string {
  if (!item) return ''

  // The editor assigns distinct row IDs to missing or duplicate IDs.
  // Keep the original read marker embedded in each repaired ID.
  if (typeof item.id === 'string') {
    const legacy = /^legacy-\d+:(hash:[a-z0-9-]+|id:.*)$/s.exec(item.id)
    if (legacy) return legacy[1]
  }
  if (item.id !== undefined && item.id !== null) {
    return `id:${item.id}`
  }

  const fingerprint = JSON.stringify({
    publishDate: (item?.publishDate as string) || '',
    content: ((item?.content as string) || '').trim(),
    extra: ((item?.extra as string) || '').trim(),
    type: (item?.type as string) || '',
    title: ((item?.title as string) || '').trim(),
    link: ((item?.link as string) || '').trim(),
  })
  return `hash:${hashString(fingerprint)}`
}

/**
 * Hook to manage notifications (Notice + Announcements)
 * Provides unread counts and read status management
 */
export function useNotifications() {
  const [popoverOpen, setPopoverOpen] = useState(false)
  const [activeTab, setActiveTab] = useState<'notice' | 'announcements'>(
    'notice'
  )

  // Fetch Notice from API
  const {
    data: noticeResponse,
    isLoading: noticeLoading,
    refetch: refetchNotice,
  } = useQuery({
    queryKey: ['notice'],
    queryFn: async ({ signal }) =>
      requireServerSuccess(await getNotice(signal)),
    staleTime: 1000 * 60 * 5, // 5 minutes
  })

  // Fetch Announcements from status
  const { status, dataUpdatedAt, loading: statusLoading } = useStatus()
  const announcementsEnabled = status?.announcements_enabled ?? false
  const queryClient = useQueryClient()
  const nextPublication = status?.next_announcement_in_ms
  useEffect(() => {
    if (
      !announcementsEnabled ||
      typeof nextPublication !== 'number' ||
      nextPublication <= 0
    ) {
      return
    }
    // Use the server's delay, even if the device clock is wrong. The shared
    // status may have been loaded before the notification bell mounted.
    const delay = Math.min(
      2_147_483_647,
      Math.max(0, dataUpdatedAt + nextPublication - Date.now())
    )
    const timer = window.setTimeout(() => {
      void queryClient.invalidateQueries({ queryKey: STATUS_QUERY_KEY })
    }, delay)
    return () => window.clearTimeout(timer)
  }, [announcementsEnabled, dataUpdatedAt, nextPublication, queryClient])
  const announcements = useMemo<Record<string, unknown>[]>(() => {
    if (!announcementsEnabled) return []
    return ((status?.announcements || []) as Record<string, unknown>[]).slice(
      0,
      20
    )
  }, [announcementsEnabled, status?.announcements])

  // Notification store
  const {
    lastReadNotice,
    markNoticeRead,
    markAnnouncementsRead,
    readAnnouncementKeys,
  } = useNotificationStore()

  // Extract notice content
  const noticeContent = noticeResponse?.success
    ? (noticeResponse.data || '').trim()
    : ''

  const noticeUnread = noticeContent !== '' && noticeContent !== lastReadNotice
  const unreadKeys = useMemo(
    () =>
      announcements
        .map(getAnnouncementKey)
        .filter((key) => !readAnnouncementKeys.includes(key)),
    [announcements, readAnnouncementKeys]
  )
  const loading = noticeLoading || statusLoading

  useEffect(() => {
    if (!popoverOpen || loading) return
    if (activeTab === 'notice' ? !noticeUnread : unreadKeys.length === 0) return

    const markRead = () => {
      if (activeTab === 'notice') markNoticeRead(noticeContent)
      else markAnnouncementsRead(unreadKeys)
    }

    if (document.visibilityState === 'visible') {
      markRead()
      return
    }

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') markRead()
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () =>
      document.removeEventListener('visibilitychange', onVisibilityChange)
  }, [
    popoverOpen,
    loading,
    activeTab,
    noticeUnread,
    noticeContent,
    markNoticeRead,
    unreadKeys,
    markAnnouncementsRead,
  ])

  const handleOpenPopover = (tab?: 'notice' | 'announcements') => {
    if (tab) setActiveTab(tab)
    else if (!noticeContent && announcements.length) {
      setActiveTab('announcements')
    } else if (noticeContent && !announcements.length) setActiveTab('notice')
    setPopoverOpen(true)
  }

  return {
    // Data
    notice: noticeContent,
    announcements,
    loading,

    // Unread counts
    unreadCount: Number(noticeUnread) + unreadKeys.length,
    unreadNoticeCount: Number(noticeUnread),
    unreadAnnouncementsCount: unreadKeys.length,

    // Popover state
    popoverOpen,
    setPopoverOpen,
    activeTab,
    setActiveTab,

    // Actions
    openPopover: handleOpenPopover,
    closePopover: () => setPopoverOpen(false),
    refetchNotice,
  }
}
