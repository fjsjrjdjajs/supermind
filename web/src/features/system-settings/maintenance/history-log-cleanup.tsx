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
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { DateTimePicker } from '@/components/datetime-picker'
import { Alert, AlertDescription } from '@/components/ui/alert'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { formatTimestampToDate } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { createServerError } from '@/lib/server-error-message'

import {
  getCurrentLogCleanupTask,
  getSystemTask,
  startLogCleanupTask,
} from '../api'
import type { LogCleanupTask } from '../types'

const HOURS_IN_DAY = 24

const getDateHoursAgo = (hours: number) => {
  const date = new Date()
  date.setHours(date.getHours() - hours)
  return date
}

const getDateDaysAgo = (days: number) => getDateHoursAgo(days * HOURS_IN_DAY)

const quickSelectOptions = [
  {
    label: '24 hours ago',
    getValue: () => getDateHoursAgo(24),
  },
  {
    label: '7 days ago',
    getValue: () => getDateDaysAgo(7),
  },
  {
    label: '30 days ago',
    getValue: () => getDateDaysAgo(30),
  },
]

function isActiveLogCleanupTask(task: LogCleanupTask | null) {
  return task?.status === 'pending' || task?.status === 'running'
}

/**
 * The history log module of the log maintenance page. It deletes the logs
 * created before a chosen time as a background task and shows its progress.
 */
export function HistoryLogCleanup() {
  const { t } = useTranslation()
  const titleId = useId()
  const [purgeDate, setPurgeDate] = useState<Date | undefined>(() =>
    getDateDaysAgo(30)
  )
  const [isStartingLogCleanup, setIsStartingLogCleanup] = useState(false)
  const [logCleanupTask, setLogCleanupTask] = useState<LogCleanupTask | null>(
    null
  )
  const [showConfirmDialog, setShowConfirmDialog] = useState(false)
  const [conflictingTask, setConflictingTask] = useState<string | null>(null)
  // Each task's outcome is announced once, even when its polling restarts.
  const notifiedLogCleanupTaskIdRef = useRef<string | null>(null)

  useEffect(() => {
    let cancelled = false

    async function fetchCurrentLogCleanupTask() {
      try {
        const res = await getCurrentLogCleanupTask()
        if (!cancelled && res.success && res.data) {
          // A task confirmed while this lookup was in flight takes precedence.
          setLogCleanupTask((current) => current ?? res.data ?? null)
        }
      } catch {
        /* ignore */
      }
    }

    fetchCurrentLogCleanupTask()

    return () => {
      cancelled = true
    }
  }, [])

  const purgeTimestamp = useMemo(() => {
    if (!purgeDate) return null
    return Math.floor(purgeDate.getTime() / 1000)
  }, [purgeDate])

  const formattedPurgeDate = useMemo(() => {
    if (!purgeDate) return ''
    return formatTimestampToDate(purgeDate.getTime(), 'milliseconds')
  }, [purgeDate])

  const logCleanupActive = isActiveLogCleanupTask(logCleanupTask)
  const logCleanupState = logCleanupTask?.state
  const logCleanupProgress = Math.min(
    100,
    Math.max(0, logCleanupState?.progress ?? 0)
  )
  const logCleanupProcessed = logCleanupState?.processed ?? 0
  const logCleanupTotal = logCleanupState?.total ?? 0
  const logCleanupTaskId = logCleanupTask?.task_id
  const actualCutoff = logCleanupTask?.payload?.target_timestamp

  useEffect(() => {
    if (!logCleanupTaskId || !logCleanupActive) return

    let stopped = false
    let requestInFlight = false
    const interval = window.setInterval(async () => {
      // A slow response must not overlap the next tick: two replies that both
      // report the finished task would each announce it.
      if (requestInFlight) return
      requestInFlight = true
      try {
        const res = await getSystemTask(logCleanupTaskId)
        if (stopped || !res.success || !res.data) return

        setLogCleanupTask(res.data)
        if (isActiveLogCleanupTask(res.data)) return

        stopped = true
        window.clearInterval(interval)
        if (notifiedLogCleanupTaskIdRef.current === logCleanupTaskId) return
        notifiedLogCleanupTaskIdRef.current = logCleanupTaskId

        if (res.data.status === 'succeeded') {
          const count =
            res.data.result?.deleted_count ?? res.data.state?.processed ?? 0
          toast.success(
            count > 0
              ? t('{{count}} log entries removed.', { count })
              : t('No log entries matched the selected time.')
          )
        } else if (res.data.status === 'failed') {
          handleServerError(res.data, t('Failed to clean logs'))
        }
      } catch {
        /* keep polling */
      } finally {
        requestInFlight = false
      }
    }, 1000)

    return () => {
      stopped = true
      window.clearInterval(interval)
    }
  }, [logCleanupActive, logCleanupTaskId, t])

  const handleRequestCleanLogs = () => {
    if (!purgeTimestamp) {
      toast.error(t('Select a timestamp before clearing logs.'))
      return
    }

    setShowConfirmDialog(true)
  }

  const handleCleanLogs = async () => {
    if (!purgeTimestamp) {
      toast.error(t('Select a timestamp before clearing logs.'))
      return
    }

    setIsStartingLogCleanup(true)
    try {
      const res = await startLogCleanupTask(purgeTimestamp)
      if (!res.success) {
        throw createServerError(res, t('Failed to clean logs'))
      }
      if (!res.data) {
        throw new Error(t('Failed to clean logs'))
      }
      setLogCleanupTask(res.data)
      setShowConfirmDialog(false)
      // The server returns the active task if another administrator got there first.
      const cutoff = res.data.payload?.target_timestamp
      if (cutoff != null && cutoff !== purgeTimestamp) {
        setConflictingTask(res.data.task_id)
        return
      }
      setConflictingTask(null)
      toast.success(t('Log cleanup task started.'))
    } catch (error) {
      const message =
        error instanceof Error ? error.message : t('Failed to clean logs')
      handleServerError(error, message)
    } finally {
      setIsStartingLogCleanup(false)
    }
  }

  return (
    <div
      role='group'
      aria-labelledby={titleId}
      className='@container/cleanup flex min-w-0 flex-col gap-4'
    >
      <div>
        <h2 id={titleId} className='text-ui font-semibold'>
          {t('Clean history logs')}
        </h2>
        <p className='text-muted-foreground mt-1 text-xs'>
          {t('Remove all log entries created before the selected timestamp.')}
        </p>
      </div>
      <div className='grid min-w-0 items-center gap-3 @min-[60rem]/cleanup:grid-cols-[minmax(24rem,1fr)_auto]'>
        <DateTimePicker value={purgeDate} onChange={setPurgeDate} />
        <div className='grid grid-cols-2 gap-2 @min-[35rem]/cleanup:grid-cols-4 @min-[60rem]/cleanup:flex @max-[35rem]/cleanup:[&>button]:h-auto @max-[35rem]/cleanup:[&>button]:min-h-9 @max-[35rem]/cleanup:[&>button]:whitespace-normal'>
          {quickSelectOptions.map((option) => (
            <Button
              key={option.label}
              type='button'
              variant='outline'
              onClick={() => setPurgeDate(option.getValue())}
            >
              {t(option.label)}
            </Button>
          ))}
          <Button
            type='button'
            variant='destructive'
            onClick={handleRequestCleanLogs}
            disabled={!purgeDate || isStartingLogCleanup || logCleanupActive}
          >
            {isStartingLogCleanup || logCleanupActive
              ? t('Cleaning...')
              : t('Clean logs')}
          </Button>
        </div>
      </div>
      {logCleanupTask && (
        <div className='rounded-md border p-3'>
          <div className='mb-2 flex items-center justify-between gap-3 text-sm'>
            <span className='font-medium'>{t('Log cleanup progress')}</span>
            <span className='text-muted-foreground tabular-nums'>
              {logCleanupProgress}%
            </span>
          </div>
          {actualCutoff != null && (
            <p className='text-muted-foreground mb-2 text-xs'>
              {t('Log entries before {{date}}.', {
                date: formatTimestampToDate(actualCutoff),
              })}
            </p>
          )}
          {conflictingTask === logCleanupTaskId && (
            <Alert tone='warning' className='mb-3'>
              <AlertDescription>
                {t(
                  'Another cleanup was already in progress. No new cleanup was started.'
                )}
              </AlertDescription>
            </Alert>
          )}
          <Progress value={logCleanupProgress} />
          <div className='text-muted-foreground mt-2 text-xs'>
            {t('{{processed}} of {{total}} log entries processed.', {
              processed: logCleanupProcessed,
              total: logCleanupTotal,
            })}
          </div>
          {logCleanupTask.status === 'failed' && logCleanupTask.error && (
            <div className='text-destructive mt-2 text-xs'>
              {logCleanupTask.error}
            </div>
          )}
        </div>
      )}

      <AlertDialog open={showConfirmDialog} onOpenChange={setShowConfirmDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('Confirm log cleanup')}</AlertDialogTitle>
            <AlertDialogDescription>
              {formattedPurgeDate
                ? t(
                    'This will permanently remove all log entries created before {{date}}.',
                    { date: formattedPurgeDate }
                  )
                : t(
                    'This will permanently remove log entries before the selected timestamp.'
                  )}{' '}
              {t('This action cannot be undone.')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isStartingLogCleanup}>
              {t('Cancel')}
            </AlertDialogCancel>
            <AlertDialogAction
              variant='destructive'
              onClick={handleCleanLogs}
              disabled={isStartingLogCleanup}
            >
              {isStartingLogCleanup ? t('Cleaning...') : t('Delete logs')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
