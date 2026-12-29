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
import { CaretRightIcon } from '@phosphor-icons/react'
import { flexRender, type Cell } from '@tanstack/react-table'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { Dialog } from '@/components/dialog'
import { GroupBadge } from '@/components/group-badge'
import { StatusBadge, type StatusVariant } from '@/components/status-badge'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { toIntlLocale } from '@/i18n/languages'
import { getUserAvatarFallback, getUserAvatarStyle } from '@/lib/avatar'
import dayjs from '@/lib/dayjs'
import { formatTimestampToDate } from '@/lib/format'
import { getGroupLabel } from '@/lib/group-options'
import { cn } from '@/lib/utils'

import { SOURCE_ICONS } from '../constants'
import type { UsageLog } from '../data/schema'
import { formatModelName, getLogSource, parseLogOther } from '../lib/format'
import {
  getLogTypeConfig,
  isDisplayableLogType,
  isTimingLogType,
} from '../lib/utils'
import { LogTokensSummary } from './log-summary-cells'
import { ModelBadge, ResponseModelDetails } from './model-badge'
import { StreamTpsCell, TimingMetricsCell } from './timing-metrics-cell'
import { useUsageLogsContext } from './usage-logs-provider'

type FieldName = 'model' | 'user' | 'channel' | 'token' | 'group' | 'time'
type LogField = {
  label: string
  value: string
  copyValue?: string
  visible: boolean
  sensitive?: boolean
}

/** Mobile summaries use tappable fields; desktop tooltip cells cannot reveal full text on touch. */
export function CommonLogMobileCard<TData>(props: {
  log: UsageLog
  cells: Map<string, Cell<TData, unknown>>
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const context = useUsageLogsContext()
  const [selectedField, setSelectedField] = useState<FieldName | null>(null)
  const log = props.log
  const other = parseLogOther(log.other)
  const source = getLogSource(log, t, other)
  const displayable = isDisplayableLogType(log.type)
  const timing = isTimingLogType(log.type)
  const model = formatModelName(log)
  const config = getLogTypeConfig(log.type)
  const group = log.group || other?.group || ''
  // Admins see the API key inside the user column; others have their own.
  const hasKeyColumn = props.cells.has('token_name') || props.cells.has('user')
  const groupRatio =
    other?.user_group_ratio != null && other.user_group_ratio !== -1
      ? other.user_group_ratio
      : other?.group_ratio
  const fields: Record<FieldName, LogField> = {
    model: {
      label: t('Model'),
      value: model.name,
      visible: displayable && props.cells.has('model_name') && !!model.name,
    },
    time: {
      label: t('Time'),
      value: formatTimestampToDate(log.created_at),
      visible: props.cells.has('created_at'),
    },
    user: {
      label: t('User'),
      value: log.username,
      visible: props.cells.has('user') && !!log.username,
      sensitive: true,
    },
    channel: {
      label: t('Channel'),
      value: [log.channel_name, `#${log.channel}`].filter(Boolean).join(' '),
      visible: displayable && log.channel > 0 && props.cells.has('channel'),
      sensitive: true,
    },
    token: {
      label:
        source.kind === 'key' || !context.sensitiveVisible
          ? t('API key')
          : t('Source'),
      value: source.name,
      copyValue: log.token_name,
      visible: displayable && hasKeyColumn && !!log.token_name,
      sensitive: true,
    },
    group: {
      label: t('Group'),
      value: getGroupLabel(group, t),
      copyValue: group,
      visible: displayable && hasKeyColumn && !!group,
      sensitive: true,
    },
  }
  const selected = selectedField ? fields[selectedField] : undefined
  const copyForFilter = selectedField === 'token' && source.kind !== 'key'
  const activeField =
    selected?.visible && (!selected.sensitive || context.sensitiveVisible)
      ? selected
      : undefined
  const metadata: FieldName[] = ['user', 'channel', 'token', 'group']
  const visibleMetadata = metadata.filter((id) => fields[id].visible)
  const costCell = displayable ? props.cells.get('quota') : undefined
  const contentCell = props.cells.get('content')
  const channelCell = props.cells.get('channel')
  return (
    <div className='text-ui @container/record flex min-w-0 flex-col gap-1.5'>
      {(fields.model.visible || costCell) && (
        <div className='flex min-w-0 flex-wrap items-start gap-x-3 gap-y-2'>
          {fields.model.visible && (
            <div className='min-w-0 flex-[1_1_10rem]'>
              <ModelBadge
                modelName={model.name}
                actualModel={model.actualModel}
                responseModel={model.responseModel}
                wrapText
                onInspect={() => setSelectedField('model')}
              />
            </div>
          )}
          {costCell && (
            <div className='ml-auto max-w-full min-w-0 self-center [overflow-wrap:anywhere] [&_.inline-flex]:h-auto [&_.inline-flex]:min-h-6 [&_.inline-flex]:max-w-full [&_.inline-flex]:flex-wrap [&_[data-slot=log-tokens]]:hidden'>
              {flexRender(
                costCell.column.columnDef.cell,
                costCell.getContext()
              )}
            </div>
          )}
        </div>
      )}
      <div
        className='flex min-w-0 flex-col gap-1 empty:hidden'
        data-slot='log-time-and-timing'
      >
        {fields.time.visible && (
          <div className='flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1'>
            <StatusBadge
              label={t(config.label)}
              variant={config.color as StatusVariant}
              copyable={false}
              showDot
              className='h-auto min-h-6 gap-1.5 px-2 py-0.5 text-xs'
            />
            <Button
              variant='ghost'
              aria-label={`${t('Time')}: ${fields.time.value}`}
              aria-haspopup='dialog'
              onClick={() => setSelectedField('time')}
              className='text-muted-foreground ms-auto h-auto min-h-7 max-w-full border-0 px-0 py-0 font-mono text-xs font-normal whitespace-normal tabular-nums'
            >
              {dayjs.unix(log.created_at).format('MM-DD HH:mm:ss')}
            </Button>
          </div>
        )}
        {timing && props.cells.has('use_time') && (
          <div
            className={cn(
              'flex min-w-0 wrap-anywhere',
              log.is_stream
                ? 'flex-col gap-1'
                : 'flex-wrap items-center justify-between gap-2'
            )}
          >
            <StreamTpsCell
              compact
              className='min-h-5 min-w-0 justify-between'
              isStream={log.is_stream}
              isTask={other?.is_task === true}
              isSyncTask={other?.task_sync === true}
              tokensPerSecond={
                log.use_time > 0 && log.completion_tokens > 0
                  ? log.completion_tokens / log.use_time
                  : null
              }
              streamStatus={other?.stream_status}
            />
            <TimingMetricsCell
              useTimeSec={log.use_time}
              completionTokens={log.completion_tokens}
              frtMs={other?.frt}
              isStream={log.is_stream}
              indicator='dot'
              alignValues
              className={log.is_stream ? undefined : 'ms-auto'}
            />
          </div>
        )}
      </div>
      {visibleMetadata.length > 0 && (
        <div
          className={cn(
            'grid min-w-0 gap-x-2 gap-y-1.5 border-t pt-2',
            visibleMetadata.length === 2 && 'grid-cols-2',
            visibleMetadata.length === 3 &&
              'grid-cols-[minmax(5.125rem,0.8fr)_minmax(0,1.15fr)_minmax(0,1fr)] gap-x-1',
            visibleMetadata.length === 4 &&
              'grid-cols-2 @min-[34rem]/record:grid-cols-4'
          )}
        >
          {visibleMetadata.map((id) => {
            const field = fields[id]
            let fieldContent = (
              <span className='line-clamp-2 min-w-0 wrap-anywhere whitespace-normal'>
                {field.value}
              </span>
            )
            if (id === 'group') {
              fieldContent = (
                <GroupBadge
                  group={group}
                  type='text'
                  className='h-auto min-h-5 max-w-full text-xs [&>span]:line-clamp-2 [&>span]:wrap-anywhere [&>span]:whitespace-normal'
                />
              )
            } else if (id === 'token') {
              fieldContent = (
                <StatusBadge
                  label={field.value}
                  copyable={false}
                  icon={SOURCE_ICONS[source.kind]}
                  className={cn(
                    'text-foreground h-auto min-h-6 max-w-full px-1.5 py-0.5 text-xs',
                    source.kind === 'key' && 'font-mono',
                    visibleMetadata.length === 3 &&
                      '@max-[20.5rem]/record:[&>svg]:hidden'
                  )}
                >
                  <span className='line-clamp-2 min-w-0 wrap-anywhere whitespace-normal'>
                    {field.value}
                  </span>
                </StatusBadge>
              )
            }
            return (
              <div
                key={id}
                className={cn(
                  'flex min-w-0 items-center gap-x-2',
                  visibleMetadata.length === 1 && 'justify-between',
                  visibleMetadata.length > 1 && 'flex-col'
                )}
              >
                <span className='text-muted-foreground shrink-0 text-xs wrap-anywhere'>
                  {field.label}
                </span>
                {context.sensitiveVisible ? (
                  <Button
                    variant='ghost'
                    aria-label={`${field.label}: ${field.value}`}
                    aria-haspopup='dialog'
                    onClick={() => setSelectedField(id)}
                    className={cn(
                      'text-foreground h-auto min-h-7 max-w-full min-w-0 flex-1 shrink gap-1.5 border-0 px-0 py-0.5 text-center text-xs font-medium',
                      visibleMetadata.length === 1 && 'justify-end text-end'
                    )}
                  >
                    {id === 'user' && (
                      <Avatar className='ring-border/60 size-5 shrink-0 ring-1'>
                        <AvatarFallback
                          className='text-2xs font-semibold'
                          style={getUserAvatarStyle(log.username)}
                        >
                          {getUserAvatarFallback(log.username)}
                        </AvatarFallback>
                      </Avatar>
                    )}
                    {fieldContent}
                  </Button>
                ) : (
                  <span className='flex min-h-7 min-w-0 items-center'>
                    ••••
                  </span>
                )}
              </div>
            )
          })}
          {context.sensitiveVisible &&
            groupRatio != null &&
            groupRatio !== 1 &&
            Number.isFinite(groupRatio) &&
            hasKeyColumn && (
              <div className='col-span-full flex min-h-7 items-center justify-between gap-2 text-xs wrap-anywhere'>
                <span className='text-muted-foreground'>
                  {t('Group Ratio')}
                </span>
                <span className='tabular-nums'>{groupRatio}×</span>
              </div>
            )}
        </div>
      )}
      {costCell && (
        <LogTokensSummary
          log={log}
          other={other}
          locale={locale}
          layout='card'
        />
      )}
      {contentCell && context.sensitiveVisible && (
        <div className='[&_button]:text-ui relative flex min-w-0 items-center border-t pt-1 [&_button]:min-h-8 [&_button]:w-full [&_button]:max-w-full [&_button]:justify-start [&_button]:pr-5 [&_button]:text-start [&_button>span]:line-clamp-2 [&_button>span]:[overflow-wrap:anywhere] [&_button>span]:whitespace-normal'>
          {flexRender(
            contentCell.column.columnDef.cell,
            contentCell.getContext()
          )}
          <CaretRightIcon
            aria-hidden='true'
            className='text-muted-foreground pointer-events-none absolute right-0 size-4'
          />
        </div>
      )}
      <Dialog
        open={!!activeField}
        onOpenChange={(open) => {
          if (!open) setSelectedField(null)
        }}
        title={activeField?.label ?? t('Details')}
        contentClassName='max-sm:top-auto max-sm:bottom-0 max-sm:max-h-[85dvh] max-sm:max-w-full max-sm:translate-y-0 max-sm:rounded-b-none max-sm:rounded-t-2xl max-sm:pb-[max(1rem,env(safe-area-inset-bottom))] [&_[data-slot=dialog-close]]:size-11'
        footer={
          activeField && (
            <CopyButton
              value={activeField.copyValue ?? activeField.value}
              aria-label={copyForFilter ? t('Copy filter value') : undefined}
              variant='default'
              size='default'
              className='min-h-11 w-full'
            >
              {copyForFilter ? t('Copy filter value') : t('Copy')}
            </CopyButton>
          )
        }
      >
        {activeField && (
          <div className='space-y-4'>
            <p className='bg-muted rounded-lg p-4 text-base [overflow-wrap:anywhere] whitespace-pre-wrap'>
              {activeField.value}
            </p>
            {copyForFilter && (
              <div className='space-y-1'>
                <p className='text-muted-foreground text-xs'>
                  {t('Exact API key name')}
                </p>
                <code className='text-sm wrap-anywhere'>
                  {activeField.copyValue}
                </code>
              </div>
            )}
            {selectedField === 'model' && model.responseModel && (
              <ResponseModelDetails observation={model.responseModel} />
            )}
            {selectedField === 'model' &&
              !model.responseModel &&
              model.actualModel && (
                <div className='space-y-2'>
                  <p className='text-muted-foreground'>{t('Actual Model')}</p>
                  <p className='text-base [overflow-wrap:anywhere]'>
                    {model.actualModel}
                  </p>
                  <CopyButton value={model.actualModel} />
                </div>
              )}
            {selectedField === 'channel' && channelCell && (
              <div>
                {flexRender(
                  channelCell.column.columnDef.cell,
                  channelCell.getContext()
                )}
              </div>
            )}
            {selectedField === 'user' && (
              <Button
                variant='outline'
                className='min-h-11'
                onClick={() => {
                  setSelectedField(null)
                  context.setSelectedUserId(log.user_id)
                  context.setUserInfoDialogOpen(true)
                }}
              >
                {t('User Information')}
              </Button>
            )}
          </div>
        )}
      </Dialog>
    </div>
  )
}
