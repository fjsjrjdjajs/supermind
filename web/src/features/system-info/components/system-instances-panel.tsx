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
  WarningIcon,
  CircleNotchIcon,
  ArrowsClockwiseIcon,
  HardDrivesIcon,
  TrashIcon,
} from '@phosphor-icons/react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { TimestampCell } from '@/components/activity-time-cell'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { StaticDataTable } from '@/components/data-table'
import { ErrorState } from '@/components/error-state'
import { HelpPopover } from '@/components/help-popover'
import { LongText } from '@/components/long-text'
import { Badge, type BadgeTone } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { toIntlLocale } from '@/i18n/languages'
import { formatTimestampRelative, formatTimestampToDate } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { createServerError } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

import {
  deleteStaleSystemInstance,
  deleteStaleSystemInstances,
  listSystemInstances,
} from '../api'
import { useNodeSync } from '../hooks/use-node-sync'
import {
  nodeSyncState,
  registeredSyncTopics,
  syncTopicLabel,
  type NodeSyncState,
} from '../lib/node-sync'
import type { NodeSync, SystemInstance, SystemInstanceStatus } from '../types'

const INSTANCE_POLL_INTERVAL_MS = 30_000
const INSTANCE_SKELETON_KEYS = [
  'system-instance-skeleton-1',
  'system-instance-skeleton-2',
  'system-instance-skeleton-3',
]

const STATUS_TONE: Record<SystemInstanceStatus, BadgeTone> = {
  online: 'success',
  stale: 'warning',
}

const STATUS_DOT_CLASS_NAME: Record<SystemInstanceStatus, string> = {
  online: 'bg-success',
  stale: 'bg-warning',
}

function roleLabel(instance: SystemInstance) {
  if (instance.info?.role?.is_master) return 'master'
  return 'worker'
}

function roleDescriptionKey(instance: SystemInstance) {
  if (instance.info?.role?.is_master) {
    return 'Master instances run scheduled background tasks.'
  }
  return 'Worker instances do not run master-only background tasks.'
}

function runtimeLabel(instance: SystemInstance) {
  const runtime = instance.info?.runtime
  if (!runtime?.goos && !runtime?.goarch) return '-'

  const parts: string[] = []
  if (runtime.goos || runtime.goarch) {
    parts.push([runtime.goos, runtime.goarch].filter(Boolean).join('/'))
  }
  return parts.join(' · ')
}

function getNodeName(instance: SystemInstance) {
  return instance.info?.node?.name || instance.node_name
}

function formatPercent(value?: number) {
  if (typeof value !== 'number' || Number.isNaN(value)) return '-'
  return `${new Intl.NumberFormat(undefined, {
    maximumFractionDigits: 1,
  }).format(value)}%`
}

function formatBytes(bytes?: number): string {
  if (typeof bytes !== 'number' || Number.isNaN(bytes)) return '-'
  if (bytes === 0) return '0 B'
  if (bytes < 0) return `-${formatBytes(-bytes)}`

  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const index = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    units.length - 1
  )
  const value = bytes / 1024 ** index
  return `${new Intl.NumberFormat(undefined, {
    maximumFractionDigits: index === 0 ? 0 : 1,
  }).format(value)} ${units[index]}`
}

function ringColorClass(percent: number | null) {
  if (percent === null) return 'text-subtle-foreground'
  if (percent >= 90) return 'text-destructive'
  if (percent >= 70) return 'text-warning-text'
  return 'text-success'
}

type RingProgressProps = {
  percent: number | null
  size?: number
}

function RingProgress(props: RingProgressProps) {
  const size = props.size ?? 22
  const stroke = 2.5
  const radius = (size - stroke) / 2
  const circumference = 2 * Math.PI * radius
  const offset =
    props.percent === null
      ? circumference
      : circumference - (props.percent / 100) * circumference

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className='shrink-0 -rotate-90'
      aria-hidden='true'
    >
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill='none'
        strokeWidth={stroke}
        stroke='currentColor'
        className='text-muted'
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill='none'
        strokeWidth={stroke}
        strokeLinecap='round'
        stroke='currentColor'
        strokeDasharray={circumference}
        strokeDashoffset={offset}
        className={cn(
          'transition-[stroke-dashoffset] duration-500',
          ringColorClass(props.percent)
        )}
      />
    </svg>
  )
}

type ResourceCellProps = {
  value?: number
  tooltip?: ReactNode
}

function ResourceCell(props: ResourceCellProps) {
  const { t } = useTranslation()
  const percent =
    typeof props.value === 'number' && !Number.isNaN(props.value)
      ? Math.max(0, Math.min(100, props.value))
      : null
  const content = (
    <span className='flex items-center justify-center-safe gap-2 @max-[70rem]/table:flex-col @max-[70rem]/table:gap-1 @max-[24rem]/records:gap-1'>
      <RingProgress percent={percent} />
      <span className='text-2xs font-mono tabular-nums'>
        {formatPercent(props.value)}
      </span>
    </span>
  )

  if (!props.tooltip) return content

  return (
    <HelpPopover
      label={t('Storage')}
      trigger={
        <button
          type='button'
          aria-label={`${t('Storage')}: ${formatPercent(props.value)}`}
          className='focus-ring block rounded-sm @min-[60rem]/records:w-full'
        >
          {content}
        </button>
      }
    >
      {props.tooltip}
    </HelpPopover>
  )
}

const SYNC_BADGE_TONE: Record<NodeSyncState, BadgeTone> = {
  synced: 'success',
  updating: 'neutral',
  failed: 'danger',
}

type SyncCellProps = {
  instance: SystemInstance
  sync?: NodeSync
}

/** Whether a node has loaded the latest settings, channels, plugins and so on. */
function SyncCell(props: SyncCellProps) {
  const { t } = useTranslation()
  const node = props.sync?.nodes.find(
    (item) => item.node_name === props.instance.node_name
  )
  if (
    !props.sync ||
    !node ||
    props.instance.status !== 'online' ||
    !props.instance.info?.sync
  ) {
    return <span className='text-muted-foreground text-xs'>-</span>
  }
  const stateText: Record<NodeSyncState, string> = {
    synced: t('Synced'),
    updating: t('Updating'),
    failed: t('Update failed'),
  }
  const topics = registeredSyncTopics(props.sync)
  const state = nodeSyncState(node, topics)

  return (
    <HelpPopover
      label={t('Sync status')}
      trigger={
        <button type='button' className='focus-ring flex rounded-full'>
          <Badge tone={SYNC_BADGE_TONE[state]} className='gap-1.5'>
            {state === 'updating' ? (
              <Spinner aria-hidden='true' />
            ) : (
              <span
                className={cn(
                  'size-1.5 rounded-full',
                  state === 'failed'
                    ? 'bg-destructive'
                    : STATUS_DOT_CLASS_NAME.online
                )}
                aria-hidden='true'
              />
            )}
            {stateText[state]}
          </Badge>
        </button>
      }
    >
      <ul className='space-y-1.5 text-xs'>
        {topics.map((topic) => {
          const entry = node.topics[topic]
          return (
            <li key={topic}>
              <div className='flex justify-between gap-6'>
                <span>{syncTopicLabel(topic, t)}</span>
                <span className='font-medium'>
                  {stateText[nodeSyncState(node, [topic])]}
                </span>
              </div>
              {entry?.error && (
                <div className='break-words opacity-70'>{entry.error}</div>
              )}
              {Object.entries(entry?.errors ?? {}).map(([key, message]) => (
                <div key={key} className='break-words opacity-70'>
                  {key}: {message}
                </div>
              ))}
            </li>
          )
        })}
      </ul>
    </HelpPopover>
  )
}

// A tablet record fits three metrics per line. Longer details switch to
// label-value pairs on phones, where a third of the width is too narrow.
const metricCell =
  'py-2.5 align-middle tablet-record:order-2 tablet-record:flex-[1_0_30%] tablet-record:self-start'
const detailCell = cn(
  metricCell,
  '@max-[36rem]/records:grid! @max-[36rem]/records:grid-cols-[minmax(0,1fr)_fit-content(56%)] @max-[36rem]/records:items-baseline @max-[36rem]/records:gap-2 @max-[36rem]/records:before:mb-0! @max-[36rem]/records:[&>*]:text-end'
)

type SystemInstancesTableProps = {
  instances: SystemInstance[]
  hasStaleInstances: boolean
  sync?: NodeSync
  deletingNodeName: string | null
  isDeletingInstance: boolean
  onDeleteStaleInstance: (instance: SystemInstance) => void
}

function SystemInstancesList(props: SystemInstancesTableProps) {
  const { t, i18n } = useTranslation()

  return (
    <StaticDataTable
      scrollLabel={t('Instances')}
      className='@min-[60rem]/records:@container/table'
      tableClassName='table-records'
    >
      <TableHeader>
        <TableRow className='bg-muted/40 hover:bg-muted/40'>
          <TableHead className='h-9 px-4 text-xs @min-[60rem]/records:min-w-32'>
            {t('Instances')}
          </TableHead>
          <TableHead className='h-9 w-[110px] text-xs'>{t('Status')}</TableHead>
          <TableHead className='h-9 w-[100px] text-xs'>{t('Role')}</TableHead>
          <TableHead className='h-9 w-[110px] text-xs'>
            {t('Sync status')}
          </TableHead>
          <TableHead className='h-9 w-[96px] text-xs'>{t('CPU')}</TableHead>
          <TableHead className='h-9 w-[96px] text-xs'>{t('Memory')}</TableHead>
          <TableHead className='h-9 w-[96px] text-xs'>{t('Storage')}</TableHead>
          <TableHead className='h-9 w-[140px] text-xs'>
            {t('Runtime')}
          </TableHead>
          <TableHead className='h-9 w-[170px] text-xs @min-[60rem]/records:min-w-24'>
            {t('Started')}
          </TableHead>
          <TableHead className='h-9 w-[170px] text-xs'>
            {t('Last Seen')}
          </TableHead>
          {props.hasStaleInstances && (
            <TableHead className='h-9 w-[90px] pr-4 text-right text-xs'>
              {t('Actions')}
            </TableHead>
          )}
        </TableRow>
      </TableHeader>
      <TableBody>
        {props.instances.map((instance) => {
          const shouldConfigure =
            instance.info?.node?.should_configure_manually === true
          const resources = instance.info?.resources
          const storage = resources?.storage
          const isDeletingThisInstance =
            props.isDeletingInstance &&
            props.deletingNodeName === instance.node_name
          return (
            <TableRow
              key={instance.node_name}
              className='hover:bg-muted/30 tablet-record:flex! tablet-record:flex-wrap tablet-record:items-center! tablet-record:before:order-1 tablet-record:before:basis-full tablet-record:before:border-b tablet-record:before:border-border'
            >
              <TableCell
                data-record-field='title'
                className='tablet-record:flex-1 px-4 py-2.5 align-middle'
              >
                <div className='flex min-w-0 items-center gap-2 @min-[60rem]/records:max-w-24 @min-[68rem]/records:max-w-36 @min-[84rem]/records:max-w-56'>
                  <div className='min-w-0'>
                    <div className='flex min-w-0 items-center gap-1.5'>
                      <LongText className='text-sm font-medium' lines={2}>
                        {getNodeName(instance)}
                      </LongText>
                      {shouldConfigure && (
                        <Popover>
                          <PopoverTrigger
                            className='focus-ring inline-flex shrink-0 rounded-full'
                            aria-label={t('Configure NODE_NAME')}
                          >
                            <Badge tone='warning'>
                              <WarningIcon
                                className='size-3'
                                aria-hidden='true'
                              />
                            </Badge>
                          </PopoverTrigger>
                          <PopoverContent
                            align='start'
                            className='w-[min(20rem,calc(100vw-2rem))]'
                          >
                            <PopoverHeader>
                              <PopoverTitle>
                                {t('Configure NODE_NAME')}
                              </PopoverTitle>
                              <PopoverDescription>
                                {t(
                                  'This instance is using an automatic hostname. Set NODE_NAME to a stable unique value for multi-instance management.'
                                )}
                              </PopoverDescription>
                            </PopoverHeader>
                            <div className='space-y-2 text-xs'>
                              <div>
                                <div className='mb-1 font-medium'>
                                  {t('Example')}
                                </div>
                                <code className='bg-muted text-2xs block rounded-md px-2 py-1.5 font-mono break-all'>
                                  NODE_NAME=supermind-master-1
                                </code>
                              </div>
                              <p className='text-muted-foreground'>
                                {t(
                                  'Use a different stable value for each instance, then restart the service.'
                                )}
                              </p>
                            </div>
                          </PopoverContent>
                        </Popover>
                      )}
                    </div>
                    {instance.info?.host?.hostname &&
                      instance.info.host.hostname !== getNodeName(instance) && (
                        <LongText
                          className='text-muted-foreground text-2xs font-mono'
                          contentClassName='font-mono'
                        >
                          {instance.info.host.hostname}
                        </LongText>
                      )}
                  </div>
                </div>
              </TableCell>
              <TableCell
                data-record-field='badge'
                className='py-2.5 align-middle'
              >
                <Badge tone={STATUS_TONE[instance.status]} className='gap-1.5'>
                  <span
                    className={cn(
                      'size-1.5 rounded-full',
                      STATUS_DOT_CLASS_NAME[instance.status]
                    )}
                    aria-hidden='true'
                  />
                  {t(instance.status)}
                </Badge>
              </TableCell>
              <TableCell
                data-record-field='metric'
                data-label={t('Role')}
                className='tablet-record:before:hidden! py-2.5 align-middle'
              >
                <HelpPopover
                  label={t('Node role')}
                  trigger={
                    <button
                      type='button'
                      className='focus-ring block rounded-full'
                      aria-label={t('Node role')}
                    >
                      <Badge appearance='outline'>{roleLabel(instance)}</Badge>
                    </button>
                  }
                >
                  {t(roleDescriptionKey(instance))}
                </HelpPopover>
              </TableCell>
              <TableCell
                data-record-field='title'
                data-label={t('Sync status')}
                className='tablet-record:before:hidden! py-2.5 align-middle'
              >
                <SyncCell instance={instance} sync={props.sync} />
              </TableCell>
              <TableCell
                data-label={t('CPU')}
                data-record-field='metric'
                className={metricCell}
              >
                <ResourceCell value={resources?.cpu?.usage_percent} />
              </TableCell>
              <TableCell
                data-label={t('Memory')}
                data-record-field='metric'
                className={metricCell}
              >
                <ResourceCell value={resources?.memory?.usage_percent} />
              </TableCell>
              <TableCell
                data-label={t('Storage')}
                data-record-field='metric'
                className={metricCell}
              >
                <ResourceCell
                  value={storage?.used_percent}
                  tooltip={
                    storage ? (
                      <div className='space-y-1 text-xs'>
                        <div className='grid grid-cols-[auto_1fr] gap-x-3 gap-y-1'>
                          <span className='text-muted-foreground'>
                            {t('Used')}
                          </span>
                          <span className='font-mono'>
                            {formatBytes(storage.used_bytes)}
                          </span>
                          <span className='text-muted-foreground'>
                            {t('Free')}
                          </span>
                          <span className='font-mono'>
                            {formatBytes(storage.free_bytes)}
                          </span>
                          <span className='text-muted-foreground'>
                            {t('Total')}
                          </span>
                          <span className='font-mono'>
                            {formatBytes(storage.total_bytes)}
                          </span>
                        </div>
                      </div>
                    ) : undefined
                  }
                />
              </TableCell>
              <TableCell data-label={t('Runtime')} className={detailCell}>
                <div className='truncate font-mono text-xs'>
                  {runtimeLabel(instance)}
                </div>
              </TableCell>
              <TableCell
                data-label={t('Started')}
                className={cn(detailCell, 'text-muted-foreground text-xs')}
              >
                <TimestampCell
                  timestamp={instance.started_at}
                  format='absolute'
                  justNowLabel={t('Just now')}
                  className='whitespace-normal! [&>span]:inline-block'
                />
              </TableCell>
              <TableCell
                data-label={t('Last Seen')}
                className={cn(detailCell, 'text-muted-foreground text-xs')}
                title={formatTimestampToDate(instance.last_seen_at)}
              >
                <div>
                  {formatTimestampRelative(
                    instance.last_seen_at,
                    'seconds',
                    toIntlLocale(i18n.language)
                  )}
                  <span className='text-muted-foreground block @min-[36rem]/records:hidden'>
                    {formatTimestampToDate(instance.last_seen_at)}
                  </span>
                </div>
              </TableCell>
              {props.hasStaleInstances && (
                <TableCell
                  data-record-field={
                    instance.status === 'stale' ? 'actions' : 'empty'
                  }
                  className='tablet-record:order-3 tablet-record:basis-full py-2.5 pr-4 text-right align-middle'
                >
                  {instance.status === 'stale' ? (
                    <TooltipProvider delay={100}>
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button
                              type='button'
                              variant='destructive'
                              size='icon-xs'
                              className='@max-[60rem]/records:h-9 @max-[60rem]/records:w-auto @max-[60rem]/records:px-3'
                              onClick={() =>
                                props.onDeleteStaleInstance(instance)
                              }
                              disabled={
                                props.isDeletingInstance ||
                                isDeletingThisInstance
                              }
                              aria-label={t('Delete stale instance')}
                            >
                              {isDeletingThisInstance ? (
                                <CircleNotchIcon
                                  className='size-3 animate-spin'
                                  aria-hidden='true'
                                />
                              ) : (
                                <TrashIcon
                                  className='size-3'
                                  aria-hidden='true'
                                />
                              )}
                              <span className='@min-[60rem]/records:hidden'>
                                {t('Delete stale instance')}
                              </span>
                            </Button>
                          }
                        />
                        <TooltipContent>
                          {t('Delete stale instance')}
                        </TooltipContent>
                      </Tooltip>
                    </TooltipProvider>
                  ) : (
                    <span className='text-muted-foreground text-xs'>-</span>
                  )}
                </TableCell>
              )}
            </TableRow>
          )
        })}
      </TableBody>
    </StaticDataTable>
  )
}

export function SystemInstancesPanel() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [deleteTarget, setDeleteTarget] = useState<SystemInstance | null>(null)
  const [deleteAllConfirmOpen, setDeleteAllConfirmOpen] = useState(false)
  const [deletingNodeName, setDeletingNodeName] = useState<string | null>(null)
  const instancesQuery = useQuery({
    queryKey: ['system-info', 'instances'],
    queryFn: async () => {
      const res = await listSystemInstances()
      if (!res.success || !Array.isArray(res.data)) {
        throw createServerError(res, t('We could not load instances.'))
      }
      return res.data
    },
    staleTime: 30 * 1000,
    retry: false,
    refetchInterval: INSTANCE_POLL_INTERVAL_MS,
  })
  const syncQuery = useNodeSync()

  const instances = instancesQuery.data ?? []
  const staleInstances = instances.filter(
    (instance) => instance.status === 'stale'
  )
  const hasStaleInstances = staleInstances.length > 0
  const loading = instancesQuery.isLoading
  const refreshing = instancesQuery.isFetching && !instancesQuery.isLoading

  const invalidateInstances = async () => {
    await queryClient.invalidateQueries({
      queryKey: ['system-info', 'instances'],
    })
  }

  const deleteStaleInstanceMutation = useMutation({
    mutationFn: async (nodeName: string) => {
      const res = await deleteStaleSystemInstance(nodeName)
      if (!res.success) {
        throw createServerError(res, t('Delete failed'))
      }
      return res
    },
    onMutate: (nodeName) => {
      setDeletingNodeName(nodeName)
    },
    onSuccess: async () => {
      toast.success(t('Deleted stale instance'))
      await invalidateInstances()
      setDeleteTarget(null)
    },
    onError: (error) => {
      handleServerError(error, t('Delete failed'))
      void invalidateInstances()
    },
    onSettled: () => {
      setDeletingNodeName(null)
    },
  })

  const deleteStaleInstancesMutation = useMutation({
    mutationFn: async () => {
      const res = await deleteStaleSystemInstances()
      if (!res.success) {
        throw createServerError(res, t('Delete failed'))
      }
      return res
    },
    onSuccess: async (res) => {
      toast.success(
        t('Deleted {{count}} stale instances', {
          count: res.data?.deleted_count ?? 0,
        })
      )
      await invalidateInstances()
      setDeleteAllConfirmOpen(false)
    },
    onError: (error) => {
      handleServerError(error, t('Delete failed'))
    },
  })

  const isMutatingInstance =
    deletingNodeName !== null || deleteStaleInstanceMutation.isPending

  let instancesContent: ReactNode
  if (loading) {
    instancesContent = (
      <div className='space-y-2'>
        {INSTANCE_SKELETON_KEYS.map((key) => (
          <Skeleton key={key} className='h-9 w-full rounded-md' />
        ))}
      </div>
    )
  } else if (instancesQuery.isError) {
    instancesContent = (
      <ErrorState
        title={t('We could not load instances.')}
        description={
          instancesQuery.error instanceof Error
            ? instancesQuery.error.message
            : undefined
        }
        onRetry={() => {
          void instancesQuery.refetch()
        }}
        className='min-h-[220px]'
      />
    )
  } else if (instances.length === 0) {
    instancesContent = (
      <div className='rounded-lg border border-dashed px-4 py-10 text-center'>
        <div className='bg-muted mx-auto mb-3 flex size-10 items-center justify-center rounded-lg'>
          <HardDrivesIcon
            className='text-muted-foreground size-5'
            aria-hidden='true'
          />
        </div>
        <p className='text-muted-foreground text-sm'>
          {t('No instances have reported yet.')}
        </p>
      </div>
    )
  } else {
    instancesContent = (
      <div className='@container/records'>
        <SystemInstancesList
          instances={instances}
          hasStaleInstances={hasStaleInstances}
          sync={syncQuery.data}
          deletingNodeName={deletingNodeName}
          isDeletingInstance={
            isMutatingInstance || deleteStaleInstancesMutation.isPending
          }
          onDeleteStaleInstance={setDeleteTarget}
        />
      </div>
    )
  }

  return (
    <>
      <section className='@container/instances flex flex-col gap-4'>
        <div className='flex flex-wrap items-end justify-between gap-3'>
          <div className='min-w-0 flex-1 basis-80'>
            <h2 className='text-title font-medium'>{t('Instances')}</h2>
            <p className='text-muted-foreground text-ui mt-0.5'>
              {t(
                'Nodes reporting from this deployment and their latest heartbeat.'
              )}
            </p>
          </div>
          <div className='flex max-w-full flex-wrap items-center justify-between gap-2 @max-[40rem]/instances:w-full'>
            <span className='text-muted-foreground text-xs' aria-live='polite'>
              {t('Auto-refreshing every {{seconds}}s', {
                seconds: INSTANCE_POLL_INTERVAL_MS / 1000,
              })}
            </span>
            {hasStaleInstances ? (
              <Button
                type='button'
                variant='destructive'
                size='sm'
                onClick={() => setDeleteAllConfirmOpen(true)}
                disabled={
                  isMutatingInstance || deleteStaleInstancesMutation.isPending
                }
              >
                {deleteStaleInstancesMutation.isPending ? (
                  <CircleNotchIcon
                    data-icon='inline-start'
                    className='size-3.5 animate-spin'
                    aria-hidden='true'
                  />
                ) : (
                  <TrashIcon
                    data-icon='inline-start'
                    className='size-3.5'
                    aria-hidden='true'
                  />
                )}
                {t('Delete all stale')}
              </Button>
            ) : null}
            <Button
              type='button'
              variant='outline'
              size='sm'
              onClick={() => {
                void instancesQuery.refetch()
                void syncQuery.refetch()
              }}
              disabled={instancesQuery.isFetching}
              aria-label={t('Refresh')}
            >
              <ArrowsClockwiseIcon
                data-icon='inline-start'
                className={cn('size-3.5', refreshing && 'animate-spin')}
                aria-hidden='true'
              />
              {refreshing ? t('Refreshing...') : t('Refresh')}
            </Button>
          </div>
        </div>

        <div aria-busy={instancesQuery.isFetching}>{instancesContent}</div>
      </section>

      <ConfirmDialog
        open={deleteAllConfirmOpen}
        onOpenChange={setDeleteAllConfirmOpen}
        title={t('Delete stale instances')}
        desc={t(
          'Delete {{count}} stale instance records? Online instances will not be deleted.',
          { count: staleInstances.length }
        )}
        destructive
        isLoading={deleteStaleInstancesMutation.isPending}
        confirmText={
          deleteStaleInstancesMutation.isPending
            ? t('Deleting...')
            : t('Delete')
        }
        handleConfirm={() => deleteStaleInstancesMutation.mutate()}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null)
        }}
        title={t('Delete stale instance')}
        desc={
          deleteTarget
            ? t(
                'Delete stale instance "{{name}}"? If it has reported again, it will not be deleted.',
                { name: getNodeName(deleteTarget) }
              )
            : ''
        }
        destructive
        isLoading={deleteStaleInstanceMutation.isPending}
        confirmText={
          deleteStaleInstanceMutation.isPending ? t('Deleting...') : t('Delete')
        }
        handleConfirm={() => {
          if (!deleteTarget) return
          deleteStaleInstanceMutation.mutate(deleteTarget.node_name)
        }}
      />
    </>
  )
}
