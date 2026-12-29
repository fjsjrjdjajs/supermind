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
  CalendarDotsIcon,
  CaretDownIcon,
  CaretLeftIcon,
  CaretRightIcon,
  CaretUpIcon,
  SparkleIcon,
} from '@phosphor-icons/react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState, useMemo, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { ErrorState } from '@/components/error-state'
import { HelpPopover } from '@/components/help-popover'
import { LoadingState } from '@/components/loading-state'
import { Turnstile } from '@/components/turnstile'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { IconBadge } from '@/components/ui/icon-badge'
import { Skeleton } from '@/components/ui/skeleton'
import { selfQueryOptions } from '@/hooks/use-self-query'
import { toIntlLocale } from '@/i18n/languages'
import { dayPickerLocale } from '@/lib/day-picker-locale'
import dayjs from '@/lib/dayjs'
import { formatWalletAmount } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { createServerError } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

import { getCheckinStatus, performCheckin } from '../api'
import type { CheckinRecord, CheckinStatusResponse } from '../types'

interface CheckinCalendarCardProps {
  onCheckin: () => Promise<void>
  checkinEnabled: boolean
  turnstileEnabled: boolean
  turnstileSiteKey: string
}

function useCheckinMonth(
  month: string,
  enabled: boolean,
  view: 'today' | 'calendar'
) {
  const { t } = useTranslation()
  return useQuery({
    queryKey: ['checkin-status', month],
    // Keep the grid and its month together. Eligibility needs a current answer.
    placeholderData: view === 'calendar' ? (previous) => previous : undefined,
    queryFn: async () => {
      const res = await getCheckinStatus(month)
      if (res.success && res.data) return { ...res.data, month }
      throw createServerError(res, t('Failed to fetch checkin status'))
    },
    enabled,
    staleTime: 30000,
    meta: { redirectOn500: false },
  })
}

export function CheckinCalendarCard({
  checkinEnabled,
  onCheckin,
  turnstileEnabled,
  turnstileSiteKey,
}: CheckinCalendarCardProps) {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const language = i18n.resolvedLanguage || i18n.language
  const locale = toIntlLocale(language)
  const calendarLocale = dayPickerLocale(language)
  const weekStart = calendarLocale.options?.weekStartsOn ?? 0
  const [selectedMonth, setCurrentMonth] = useState<Date>()
  const [checkinLoading, setCheckinLoading] = useState(false)
  const [turnstileModalVisible, setTurnstileModalVisible] = useState(false)
  const [turnstileWidgetKey, setTurnstileWidgetKey] = useState(0)
  const [initialLoaded, setInitialLoaded] = useState(false)
  const [collapsed, setCollapsed] = useState<boolean>(false)

  const localDate = dayjs().format('YYYY-MM-DD')
  const todayQuery = useCheckinMonth(
    localDate.slice(0, 7),
    checkinEnabled,
    'today'
  )
  const todayString = todayQuery.data?.stats.today ?? localDate
  const currentMonth = useMemo(
    () => selectedMonth ?? dayjs(todayString).startOf('month').toDate(),
    [selectedMonth, todayString]
  )
  const currentMonthStr = dayjs(currentMonth).format('YYYY-MM')
  const { data: checkinData, isPlaceholderData } = useCheckinMonth(
    currentMonthStr,
    checkinEnabled,
    'calendar'
  )
  const displayedMonth = checkinData?.month ?? currentMonthStr

  const checkinRecordsMap = useMemo(() => {
    const map: Record<string, number> = {}
    const records = checkinData?.stats?.records || []
    records.forEach((record: CheckinRecord) => {
      map[record.checkin_date] = record.quota_awarded
    })
    return map
  }, [checkinData?.stats?.records])

  const monthlyQuota = useMemo(() => {
    const records = checkinData?.stats?.records || []
    return records.reduce(
      (sum: number, record: CheckinRecord) => sum + (record.quota_awarded || 0),
      0
    )
  }, [checkinData?.stats?.records])

  const checkedToday = todayQuery.data?.stats.checked_in_today === true
  const todayAward =
    todayQuery.data?.stats.today_quota ??
    todayQuery.data?.stats.records.find(
      (record) => record.checkin_date === todayString
    )?.quota_awarded

  // Only the server knows when a new claim is allowed. Refetch at its
  // midnight without changing a manually selected month.
  const nextDay = todayQuery.data?.stats.next_day_in_ms
  const loadedAt = todayQuery.dataUpdatedAt
  useEffect(() => {
    if (!checkinEnabled || !nextDay) return
    const timer = window.setTimeout(
      () => {
        void queryClient.invalidateQueries({ queryKey: ['checkin-status'] })
      },
      Math.max(0, loadedAt + nextDay - Date.now())
    )
    return () => window.clearTimeout(timer)
  }, [checkinEnabled, loadedAt, nextDay, queryClient])

  useEffect(() => {
    if (initialLoaded || !todayQuery.data) return
    setCollapsed(checkedToday)
    setInitialLoaded(true)
  }, [checkedToday, initialLoaded, todayQuery.data])

  const shouldTriggerTurnstile = useCallback(
    (message?: string) => {
      if (!turnstileEnabled) return false
      if (typeof message !== 'string') return true
      return message.includes('Turnstile')
    },
    [turnstileEnabled]
  )

  const doCheckin = useCallback(
    async (token?: string) => {
      setCheckinLoading(true)
      try {
        const res = await performCheckin(token)
        if (res.success || res.message === 'Already checked in today') {
          if (res.success && res.data) {
            toast.success(
              `${t('Check-in successful! Received')} ${formatWalletAmount(res.data.quota_awarded, locale, 6)}`
            )
          }
          if (!res.success) handleServerError(res, t('Check-in failed'))
          setTurnstileModalVisible(false)
          queryClient.setQueriesData<CheckinStatusResponse>(
            { queryKey: ['checkin-status'] },
            (previous) =>
              previous && {
                ...previous,
                stats: { ...previous.stats, checked_in_today: true },
              }
          )
          await Promise.all([
            queryClient.invalidateQueries({
              queryKey: ['checkin-status'],
              refetchType: 'all',
            }),
            queryClient.invalidateQueries({
              queryKey: selfQueryOptions.queryKey,
            }),
            onCheckin(),
          ])
        } else {
          if (!token && shouldTriggerTurnstile(res.message)) {
            if (!turnstileSiteKey) {
              toast.error(t('Turnstile is enabled but site key is empty.'))
              return
            }
            setTurnstileModalVisible(true)
            return
          }
          if (token && shouldTriggerTurnstile(res.message)) {
            setTurnstileWidgetKey((v) => v + 1)
          }
          handleServerError(res, t('Check-in failed'))
        }
      } catch (error) {
        handleServerError(error, t('Check-in failed'))
      } finally {
        setCheckinLoading(false)
      }
    },
    [
      locale,
      queryClient,
      onCheckin,
      shouldTriggerTurnstile,
      t,
      turnstileSiteKey,
    ]
  )

  const handlePrevMonth = () => {
    setCurrentMonth(
      new Date(currentMonth.getFullYear(), currentMonth.getMonth() - 1, 1)
    )
  }

  const handleNextMonth = () => {
    setCurrentMonth(
      new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 1)
    )
  }

  // Build calendar grid
  const calendarDays = useMemo(() => {
    const firstDay = dayjs(`${displayedMonth}-01`).toDate()
    const year = firstDay.getFullYear()
    const month = firstDay.getMonth()
    const lastDay = new Date(year, month + 1, 0)
    const daysInMonth = lastDay.getDate()
    const startDayOfWeek = (firstDay.getDay() - weekStart + 7) % 7

    const days: Array<{ date: Date; isCurrentMonth: boolean }> = []

    // Fill leading empty days
    for (let i = 0; i < startDayOfWeek; i++) {
      const d = new Date(year, month, -startDayOfWeek + i + 1)
      days.push({ date: d, isCurrentMonth: false })
    }

    // Fill current month days
    for (let i = 1; i <= daysInMonth; i++) {
      days.push({ date: new Date(year, month, i), isCurrentMonth: true })
    }

    // Fill trailing empty days to complete the grid
    const remaining = 7 - (days.length % 7)
    if (remaining < 7) {
      for (let i = 1; i <= remaining; i++) {
        days.push({
          date: new Date(year, month + 1, i),
          isCurrentMonth: false,
        })
      }
    }

    return days
  }, [displayedMonth, weekStart])

  const weekdays = [0, 1, 2, 3, 4, 5, 6] as const
  const weekDays = [
    ...weekdays.slice(weekStart),
    ...weekdays.slice(0, weekStart),
  ].map((day) => calendarLocale.localize.day(day, { width: 'short' }))

  if (!checkinEnabled) {
    return null
  }

  if (todayQuery.isLoading) {
    return (
      <Card className='gap-0 overflow-hidden py-0'>
        <div className='p-6'>
          <div className='flex items-start justify-between gap-4'>
            <div className='flex items-center gap-3'>
              <Skeleton className='size-10 rounded-xl' />
              <div className='space-y-2'>
                <Skeleton className='h-5 w-32' />
                <Skeleton className='h-3 w-56' />
              </div>
            </div>
            <Skeleton className='h-9 w-28 rounded-md' />
          </div>
        </div>
      </Card>
    )
  }

  if (todayQuery.isError && !todayQuery.data) {
    return (
      <Card className='gap-0 py-0'>
        <ErrorState
          className='min-h-0'
          title={t('Daily Check-in')}
          description={t('Failed to fetch checkin status')}
          onRetry={() => void todayQuery.refetch()}
        />
      </Card>
    )
  }

  let checkinButtonLabel = t('Check in now')
  if (checkinLoading) {
    checkinButtonLabel = t('Loading...')
  } else if (checkedToday) {
    checkinButtonLabel = t('Checked in')
  }

  return (
    <>
      <Dialog
        open={turnstileModalVisible}
        onOpenChange={(open) => {
          setTurnstileModalVisible(open)
          if (!open) {
            setTurnstileWidgetKey((v) => v + 1)
          }
        }}
        title={t('Security Check')}
        contentClassName='sm:max-w-md'
        contentHeight='auto'
        bodyClassName='space-y-4'
      >
        <div className='text-muted-foreground text-sm'>
          {t('Please complete the security check to continue.')}
        </div>
        <div className='flex justify-center py-4'>
          <Turnstile
            key={turnstileWidgetKey}
            siteKey={turnstileSiteKey}
            onVerify={(token) => {
              doCheckin(token)
            }}
            onExpire={() => {
              setTurnstileWidgetKey((v) => v + 1)
            }}
          />
        </div>
      </Dialog>

      <Card className='@container/checkin gap-0 overflow-hidden py-0'>
        {/* Header */}
        <div className='border-b p-4 sm:p-6'>
          <div className='flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4'>
            <button
              type='button'
              className='focus-ring flex min-w-0 flex-1 items-start gap-3 rounded-lg text-left whitespace-normal'
              onClick={() => setCollapsed((v) => !v)}
            >
              <IconBadge tone='neutral' size='lg' className='sm:size-11'>
                <CalendarDotsIcon className='size-4 sm:h-5 sm:w-5' />
              </IconBadge>
              <div className='min-w-0 flex-1'>
                <div className='flex flex-wrap items-center gap-1.5 sm:gap-2'>
                  <h3 className='text-title font-medium'>
                    {t('Daily Check-in')}
                  </h3>
                  {checkedToday && (
                    <div className='bg-success-subtle text-success text-2xs inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium sm:gap-1.5 sm:px-2.5 sm:text-xs'>
                      <SparkleIcon className='size-2.5 sm:h-3 sm:w-3' />
                      {t('Checked in')}
                    </div>
                  )}
                  <span className='text-muted-foreground inline-flex items-center'>
                    {collapsed ? (
                      <CaretDownIcon className='size-4' />
                    ) : (
                      <CaretUpIcon className='size-4' />
                    )}
                  </span>
                </div>
                <p className='text-muted-foreground text-ui mt-1 line-clamp-2'>
                  {checkedToday && todayAward !== undefined
                    ? `${t('Today')} +${formatWalletAmount(todayAward, locale, 6)}`
                    : t('Check in daily to get a random bonus')}
                </p>
              </div>
            </button>
            <Button
              onClick={() => doCheckin()}
              disabled={checkinLoading || checkedToday || !todayQuery.data}
              size='sm'
              className='w-full shrink-0 sm:w-auto'
            >
              {checkinButtonLabel}
            </Button>
          </div>
        </div>

        {!collapsed ? (
          <>
            {/* Stats */}
            <dl
              aria-busy={isPlaceholderData}
              className='grid gap-y-3 border-b p-4 @2xl/checkin:grid-cols-3 @2xl/checkin:gap-x-5 @2xl/checkin:p-5'
            >
              {[
                {
                  label: t('Total check-ins'),
                  value: todayQuery.data?.stats.total_checkins ?? '—',
                },
                {
                  label: t('This month'),
                  value: checkinData
                    ? formatWalletAmount(monthlyQuota, locale, 6)
                    : '—',
                },
                {
                  label: t('Total earned'),
                  value: todayQuery.data
                    ? formatWalletAmount(
                        todayQuery.data.stats.total_quota,
                        locale,
                        6
                      )
                    : '—',
                },
              ].map(({ label, value }) => (
                <div
                  key={label}
                  className='flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1 @2xl/checkin:flex-col-reverse @2xl/checkin:items-center @2xl/checkin:justify-end'
                >
                  <dt className='text-muted-foreground text-ui font-medium @2xl/checkin:text-center @2xl/checkin:text-xs'>
                    {label}
                  </dt>
                  <dd className='ms-auto max-w-full text-end text-base font-semibold tracking-tight [overflow-wrap:anywhere] tabular-nums @2xl/checkin:mx-auto @2xl/checkin:text-center @2xl/checkin:text-xl'>
                    {value}
                  </dd>
                </div>
              ))}
            </dl>

            {/* Calendar */}
            <div className='p-4 sm:p-6'>
              <div className='space-y-3 sm:space-y-4'>
                {/* Month navigation */}
                <div className='flex items-center justify-between'>
                  <h4 className='text-ui font-mono font-semibold tabular-nums'>
                    {displayedMonth}
                  </h4>
                  <div className='flex items-center gap-0.5 sm:gap-1'>
                    {isPlaceholderData && (
                      <LoadingState inline size='sm' className='me-2' />
                    )}
                    <Button
                      variant='ghost'
                      size='icon'
                      className='size-7 sm:h-8 sm:w-8'
                      aria-label={t('Previous month')}
                      onClick={handlePrevMonth}
                    >
                      <CaretLeftIcon className='size-3.5 sm:h-4 sm:w-4' />
                    </Button>
                    <Button
                      variant='ghost'
                      size='icon'
                      className='size-7 sm:h-8 sm:w-8'
                      aria-label={t('Next month')}
                      onClick={handleNextMonth}
                    >
                      <CaretRightIcon className='size-3.5 sm:h-4 sm:w-4' />
                    </Button>
                  </div>
                </div>

                {/* Calendar grid */}
                <div
                  aria-busy={isPlaceholderData}
                  className='grid grid-cols-7 gap-0.5 sm:gap-1'
                >
                  {/* Week day headers */}
                  {weekDays.map((day) => (
                    <div
                      key={day}
                      className='text-muted-foreground text-2xs flex h-7 items-center justify-center font-medium sm:h-8 sm:text-xs'
                    >
                      {day}
                    </div>
                  ))}

                  {/* Calendar days */}
                  {calendarDays.map((dayObj) => {
                    const dateStr = `${dayObj.date.getFullYear()}-${String(
                      dayObj.date.getMonth() + 1
                    ).padStart(2, '0')}-${String(
                      dayObj.date.getDate()
                    ).padStart(2, '0')}`
                    const isToday = dateStr === todayString
                    const quotaAwarded = checkinRecordsMap[dateStr]
                    const isCheckedIn = quotaAwarded !== undefined
                    const dayNum = dayObj.date.getDate()

                    const current = isToday && dayObj.isCurrentMonth
                    const dayClass =
                      'relative flex h-9 w-full items-center justify-center rounded-lg px-0 text-xs font-medium tabular-nums sm:h-10 sm:text-sm'
                    if (!isCheckedIn || !dayObj.isCurrentMonth) {
                      return (
                        <time
                          key={dateStr}
                          dateTime={dateStr}
                          aria-current={current ? 'date' : undefined}
                          className={cn(
                            dayClass,
                            current && 'bg-primary text-primary-foreground',
                            !dayObj.isCurrentMonth && 'text-subtle-foreground'
                          )}
                        >
                          {dayNum}
                        </time>
                      )
                    }
                    const reward = `+${formatWalletAmount(quotaAwarded, locale, 6)}`
                    return (
                      <HelpPopover
                        key={dateStr}
                        label={dateStr}
                        trigger={
                          <Button
                            type='button'
                            aria-current={current ? 'date' : undefined}
                            aria-description={`${t('Checked in')} · ${reward}`}
                            variant={current ? 'default' : 'ghost'}
                            className={cn(
                              dayClass,
                              !current && 'font-semibold'
                            )}
                          >
                            {dayNum}
                            {!current && (
                              <span
                                aria-hidden='true'
                                className='bg-success absolute bottom-0.5 size-1 rounded-full sm:bottom-1'
                              />
                            )}
                          </Button>
                        }
                      >
                        <div className='flex flex-wrap items-center justify-between gap-2'>
                          <span>{t('Checked in')}</span>
                          <span className='font-mono font-semibold'>
                            {reward}
                          </span>
                        </div>
                      </HelpPopover>
                    )
                  })}
                </div>

                {/* Footer hint */}
                <div className='text-muted-foreground text-2xs border-t pt-3 text-center sm:pt-4 sm:text-xs'>
                  {t('You can only check in once per day')}
                </div>

                <div className='bg-muted/30 text-muted-foreground rounded-lg border p-3 text-xs'>
                  <ul className='list-disc space-y-1 pl-5'>
                    <li>{t('Check in daily to get a random bonus')}</li>
                    <li>
                      {t('Rewards will be added directly to your balance')}
                    </li>
                    <li>{t('Do not repeat check-in; only once per day')}</li>
                  </ul>
                </div>
              </div>
            </div>
          </>
        ) : null}
      </Card>
    </>
  )
}
