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
  CircleNotchIcon,
  DotsThreeIcon,
  ArrowsClockwiseIcon,
  TrashIcon,
  PowerIcon,
  ProhibitIcon,
} from '@phosphor-icons/react'
import {
  useMutation,
  useMutationState,
  useQueryClient,
} from '@tanstack/react-query'
import { useState, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import {
  CompactPagination,
  DataTableRowActionMenu,
  StaticDataTable,
} from '@/components/data-table'
import { Dialog } from '@/components/dialog'
import { ErrorState } from '@/components/error-state'
import { LongText } from '@/components/long-text'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useDialogRequest } from '@/hooks/use-dialog-request'
import { useMediaQuery } from '@/hooks/use-media-query'
import { useIsMobile } from '@/hooks/use-mobile'
import { toIntlLocale } from '@/i18n/languages'
import {
  ADMIN_PERMISSION_ACTIONS,
  ADMIN_PERMISSION_RESOURCES,
  hasPermission,
} from '@/lib/admin-permissions'
import { captureRequestSession } from '@/lib/api'
import { handleServerError } from '@/lib/handle-server-error'
import {
  getServerMessage,
  translateServerText,
} from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

import {
  getMultiKeyStatus,
  enableMultiKey,
  disableMultiKey,
  deleteMultiKey,
  enableAllMultiKeys,
  disableAllMultiKeys,
  deleteDisabledMultiKeys,
} from '../../api'
import {
  CHANNEL_TYPE_TASK_PLUGIN,
  MULTI_KEY_FILTER_OPTIONS,
} from '../../constants'
import {
  channelsQueryKeys,
  formatTimestamp,
  getMultiKeyStatusConfig,
  getMultiKeyConfirmMessage,
  isDestructiveAction,
} from '../../lib'
import { formatChannelBalanceSummary } from '../../lib/channel-balance'
import type {
  KeyStatus,
  MultiKeyConfirmAction,
  MultiKeyStatusResponse,
} from '../../types'
import { ChannelBalanceDetails } from '../channel-balance-details'
import { useChannels } from '../channels-provider'
import { StatisticsCard } from './multi-key-statistics-card'
import { MultiKeyTableRowActions } from './multi-key-table-row-actions'

type MultiKeyManageDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
}

type KeyUpdate = MultiKeyConfirmAction & {
  channelId: number
  session: ReturnType<typeof captureRequestSession>
}

const keyUpdateMutation = [...channelsQueryKeys.all, 'multi-key-update']

export function MultiKeyManageDialog({
  open,
  onOpenChange,
}: MultiKeyManageDialogProps) {
  const { t, i18n } = useTranslation()
  const { currentRow } = useChannels()
  const beginStatusRead = useDialogRequest(open, currentRow?.id)
  const beginKeyUpdate = useDialogRequest(open, currentRow?.id)
  const mobile = useIsMobile()
  const compact = useMediaQuery('(max-width: 1023px)')
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  // A plugin channel queries the balance of each key.
  const keyBalances =
    currentRow?.type === CHANNEL_TYPE_TASK_PLUGIN
      ? currentRow.balance_detail?.keys
      : undefined
  const queryClient = useQueryClient()
  const currentUser = useAuthStore((s) => s.auth.user)
  const canEditSensitive = hasPermission(
    currentUser,
    ADMIN_PERMISSION_RESOURCES.CHANNEL,
    ADMIN_PERMISSION_ACTIONS.SENSITIVE_WRITE
  )

  // Data state
  const [isLoading, setIsLoading] = useState(false)
  const [data, setData] = useState<MultiKeyStatusResponse['data']>()
  const [failed, setFailed] = useState(false)
  const [currentPage, setCurrentPage] = useState(1)
  const requestedView = useRef({
    page: 1,
    size: 10,
    status: null as number | null,
  })
  const pageSize = data?.page_size ?? 10
  const keys = data?.keys ?? []
  const allFilteredKeysLoaded = keys.length === data?.total
  const totalPages = data?.total_pages ?? 0
  const enabledCount = data?.enabled_count ?? 0
  const manualDisabledCount = data?.manual_disabled_count ?? 0
  const autoDisabledCount = data?.auto_disabled_count ?? 0
  // The API's total is the filtered result count. The three status
  // counters always describe the entire channel.
  const total = enabledCount + manualDisabledCount + autoDisabledCount
  let deleteDisabledReason: string | undefined
  if (!canEditSensitive) {
    deleteDisabledReason = t('No permission to perform this action')
  } else if (total <= 1) {
    deleteDisabledReason = t('Cannot delete the last key')
  }

  // UI state
  const [statusFilter, setStatusFilter] = useState<number | null>(null)
  const [confirmAction, setConfirmAction] =
    useState<MultiKeyConfirmAction | null>(null)
  const [isPerformingAction, setIsPerformingAction] = useState(false)
  // Deletion renumbers the remaining keys. A new dialog for this channel
  // must wait for the write even if its original owner has unmounted.
  const pendingChannels = useMutationState({
    filters: { mutationKey: keyUpdateMutation, status: 'pending', exact: true },
    select: (mutation) => (mutation.state.variables as KeyUpdate).channelId,
  })
  const hasPendingWrite =
    !!currentRow && pendingChannels.includes(currentRow.id)
  const { mutateAsync: updateKeys } = useMutation({
    mutationKey: keyUpdateMutation,
    networkMode: 'always',
    meta: { errorToast: false },
    mutationFn: async ({ channelId, type, keyIndex, session }: KeyUpdate) => {
      session.checkSession()
      if (type === 'enable-all') return enableAllMultiKeys(channelId)
      if (type === 'disable-all') return disableAllMultiKeys(channelId)
      if (type === 'delete-disabled') return deleteDisabledMultiKeys(channelId)
      if (keyIndex === undefined) return
      if (type === 'enable') return enableMultiKey(channelId, keyIndex)
      if (type === 'disable') return disableMultiKey(channelId, keyIndex)
      if (type === 'delete') return deleteMultiKey(channelId, keyIndex)
    },
  })
  // A confirmed action reloads the table, which can remove the button that
  // asked for it. Focus then comes back into this dialog rather than to
  // whatever opened the dialog, so the next Escape closes only this dialog.
  const confirmOpenerRef = useRef<HTMLElement | null>(null)
  const actionsTrigger = useRef<HTMLButtonElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)

  const openConfirm = (action: MultiKeyConfirmAction) => {
    const opener = document.activeElement
    confirmOpenerRef.current = opener instanceof HTMLElement ? opener : null
    setConfirmAction(action)
  }

  const getConfirmFinalFocus = () => {
    const opener = confirmOpenerRef.current
    return opener && bodyRef.current?.contains(opener)
      ? opener
      : (actionsTrigger.current ?? bodyRef.current)
  }

  const needsInitialRead = useRef(false)
  useEffect(() => {
    needsInitialRead.current = open && currentRow?.id !== undefined
    if (!needsInitialRead.current) return
    setCurrentPage(1)
    setStatusFilter(null)
    setData(undefined)
    setFailed(false)
    setConfirmAction(null)
    setIsPerformingAction(false)
    setIsLoading(true)
  }, [open, currentRow?.id])

  useEffect(() => {
    // Writes started in this dialog already refresh its current filter and page.
    if (!needsInitialRead.current || hasPendingWrite) return
    needsInitialRead.current = false
    void loadKeyStatus(1, 10, null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, currentRow?.id, hasPendingWrite])

  const loadKeyStatus = async (
    page: number = currentPage,
    size: number = pageSize,
    status: number | null = statusFilter
  ) => {
    if (!currentRow) return

    const isCurrent = beginStatusRead()
    const view = { page, size, status }
    requestedView.current = view
    setIsLoading(true)
    setFailed(false)
    try {
      const response = await getMultiKeyStatus(
        currentRow.id,
        page,
        size,
        status === null ? undefined : status
      )

      if (!isCurrent()) return
      if (response.success && response.data) {
        setData(response.data)
        view.page = response.data.page || 1
        setCurrentPage(view.page)
        return
      }
      setData(undefined)
      setFailed(true)
    } catch {
      if (!isCurrent()) return
      setData(undefined)
      setFailed(true)
    } finally {
      if (isCurrent()) setIsLoading(false)
    }
  }

  const handleStatusFilterChange = (value: string) => {
    const newFilter = value === 'all' ? null : Number.parseInt(value)
    setStatusFilter(newFilter)
    setCurrentPage(1)
    loadKeyStatus(1, pageSize, newFilter)
  }

  const handlePageChange = (newPage: number) => {
    setCurrentPage(newPage)
    loadKeyStatus(newPage, pageSize)
  }

  const performAction = async () => {
    if (
      !confirmAction ||
      !currentRow ||
      isPerformingAction ||
      isLoading ||
      !data
    ) {
      return
    }
    if (
      (confirmAction.type === 'delete' && deleteDisabledReason) ||
      (confirmAction.type === 'delete-disabled' && !canEditSensitive)
    ) {
      setConfirmAction(null)
      return
    }

    const isCurrent = beginKeyUpdate()
    const originalView = requestedView.current
    let reload = false
    setIsPerformingAction(true)
    try {
      const session = captureRequestSession()
      const response = await updateKeys({
        ...confirmAction,
        channelId: currentRow.id,
        session,
      })
      session.checkSession()

      if (response?.success) {
        toast.success(getServerMessage(response) || t('Operation successful'))
        queryClient.invalidateQueries({ queryKey: channelsQueryKeys.lists() })
        // A plugin channel's edit drawer lists the same lines beside this dialog.
        queryClient.invalidateQueries({
          queryKey: channelsQueryKeys.pluginCredentials(currentRow.id),
        })

        reload = true
      } else if (isCurrent()) {
        handleServerError(response, t('Operation failed'))
      }
    } catch (error: unknown) {
      if (isCurrent()) handleServerError(error, t('Operation failed'))
    } finally {
      if (isCurrent()) {
        setIsPerformingAction(false)
        setConfirmAction(null)
        if (reload) {
          // Escape can return to the table while the write is pending.
          const view = requestedView.current
          const resetPage =
            confirmAction.keyIndex === undefined && view === originalView
          void loadKeyStatus(resetPage ? 1 : view.page, view.size, view.status)
        }
      }
    }
  }

  const renderStatusBadge = (status: number) => {
    const config = getMultiKeyStatusConfig(status)
    return (
      <StatusBadge
        label={t(config.label)}
        variant={config.variant}
        showDot
        copyable={false}
      />
    )
  }

  const formatKeyTimestamp = (timestamp?: number) => {
    if (!timestamp) return '-'
    return formatTimestamp(timestamp)
  }

  if (!currentRow) return null

  const bulkActions = [
    {
      type: 'enable-all',
      label: t('Enable All'),
      icon: PowerIcon,
      available: manualDisabledCount + autoDisabledCount > 0,
    },
    {
      type: 'disable-all',
      label: t('Disable All'),
      icon: ProhibitIcon,
      available: enabledCount > 0,
    },
    {
      type: 'delete-disabled',
      label: t('Delete Auto-Disabled'),
      icon: TrashIcon,
      available: autoDisabledCount > 0,
    },
  ] as const
  const visibleActions = bulkActions.filter((action) => action.available)
  const mode = currentRow.channel_info?.multi_key_mode

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={onOpenChange}
        title={mobile ? t('Manage Keys') : t('Multi-Key Management')}
        description={
          <span className='flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1'>
            <span className='min-w-0 wrap-anywhere'>{currentRow.name}</span>
            {mode && (
              <StatusBadge
                label={mode === 'random' ? t('Random') : t('Polling')}
                variant='neutral'
                copyable={false}
              />
            )}
          </span>
        }
        contentClassName='flex max-h-[min(90dvh,var(--dialog-available-height))] flex-col sm:max-w-[min(64rem,calc(100%-2rem))]'
        titleClassName='pe-6'
        bodyClassName='space-y-4'
      >
        <div
          ref={bodyRef}
          className='flex min-h-0 min-w-0 flex-1 flex-col gap-3'
        >
          {/* Statistics */}
          {data && (
            <div className='grid shrink-0 divide-y rounded-md border sm:grid-cols-3 sm:divide-x sm:divide-y-0'>
              <StatisticsCard
                label={t('Enabled')}
                count={enabledCount}
                total={total}
              />
              <StatisticsCard
                label={t('Manual Disabled')}
                count={manualDisabledCount}
                total={total}
              />
              <StatisticsCard
                label={t('Auto Disabled')}
                count={autoDisabledCount}
                total={total}
              />
            </div>
          )}

          {/* Toolbar */}
          <div className='flex min-w-0 shrink-0 items-center justify-between gap-2'>
            <Select
              disabled={isLoading && !data}
              items={MULTI_KEY_FILTER_OPTIONS.map((option) => ({
                value: option.value,
                label: t(option.label),
              }))}
              value={statusFilter === null ? 'all' : statusFilter.toString()}
              onValueChange={(v) => v !== null && handleStatusFilterChange(v)}
            >
              <SelectTrigger
                className='min-w-0 flex-1 lg:max-w-56'
                aria-label={t('Status')}
              >
                <SelectValue placeholder={t('All Status')} />
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                <SelectGroup>
                  {MULTI_KEY_FILTER_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {t(option.label)}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>

            <div className='flex shrink-0 items-center gap-2'>
              <Button
                variant='outline'
                size='icon-sm'
                aria-label={t('Refresh')}
                onClick={() => loadKeyStatus()}
                disabled={isLoading || isPerformingAction}
              >
                {isLoading ? (
                  <CircleNotchIcon className='size-4 animate-spin' />
                ) : (
                  <ArrowsClockwiseIcon className='size-4' />
                )}
              </Button>
              {compact && visibleActions.length > 0 && (
                <DataTableRowActionMenu
                  ariaLabel={t('Actions')}
                  trigger={
                    <Button
                      ref={actionsTrigger}
                      variant='outline'
                      size='icon-sm'
                      disabled={isLoading || isPerformingAction}
                    >
                      <DotsThreeIcon />
                    </Button>
                  }
                  contentClassName='w-72 max-w-[calc(100vw-2rem)]'
                >
                  {visibleActions.map(({ type, label, icon: Icon }) => (
                    <DropdownMenuItem
                      key={type}
                      variant={
                        type === 'enable-all' ? 'default' : 'destructive'
                      }
                      disabled={type === 'delete-disabled' && !canEditSensitive}
                      onClick={() => openConfirm({ type })}
                      className='whitespace-normal'
                    >
                      <Icon />
                      {label}
                    </DropdownMenuItem>
                  ))}
                </DataTableRowActionMenu>
              )}
              {!compact &&
                visibleActions.map(({ type, label, icon: Icon }) => (
                  <Button
                    key={type}
                    variant={type === 'enable-all' ? 'default' : 'destructive'}
                    size='sm'
                    onClick={() => openConfirm({ type })}
                    disabled={
                      isLoading ||
                      isPerformingAction ||
                      (type === 'delete-disabled' && !canEditSensitive)
                    }
                  >
                    <Icon data-icon='inline-start' />
                    {label}
                  </Button>
                ))}
            </div>
          </div>
          {!canEditSensitive && (
            <p className='text-muted-foreground text-xs'>
              {t('No permission to perform this action')}
            </p>
          )}

          {/* Table */}
          <div
            aria-busy={isLoading}
            className='min-h-0 flex-1 overflow-auto rounded-md border'
          >
            {isLoading && !data && (
              <div className='flex items-center justify-center py-12'>
                <CircleNotchIcon className='text-muted-foreground size-8 animate-spin' />
              </div>
            )}
            {failed && (
              <ErrorState
                className='min-h-40'
                title={t('Failed to load key status')}
                onRetry={() => loadKeyStatus()}
              />
            )}
            {data && keys.length === 0 && (
              <div className='text-muted-foreground py-12 text-center'>
                {t('No keys found')}
              </div>
            )}
            {keys.length > 0 && (
              <StaticDataTable
                className='@container/records rounded-none border-0'
                data={keys}
                getRowKey={(key) => key.index}
                columns={[
                  {
                    id: 'index',
                    mobileHalf: true,
                    header: t('Index'),
                    className: 'w-20',
                    cellClassName:
                      'font-mono text-sm @max-[36rem]/records:col-span-2! tablet-record:col-span-1!',
                    cell: (key) => `#${key.index + 1}`,
                  },
                  {
                    id: 'status',
                    mobileHalf: true,
                    header: t('Status'),
                    className: 'w-32',
                    cellClassName:
                      '@max-[36rem]/records:col-span-4! tablet-record:col-span-2!',
                    cell: (key) => renderStatusBadge(key.status),
                  },
                  ...(keyBalances
                    ? [
                        {
                          id: 'balance',
                          header: t('Balance'),
                          hasContent: (key: KeyStatus) =>
                            !allFilteredKeysLoaded ||
                            !!keyBalances[String(key.index)],
                          className: 'w-48',
                          cellClassName: 'text-sm',
                          cell: (key: KeyStatus) => {
                            const result = keyBalances[String(key.index)]
                            if (!result) return '-'
                            // Wraps, so the key actions stay in view.
                            return (
                              <div className='max-w-56 space-y-0.5 whitespace-normal'>
                                <div className='font-medium'>
                                  {/* A key has no USD balance of its own. */}
                                  {formatChannelBalanceSummary(
                                    result,
                                    Number.NaN,
                                    { locale }
                                  )}
                                </div>
                                <ChannelBalanceDetails
                                  result={result}
                                  className='text-muted-foreground'
                                />
                              </div>
                            )
                          },
                        },
                      ]
                    : []),
                  {
                    id: 'reason',
                    header: t('Disabled Reason'),
                    hasContent: (key) =>
                      !allFilteredKeysLoaded || Boolean(key.reason?.trim()),
                    className: 'min-w-[200px]',
                    cellClassName: (key) =>
                      key.reason
                        ? 'max-w-xs text-sm tablet-record:col-span-3!'
                        : '@max-[60rem]/records:hidden!',
                    cell: (key) => {
                      if (!key.reason) return '-'
                      const reason = translateServerText(t, key.reason)
                      return mobile ? (
                        reason
                      ) : (
                        <LongText lines={2} contentClassName='wrap-anywhere'>
                          {reason}
                        </LongText>
                      )
                    },
                  },
                  {
                    id: 'disabled-time',
                    header: t('Disabled Time'),
                    hasContent: (key) =>
                      !allFilteredKeysLoaded || Boolean(key.disabled_time),
                    className: 'w-44',
                    cellClassName: (key) =>
                      key.disabled_time
                        ? 'text-muted-foreground text-sm tablet-record:col-span-3!'
                        : 'text-muted-foreground text-sm @max-[60rem]/records:hidden!',
                    cell: (key) => formatKeyTimestamp(key.disabled_time),
                  },
                  {
                    id: 'actions',
                    header: t('Actions'),
                    className: 'text-right',
                    cellClassName:
                      'tablet-record:col-[4/-1]! tablet-record:row-start-1 tablet-record:self-center!',
                    cell: (key) => (
                      <fieldset disabled={isLoading || isPerformingAction}>
                        <MultiKeyTableRowActions
                          keyIndex={key.index}
                          status={key.status}
                          deleteDisabledReason={deleteDisabledReason}
                          onAction={openConfirm}
                        />
                      </fieldset>
                    ),
                  },
                ]}
              />
            )}
          </div>

          {/* Pagination */}
          {totalPages > 1 && (
            <CompactPagination
              totalRows={data?.total}
              pageIndex={(data?.page || currentPage) - 1}
              totalPages={totalPages}
              canPrevious={!isLoading && currentPage > 1}
              canNext={!isLoading && currentPage < totalPages}
              onPageChange={(index) => handlePageChange(index + 1)}
            />
          )}
        </div>
      </Dialog>

      {/* Confirmation Dialog */}
      <ConfirmDialog
        open={confirmAction !== null}
        onOpenChange={(open) => !open && setConfirmAction(null)}
        title={t('Confirm Action')}
        desc={t(getMultiKeyConfirmMessage(confirmAction))}
        destructive={isDestructiveAction(confirmAction)}
        isLoading={isPerformingAction}
        handleConfirm={performAction}
        finalFocus={getConfirmFinalFocus}
      />
    </>
  )
}
