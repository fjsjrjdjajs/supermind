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

import { StaticDataTable } from '@/components/data-table'
import { LongText } from '@/components/long-text'
import { Badge, type BadgeTone } from '@/components/ui/badge'
import { Progress } from '@/components/ui/progress'
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import type {
  SystemTask,
  SystemTaskStatus,
} from '@/features/system-settings/types'
import { toIntlLocale } from '@/i18n/languages'
import {
  formatNumber,
  formatTimestampRelative,
  formatTimestampToDate,
} from '@/lib/format'
import { cn } from '@/lib/utils'

import { SYSTEM_TASK_TYPE_LABEL } from '../constants'

const STATUS_TONE: Record<SystemTaskStatus, BadgeTone> = {
  pending: 'warning',
  running: 'info',
  succeeded: 'success',
  failed: 'danger',
}

const STATUS_DOT_CLASS_NAME: Record<SystemTaskStatus, string> = {
  pending: 'bg-warning',
  running: 'bg-info',
  succeeded: 'bg-success',
  failed: 'bg-destructive',
}

const PROGRESS_BAR_CLASS_NAME: Record<SystemTaskStatus, string> = {
  pending: '[&_[data-slot=progress-indicator]]:bg-warning',
  running: '[&_[data-slot=progress-indicator]]:bg-info',
  succeeded: '[&_[data-slot=progress-indicator]]:bg-success',
  failed: '[&_[data-slot=progress-indicator]]:bg-destructive',
}

const TYPE_DISPLAY_ID: Record<string, string> = {
  midjourney_poll: 'drawing_task_poll',
}

function getProgress(task: SystemTask): number | null {
  const progress = (task.state as { progress?: unknown } | undefined)?.progress
  if (typeof progress !== 'number' || Number.isNaN(progress)) return null
  return Math.min(100, Math.max(0, progress))
}

type SystemTasksTableProps = {
  tasks: SystemTask[]
  total: number | undefined
}

export function SystemTasksTable(props: SystemTasksTableProps) {
  const { t, i18n } = useTranslation()
  const partial = props.total !== props.tasks.length
  const hasExecutor =
    partial || props.tasks.some((task) => task.locked_by?.trim())
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const details = props.tasks.map((task) => {
    if (task.error || task.type !== 'model_performance_test' || !task.result) {
      return task.error
    }
    const { succeeded, failed, unmeasured, skipped } = task.result
    if (
      typeof succeeded !== 'number' ||
      typeof failed !== 'number' ||
      typeof unmeasured !== 'number' ||
      typeof skipped !== 'number'
    ) {
      return undefined
    }
    return t(
      'Passed: {{passed}} · Failed: {{failed}} · No measurement: {{unmeasured}} · Skipped: {{skipped}}',
      {
        passed: formatNumber(succeeded, locale),
        failed: formatNumber(failed, locale),
        unmeasured: formatNumber(unmeasured, locale),
        skipped: formatNumber(skipped, locale),
      }
    )
  })
  const hasDetails = details.some(Boolean)

  return (
    <StaticDataTable
      scrollLabel={t('System Tasks')}
      className='@container/table'
      tableClassName='table-records table-fixed'
    >
      <TableHeader>
        <TableRow className='bg-muted/40 hover:bg-muted/40'>
          <TableHead className='h-9 w-[23%] text-xs'>{t('Type')}</TableHead>
          <TableHead className='h-9 w-[14%] text-xs @max-[56rem]/table:w-30'>
            {t('Status')}
          </TableHead>
          <TableHead className='h-9 w-[17%] text-xs'>{t('Progress')}</TableHead>
          {hasExecutor && (
            <TableHead className='h-9 text-xs'>{t('Executor')}</TableHead>
          )}
          <TableHead className='h-9 w-[15%] text-xs'>{t('Updated')}</TableHead>
          {hasDetails && (
            <TableHead className='h-9 text-xs'>{t('Detail')}</TableHead>
          )}
        </TableRow>
      </TableHeader>
      <TableBody>
        {props.tasks.map((task, index) => {
          const detail = details[index]
          const progress = getProgress(task)
          return (
            <TableRow key={task.task_id} className='hover:bg-muted/30'>
              <TableCell
                data-record-field='title'
                className='py-3 align-middle wrap-anywhere whitespace-normal'
              >
                <div className='space-y-0.5'>
                  <div className='font-medium'>
                    {t(SYSTEM_TASK_TYPE_LABEL[task.type] ?? task.type)}
                  </div>
                  <div className='text-muted-foreground text-2xs font-mono'>
                    {TYPE_DISPLAY_ID[task.type] ?? task.type}
                  </div>
                </div>
              </TableCell>
              <TableCell
                data-record-field='badge'
                className='py-3 align-middle'
              >
                <Badge
                  tone={STATUS_TONE[task.status]}
                  className='h-auto min-h-5 max-w-full gap-1.5 wrap-anywhere whitespace-normal'
                >
                  <span
                    className={cn(
                      'size-1.5 shrink-0 rounded-full',
                      STATUS_DOT_CLASS_NAME[task.status]
                    )}
                    aria-hidden='true'
                  />
                  {t(task.status)}
                </Badge>
              </TableCell>
              <TableCell
                data-label={t('Progress')}
                className='py-3 align-middle'
              >
                <div className='landscape-phone:max-w-none! flex items-center gap-2 md:max-w-38'>
                  <Progress
                    value={progress ?? 0}
                    className={cn(
                      'min-w-0 flex-1',
                      PROGRESS_BAR_CLASS_NAME[task.status]
                    )}
                  />
                  <span className='text-muted-foreground w-10 text-right text-xs tabular-nums'>
                    {progress === null ? '-' : `${progress}%`}
                  </span>
                </div>
              </TableCell>
              {hasExecutor && (
                <TableCell
                  data-half
                  data-label={t('Executor')}
                  className='text-muted-foreground py-3 align-middle font-mono text-xs wrap-anywhere whitespace-normal'
                >
                  <LongText lines={2} contentClassName='font-mono'>
                    {task.locked_by?.trim() || '-'}
                  </LongText>
                </TableCell>
              )}
              <TableCell
                data-half={hasExecutor || undefined}
                data-label={t('Updated')}
                className='text-muted-foreground py-3 align-middle text-xs whitespace-normal'
                title={formatTimestampToDate(task.updated_at)}
              >
                {formatTimestampRelative(task.updated_at, 'seconds', locale)}
                <span className='text-muted-foreground landscape-phone:block! block md:hidden'>
                  {formatTimestampToDate(task.updated_at)}
                </span>
              </TableCell>
              {hasDetails && (
                <TableCell
                  data-record-field={detail ? undefined : 'empty'}
                  data-label={t('Detail')}
                  className={cn(
                    'py-3 align-middle text-xs',
                    task.error ? 'text-destructive' : 'text-muted-foreground'
                  )}
                >
                  <LongText lines={2} contentClassName='whitespace-pre-wrap'>
                    {detail || '-'}
                  </LongText>
                </TableCell>
              )}
            </TableRow>
          )
        })}
      </TableBody>
    </StaticDataTable>
  )
}
