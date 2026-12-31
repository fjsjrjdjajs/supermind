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
  CaretDownIcon,
  CaretRightIcon,
  ListNumbersIcon,
  ShuffleIcon,
  SlidersHorizontalIcon,
} from '@phosphor-icons/react'
/* eslint-disable react-refresh/only-export-components */
import {
  useMutation,
  useMutationState,
  useQueryClient,
} from '@tanstack/react-query'
import type { CellContext, ColumnDef } from '@tanstack/react-table'
import { useContext, useState, useMemo, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  BadgeListCell,
  TruncatedCell,
  DataTableSelectAllCheckbox,
} from '@/components/data-table'
import { GroupBadge } from '@/components/group-badge'
import { ProviderBadge } from '@/components/provider-badge'
import { RecordNumber } from '@/components/record-number'
import { StatusBadge, type StatusBadgeProps } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { toIntlLocale } from '@/i18n/languages'
import { captureRequestSession } from '@/lib/api'
import { formatQuotaWithCurrency, getCurrencyLabel } from '@/lib/currency'
import {
  formatNumber,
  formatTimestampRelative,
  formatTimestampToDate,
  formatWalletAmount,
  quotaUnitsToDollars,
} from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import {
  createServerError,
  translateServerText,
} from '@/lib/server-error-message'
import { truncateText } from '@/lib/utils'

import { getCodexUsage, updateChannel, updateChannelBalance } from '../api'
import {
  CHANNEL_STATUS,
  CHANNEL_STATUS_CONFIG,
  ERROR_MESSAGES,
  CHANNEL_TYPE_TASK_PLUGIN,
  CHANNEL_TYPE_VLLM,
  CHANNEL_TYPE_SGLANG,
} from '../constants'
import {
  useChannelBalanceQueryable,
  useChannelModelFetchable,
} from '../hooks/use-task-plugin-option'
import {
  formatResponseTime,
  getBalanceVariant,
  getChannelTypeIcon,
  getChannelTypeLabel,
  getResponseTimeConfig,
  isMultiKeyChannel,
  parseModelsList,
  parseGroupsList,
  parseChannelSettings,
  channelsQueryKeys,
  createChannelFieldUpdateScheduler,
  isTagAggregateRow,
  type TagRow,
} from '../lib'
import {
  formatChannelBalanceSummary,
  getChannelBalanceUsedPercent,
} from '../lib/channel-balance'
import { parseUpstreamUpdateMeta } from '../lib/upstream-update-utils'
import type { Channel } from '../types'
import { ChannelBalanceDetails } from './channel-balance-details'
import { ChannelRowActionsLayoutContext } from './channel-row-actions-context'
import { TaskPluginChannelBadge } from './channel-type-badge'
import { useChannelFieldDraft, useChannels } from './channels-provider'
import { DataTableRowActions } from './data-table-row-actions'
import { DataTableTagRowActions } from './data-table-tag-row-actions'
import { BalanceQueryDialog } from './dialogs/balance-query-dialog'
import {
  CodexUsageDialog,
  type CodexUsageDialogData,
} from './dialogs/codex-usage-dialog'
import { NumericSpinnerInput, TagNumberInput } from './numeric-spinner-input'

/**
 * Upstream update tags (+N / -N) shown on channel name for model-fetchable channels
 */
function UpstreamUpdateTags({ channel }: { channel: Channel }) {
  const { t, i18n } = useTranslation()
  const { upstream, setCurrentRow } = useChannels()
  const modelFetchable = useChannelModelFetchable(channel)
  if (!modelFetchable) {
    return null
  }

  const meta = parseUpstreamUpdateMeta(channel.settings)
  if (!meta.enabled) {
    return null
  }

  const addCount = meta.pendingAddModels.length
  const removeCount = meta.pendingRemoveModels.length
  if (addCount === 0 && removeCount === 0) {
    return null
  }

  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  return (
    <div className='flex items-center gap-0.5'>
      {(['add', 'remove'] as const).map((action) => {
        const adding = action === 'add'
        const count = adding ? addCount : removeCount
        if (!count) return null
        const label = adding
          ? t('New Models ({{count}})', { count })
          : t('Removed Models ({{count}})', { count })
        return (
          <Button
            key={action}
            type='button'
            size='xs'
            variant='ghost'
            className='min-w-6 border-0 p-0'
            aria-label={label}
            aria-haspopup='dialog'
            title={label}
            onClick={(event) => {
              event.stopPropagation()
              setCurrentRow(channel)
              upstream.openModal(
                channel,
                meta.pendingAddModels,
                meta.pendingRemoveModels,
                action
              )
            }}
          >
            <StatusBadge
              label={(adding ? '+' : '-') + formatNumber(count, locale)}
              variant={adding ? 'success' : 'danger'}
              size='sm'
              copyable={false}
              title={label}
            />
          </Button>
        )
      })}
    </div>
  )
}

function RoutingFieldCell({
  channel,
  field,
}: {
  channel: Channel
  field: 'priority' | 'weight'
}) {
  const min = field === 'priority' ? Number.MIN_SAFE_INTEGER : 0
  if (isTagAggregateRow(channel)) {
    return (
      <TagNumberInput
        tag={channel.tag || ''}
        field={field}
        min={min}
        value={channel[field]}
      />
    )
  }
  return (
    <ChannelFieldCell
      key={channel.id}
      channelId={channel.id}
      value={channel[field]}
      field={field}
      min={min}
    />
  )
}

function ChannelFieldCell({
  channelId,
  value,
  field,
  min,
}: {
  channelId: number
  value: number | null | undefined
  field: 'priority' | 'weight'
  min: number
}) {
  const { setSaved } = useChannelFieldDraft()
  const queryClient = useQueryClient()
  const { t } = useTranslation()
  type Edit = {
    next: number
    session: ReturnType<typeof captureRequestSession>
  }
  const [pending, setPending] = useState<Edit | null>(null)
  // A resize swaps a row for a card. Its replacement should continue from
  // the last submitted value even while the old instance is unmounted.
  const mutationKey = [...channelsQueryKeys.detail(channelId), field]
  const inFlight = useMutationState({
    filters: { mutationKey, status: 'pending', exact: true },
    select: (mutation) => (mutation.state.variables as Edit).next,
  })

  // A second edit can outlive the debounce or the cell itself. Serialize
  // writes for the channel and keep the latest edit visible during refetch.
  const { mutate } = useMutation({
    mutationKey,
    scope: { id: `channel-fields-${channelId}` },
    networkMode: 'always',
    mutationFn: async ({ next, session }: Edit) => {
      session.checkSession()
      const response = await updateChannel(channelId, { [field]: next })
      session.checkSession()
      if (!response.success) throw createServerError(response)
    },
    onSuccess: (_, { next }) => {
      setSaved({
        row: channelId,
        field,
        value: next,
        message:
          field === 'priority'
            ? t('Priority updated to {{value}}', { value: next })
            : t('Weight updated to {{value}}', { value: next }),
      })
    },
    onError: (error) =>
      handleServerError(error, t(ERROR_MESSAGES.UPDATE_FAILED)),
    onSettled: async (_, error, edit) => {
      if (edit.session.signal.aborted) return
      if (error) setPending((current) => (current === edit ? null : current))
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: channelsQueryKeys.detail(channelId),
        }),
        queryClient.invalidateQueries({ queryKey: channelsQueryKeys.lists() }),
      ])
      setPending((current) => (current === edit ? null : current))
    },
  })
  const fieldUpdateScheduler = useMemo(
    () => createChannelFieldUpdateScheduler<Edit>(mutate),
    [mutate]
  )
  useEffect(() => () => fieldUpdateScheduler.flush(), [fieldUpdateScheduler])

  return (
    <NumericSpinnerInput
      row={channelId}
      field={field}
      value={pending?.next ?? inFlight.at(-1) ?? value ?? 0}
      onChange={(next) => {
        const edit = { next, session: captureRequestSession() }
        setPending(edit)
        fieldUpdateScheduler.schedule(edit)
      }}
      onCommit={fieldUpdateScheduler.flush}
      min={min}
    />
  )
}

/**
 * Inline balance/used values longer than this switch to locale-aware compact
 * notation (e.g. "$280K"); the precise value stays available in the tooltip.
 */
const MAX_INLINE_BALANCE_CHARS = 8
const SENSITIVE_MASK = '••••'

/**
 * Balance cell component with click to update
 */
export function BalanceCell({ channel }: { channel: Channel }) {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const { sensitiveVisible, setCurrentRow, setOpen } = useChannels()
  const isTagRow = isTagAggregateRow(channel)
  const layout = useContext(ChannelRowActionsLayoutContext)
  const balance = channel.balance || 0
  const usedQuota = channel.used_quota || 0
  const balanceQueryable = useChannelBalanceQueryable(channel)
  const detail = channel.balance_detail
  const usedPercent = getChannelBalanceUsedPercent(detail?.windows)
  const ownCurrency =
    detail?.amount != null &&
    Boolean(detail.currency?.trim()) &&
    detail.currency?.trim().toUpperCase() !== 'USD'
  const [isUpdating, setIsUpdating] = useState(false)
  const [rawBalanceResponse, setRawBalanceResponse] = useState<string | null>(
    null
  )
  const [codexUsageOpen, setCodexUsageOpen] = useState(false)
  const [codexUsageResponse, setCodexUsageResponse] =
    useState<CodexUsageDialogData | null>(null)
  const currencyLabel = getCurrencyLabel()
  const tokenSuffix = currencyLabel === 'Tokens' ? ' Tokens' : ''
  const withSuffix = (value: string) =>
    tokenSuffix && value !== '-' ? `${value}${tokenSuffix}` : value

  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const balanceFormatOptions = {
    digitsLarge: 2,
    abbreviate: false,
    locale,
  } as const
  const usedAmount = Math.abs(quotaUnitsToDollars(usedQuota))
  const usedFull = withSuffix(
    usedAmount < 1
      ? formatWalletAmount(usedQuota, locale, 6)
      : formatQuotaWithCurrency(usedQuota, balanceFormatOptions)
  )
  const usedDisplay =
    usedAmount >= 1000 && usedFull.length > MAX_INLINE_BALANCE_CHARS
      ? withSuffix(
          formatQuotaWithCurrency(usedQuota, {
            compact: true,
            locale,
          })
        )
      : usedFull
  const upstreamSummary =
    detail?.unlimited ||
    ownCurrency ||
    (detail?.amount == null && usedPercent !== null)
  const remaining = (compact: boolean) => {
    if (!balanceQueryable) return '-'
    const label = formatChannelBalanceSummary(
      upstreamSummary ? detail : null,
      balance,
      { ...balanceFormatOptions, compact }
    )
    return upstreamSummary ? label : withSuffix(label)
  }
  const remainingFull = remaining(false)
  const remainingDisplay =
    remainingFull.length > MAX_INLINE_BALANCE_CHARS
      ? remaining(true)
      : remainingFull
  const usedLabel = `${t('Used:')} ${usedFull}`
  const remainingLabel = `${t('Remaining:')} ${remainingFull}`
  const maskedUsedLabel = `${t('Used:')} ${SENSITIVE_MASK}`
  const maskedRemainingLabel = `${t('Remaining:')} ${SENSITIVE_MASK}`

  // The card has its own field label. In a table the header also mentions
  // the remaining balance, so identify which amount the tag provides.
  if (isTagRow) {
    const amount = sensitiveVisible ? usedDisplay : SENSITIVE_MASK
    return (
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger
            render={
              <StatusBadge
                label={layout === 'card' ? amount : `${t('Used:')} ${amount}`}
                variant='neutral'
                size='sm'
                copyable={false}
                showDot={false}
                className='cursor-help in-data-[record-field=balance]:h-auto in-data-[record-field=balance]:min-h-5'
              />
            }
          />
          <TooltipContent>
            <p>{sensitiveVisible ? usedLabel : maskedUsedLabel}</p>
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
    )
  }

  // Regular channel row: show used and remaining with click to update
  const variant = getBalanceVariant(balance)
  const isInferenceChannel =
    channel.type === CHANNEL_TYPE_VLLM || channel.type === CHANNEL_TYPE_SGLANG
  const inferenceStatusLabel =
    channel.type === CHANNEL_TYPE_SGLANG ? t('SGLang status') : t('vLLM status')

  const handleClickUpdate = async () => {
    if (isInferenceChannel) {
      setCurrentRow(channel)
      setOpen('inference-status')
      return
    }
    if (isUpdating) {
      return
    }

    setIsUpdating(true)
    if (channel.type === 57) {
      try {
        const res = await getCodexUsage(channel.id)
        if (!res.success) {
          throw createServerError(res, t('Failed to fetch usage'))
        }
        setCodexUsageResponse(res)
        setCodexUsageOpen(true)
      } catch (error) {
        handleServerError(error, t('Failed to fetch usage'))
      } finally {
        setIsUpdating(false)
      }
      return
    }

    try {
      const response = await updateChannelBalance(channel.id)
      if (response.success && response.balance !== undefined) {
        toast.success(
          t('Balance updated: {{balance}}', {
            balance: formatChannelBalanceSummary(
              response.balance_detail,
              response.balance,
              balanceFormatOptions
            ),
          })
        )
        void queryClient.invalidateQueries({
          queryKey: channelsQueryKeys.lists(),
        })
      } else if (response.success && response.raw_response !== undefined) {
        setCurrentRow(channel)
        setRawBalanceResponse(response.raw_response)
      } else {
        handleServerError(response, t('Failed to update balance'))
      }
    } catch (error: unknown) {
      handleServerError(error, t('Failed to update balance'))
    } finally {
      setIsUpdating(false)
    }
  }
  const isCodexAccount = channel.type === 57 && balanceQueryable
  let remainingBadgeLabel = sensitiveVisible ? remainingDisplay : SENSITIVE_MASK
  if (sensitiveVisible && isUpdating) {
    remainingBadgeLabel = t('Updating...')
  } else if (sensitiveVisible && isCodexAccount) {
    remainingBadgeLabel = t('Account')
  } else if (sensitiveVisible && isInferenceChannel) {
    remainingBadgeLabel = inferenceStatusLabel
  }
  let remainingTooltipLabel = remainingLabel
  if (!sensitiveVisible) {
    remainingTooltipLabel = maskedRemainingLabel
  } else if (isCodexAccount) {
    remainingTooltipLabel = t('Click to view Codex usage')
  } else if (
    !balanceQueryable &&
    isMultiKeyChannel(channel) &&
    !isInferenceChannel &&
    channel.type !== CHANNEL_TYPE_TASK_PLUGIN
  ) {
    remainingTooltipLabel = t(
      'Multi-key channels do not support balance queries'
    )
  } else if (isInferenceChannel) {
    remainingTooltipLabel = inferenceStatusLabel
  }
  let remainingBadgeVariant: StatusBadgeProps['variant'] = variant
  if (channel.type === 57 || isInferenceChannel) {
    remainingBadgeVariant = 'info'
  } else if (isUpdating || !balanceQueryable) {
    remainingBadgeVariant = 'neutral'
  } else if (detail?.unlimited) {
    remainingBadgeVariant = 'success'
  } else if (detail?.amount == null && usedPercent !== null) {
    remainingBadgeVariant = 'success'
    if (usedPercent >= 70) remainingBadgeVariant = 'warning'
    if (usedPercent >= 90) remainingBadgeVariant = 'danger'
  }
  const opensDialog = isInferenceChannel || isCodexAccount
  const interactive = opensDialog || balanceQueryable
  const remainingBadge = (
    <StatusBadge
      label={remainingBadgeLabel}
      variant={remainingBadgeVariant}
      icon={sensitiveVisible && detail?.error ? WarningIcon : undefined}
      size='sm'
      copyable={false}
      showDot={false}
      className={interactive ? 'cursor-pointer' : 'cursor-help'}
      title=''
    />
  )
  const balanceQueryHint = interactive && !opensDialog

  return (
    <TooltipProvider>
      <div className='-ml-1.5 flex flex-wrap items-center gap-1'>
        <Tooltip>
          <TooltipTrigger
            render={
              <StatusBadge
                label={sensitiveVisible ? usedDisplay : SENSITIVE_MASK}
                variant='neutral'
                size='sm'
                copyable={false}
                showDot={false}
                className='cursor-help'
              />
            }
          />
          <TooltipContent>
            <p>{sensitiveVisible ? usedLabel : maskedUsedLabel}</p>
          </TooltipContent>
        </Tooltip>
        {/* Loading plugin capabilities can replace a passive span with a
            button. Bind the tooltip's hover listeners to the new element. */}
        <Tooltip key={interactive ? 'action' : 'value'}>
          <TooltipTrigger
            render={
              interactive ? (
                <Button
                  type='button'
                  variant='ghost'
                  size='sm'
                  className='h-auto max-w-full min-w-0 rounded-sm border-0 p-0'
                  aria-label={
                    sensitiveVisible && isCodexAccount
                      ? t('Account Info')
                      : undefined
                  }
                  aria-haspopup={opensDialog ? 'dialog' : undefined}
                  aria-busy={isUpdating || undefined}
                  aria-disabled={isUpdating || undefined}
                  onClick={handleClickUpdate}
                >
                  {remainingBadge}
                </Button>
              ) : (
                remainingBadge
              )
            }
          />
          <TooltipContent className='flex-col items-start'>
            <p>{remainingTooltipLabel}</p>
            {sensitiveVisible && balanceQueryHint && (
              <ChannelBalanceDetails
                result={detail}
                updatedTime={channel.balance_updated_time}
              />
            )}
            {balanceQueryHint && <p>{t('Click to update balance')}</p>}
          </TooltipContent>
        </Tooltip>
      </div>

      <CodexUsageDialog
        open={codexUsageOpen}
        onOpenChange={setCodexUsageOpen}
        channelName={channel.name}
        channelId={channel.id}
        channelDisplayName={sensitiveVisible ? undefined : SENSITIVE_MASK}
        channelDisplayId={sensitiveVisible ? undefined : SENSITIVE_MASK}
        response={codexUsageResponse}
        onRefresh={async () => {
          if (isUpdating) {
            return
          }
          setIsUpdating(true)
          try {
            const res = await getCodexUsage(channel.id)
            if (!res.success) {
              throw createServerError(res, t('Failed to fetch usage'))
            }
            setCodexUsageResponse(res)
          } catch (error) {
            handleServerError(error, t('Failed to fetch usage'))
          } finally {
            setIsUpdating(false)
          }
        }}
        isRefreshing={isUpdating}
      />
      {rawBalanceResponse !== null && (
        <BalanceQueryDialog
          initialRawResponse={rawBalanceResponse}
          open
          onOpenChange={(open) => {
            if (!open) {
              setRawBalanceResponse(null)
            }
          }}
        />
      )}
    </TooltipProvider>
  )
}

function channelRowNumber(
  { row, table }: CellContext<Channel, unknown>,
  offset: number,
  paginatedTags: boolean
): number | string {
  let number = offset + row.index + 1
  const tag = row.getParentRow()
  if (!tag) return number
  // Browsing pages tags, while search pages up to 100 channels.
  if (paginatedTags) return `${offset + tag.index + 1}.${row.index + 1}`
  for (const group of table.getCoreRowModel().rows) {
    if (group.id === tag.id) break
    number += group.subRows.length
  }
  return number
}

export function useChannelsColumns(
  options: {
    enableSelection?: boolean
    offset?: number
    paginatedTags?: boolean
  } = {}
): ColumnDef<Channel>[] {
  const { t, i18n } = useTranslation()
  const { sensitiveVisible } = useChannels()
  const { offset = 0, paginatedTags = false } = options
  const enableSelection = options.enableSelection ?? true
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  // The column definitions only depend on the translation function, the active
  // locale, and sensitive-data visibility. Memoizing keeps the array (and every
  // cell renderer reference) stable across unrelated re-renders, so react-table
  // does not invalidate the whole row model on each parent render.
  return useMemo<ColumnDef<Channel>[]>(
    () => [
      // Checkbox column
      ...(enableSelection
        ? [
            {
              id: 'select',
              header: ({ table }) => (
                <DataTableSelectAllCheckbox table={table} />
              ),
              cell: ({ row }) => {
                const isTagRow = isTagAggregateRow(row.original)

                // Don't show checkbox for tag rows
                if (isTagRow) {
                  return null
                }

                return (
                  <Checkbox
                    checked={row.getIsSelected()}
                    onCheckedChange={(value) => row.toggleSelected(!!value)}
                    aria-label={t('Select row')}
                  />
                )
              },
              enableSorting: false,
              enableHiding: false,
              enableResizing: false,
              size: 40,
            } satisfies ColumnDef<Channel>,
          ]
        : []),

      // ID column
      {
        accessorKey: 'id',
        header: t('No.'),
        meta: {
          mobileHidden: true,
          rowDetailsLabel: (cell) => {
            if (isTagAggregateRow(cell.row.original)) {
              return [t('Details'), cell.row.original.tag]
                .filter(Boolean)
                .join(' · ')
            }
            return t('Details for row {{number}}', {
              number: channelRowNumber(cell, offset, paginatedTags),
            })
          },
        },
        cell: (cell) => {
          const { row } = cell
          if (isTagAggregateRow(row.original)) return null
          return (
            <RecordNumber
              number={channelRowNumber(cell, offset, paginatedTags)}
              id={sensitiveVisible ? row.original.id : undefined}
            />
          )
        },
        size: 56,
      },
      // Name column
      {
        accessorKey: 'name',
        header: t('Name'),
        meta: { mobileTitle: true },
        cell: ({ row }) => {
          const isTagRow = isTagAggregateRow(row.original)
          const name = row.getValue('name') as string
          const channel = row.original

          // Tag row with expand/collapse
          if (isTagRow) {
            const tag = (row.original as TagRow).tag || name
            const childrenCount = (row.original as TagRow).children?.length || 0

            return (
              <div className='flex max-w-full min-w-0 items-center gap-2'>
                <Button
                  variant='ghost'
                  size='sm'
                  aria-label={tag}
                  aria-expanded={row.getIsExpanded()}
                  className='size-6 p-0'
                  onClick={row.getToggleExpandedHandler()}
                >
                  {row.getIsExpanded() ? (
                    <CaretDownIcon className='size-4' />
                  ) : (
                    <CaretRightIcon className='size-4' />
                  )}
                </Button>
                <div className='flex min-w-0 items-center gap-1.5 in-data-[record-field=name]:flex-wrap in-data-[slot=data-table-card]:flex-wrap'>
                  <TruncatedCell
                    className='max-w-48 font-semibold in-data-[record-field=name]:max-w-full in-data-[slot=data-table-card]:max-w-full'
                    contentClassName='in-data-[slot=data-table-card]:line-clamp-2 in-data-[slot=data-table-card]:wrap-anywhere in-data-[slot=data-table-card]:whitespace-normal'
                  >
                    {tag}
                  </TruncatedCell>
                  <StatusBadge
                    label={t('Channels ({{count}})', { count: childrenCount })}
                    variant='blue'
                    size='sm'
                    copyable={false}
                  />
                </div>
              </div>
            )
          }

          // Regular channel row
          const settings = parseChannelSettings(channel.setting)
          const isPassThrough = settings.pass_through_body_enabled === true
          const hasParamOverride = Boolean(channel.param_override?.trim())

          return (
            <div className='flex max-w-full min-w-0 items-center gap-2 @max-[23.75rem]/channel:flex-[1_1_12rem]'>
              <div className='flex max-w-full min-w-0 flex-col gap-1 in-data-[slot=data-table-card]:w-full'>
                <div className='flex max-w-full min-w-0 items-center gap-1.5 in-data-[record-field=name]:flex-wrap in-data-[slot=data-table-card]:flex-wrap'>
                  {/* A card has room for the name on two lines; the
                    table row keeps it on one. */}
                  <TruncatedCell
                    className='max-w-full font-medium in-data-[record-field=name]:basis-full in-data-[slot=data-table-card]:grow in-data-[slot=data-table-card]:basis-32'
                    contentClassName='in-data-[slot=data-table-card]:line-clamp-2 in-data-[slot=data-table-card]:break-words in-data-[slot=data-table-card]:whitespace-normal'
                  >
                    {sensitiveVisible ? name : SENSITIVE_MASK}
                  </TruncatedCell>
                  <div className='contents max-w-full flex-wrap items-center gap-1.5 empty:hidden in-data-[record-field=name]:flex in-data-[slot=data-table-card]:flex'>
                    {isPassThrough && (
                      <TooltipProvider delay={100}>
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <WarningIcon className='text-warning-text size-3.5 flex-shrink-0' />
                            }
                          />
                          <TooltipContent side='top'>
                            {t(
                              'Request body pass-through is enabled. The request body will be sent directly to the upstream without any conversion.'
                            )}
                          </TooltipContent>
                        </Tooltip>
                      </TooltipProvider>
                    )}
                    {hasParamOverride && (
                      <TooltipProvider delay={100}>
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <SlidersHorizontalIcon className='text-info size-3.5 flex-shrink-0' />
                            }
                          />
                          <TooltipContent side='top'>
                            {t('Override request parameters')}
                          </TooltipContent>
                        </Tooltip>
                      </TooltipProvider>
                    )}
                    <UpstreamUpdateTags channel={channel} />
                  </div>
                </div>
                {channel.remark && (
                  <TooltipProvider delay={200}>
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <span className='text-muted-foreground text-xs' />
                        }
                      >
                        {truncateText(channel.remark, 40)}
                      </TooltipTrigger>
                      <TooltipContent side='bottom' className='max-w-xs'>
                        {channel.remark}
                      </TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                )}
              </div>
            </div>
          )
        },
        size: 180,
        minSize: 140,
      },

      // Type column
      {
        accessorKey: 'type',
        header: t('Connection type'),
        meta: { detailPriority: 7 },
        cell: ({ row }) => {
          const isTagRow = isTagAggregateRow(row.original)

          if (isTagRow) {
            return (
              <StatusBadge
                label={t('Tag Aggregate')}
                variant='blue'
                size='sm'
                copyable={false}
              />
            )
          }

          const type = row.getValue('type') as number
          const typeNameKey = getChannelTypeLabel(type)
          const typeName = t(typeNameKey)
          const iconName = getChannelTypeIcon(type)
          const channel = row.original as Channel
          const isMultiKey = isMultiKeyChannel(channel)
          const multiKeyMode = channel.channel_info?.multi_key_mode ?? 'random'
          const MultiKeyModeIcon =
            multiKeyMode === 'random' ? ShuffleIcon : ListNumbersIcon
          const multiKeyTooltip =
            multiKeyMode === 'random'
              ? t('Multi-key: Random rotation')
              : t('Multi-key: Polling rotation')

          return (
            <div className='flex max-w-full min-w-0 items-center gap-2 overflow-hidden'>
              {isMultiKey && (
                <TooltipProvider delay={100}>
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <span className='border-border bg-muted inline-flex size-5 shrink-0 items-center justify-center rounded-md border' />
                      }
                    >
                      <MultiKeyModeIcon className='size-3' />
                    </TooltipTrigger>
                    <TooltipContent side='top'>
                      {multiKeyTooltip}
                    </TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              )}
              {type === CHANNEL_TYPE_TASK_PLUGIN ? (
                <TaskPluginChannelBadge
                  pluginKey={
                    parseChannelSettings(channel.setting)?.task_plugin_key
                  }
                />
              ) : (
                <TooltipProvider delay={300}>
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <div className='max-w-full min-w-0 overflow-hidden' />
                      }
                    >
                      <ProviderBadge
                        iconKey={`${iconName}.Color`}
                        iconSize={18}
                        label={typeName}
                        colorText={false}
                        copyable={false}
                        showDot={false}
                        className='max-w-full min-w-0 overflow-hidden'
                      />
                    </TooltipTrigger>
                    <TooltipContent side='top'>{typeName}</TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              )}
            </div>
          )
        },
        filterFn: (row, id, value) => {
          if (!value || value.length === 0 || value.includes('all')) {
            return true
          }
          return value.includes(String(row.getValue(id)))
        },
        size: 120,
        enableSorting: false,
      },

      // Status column
      {
        accessorKey: 'status',
        header: t('Status'),
        meta: { mobileBadge: true },
        cell: ({ row }) => {
          const status = row.getValue('status') as number
          const channel = row.original

          if (isTagAggregateRow(channel)) {
            const children = channel.children
            const enabled = children.filter(
              (item) => item.status === CHANNEL_STATUS.ENABLED
            ).length
            let variant: StatusBadgeProps['variant'] = 'warning'
            if (enabled === 0) variant = 'neutral'
            else if (enabled === children.length) variant = 'success'
            return (
              <StatusBadge
                label={t('{{enabled}} of {{total}} enabled', {
                  enabled: formatNumber(enabled, locale),
                  total: formatNumber(children.length, locale),
                })}
                variant={variant}
                size='sm'
                copyable={false}
              />
            )
          }

          // Regular channel row
          const config =
            CHANNEL_STATUS_CONFIG[
              status as keyof typeof CHANNEL_STATUS_CONFIG
            ] || CHANNEL_STATUS_CONFIG[0]

          const isMultiKey = isMultiKeyChannel(channel)
          const keySize = channel.channel_info?.multi_key_size ?? 0
          const disabledCount = channel.channel_info?.multi_key_status_list
            ? Object.keys(channel.channel_info.multi_key_status_list).length
            : 0
          const enabledCount = Math.max(0, keySize - disabledCount)
          const label =
            isMultiKey && keySize > 0
              ? `${t(config.label)} (${enabledCount}/${keySize})`
              : t(config.label)

          // Auto-disabled: show reason and time tooltip
          if (status === 3) {
            let statusReason = ''
            let statusTime = ''
            try {
              const otherInfo = channel.other_info
                ? JSON.parse(channel.other_info)
                : null
              if (otherInfo) {
                statusReason = otherInfo.status_reason || ''
                statusTime = otherInfo.status_time
                  ? formatTimestampToDate(otherInfo.status_time)
                  : ''
              }
            } catch {
              /* empty */
            }

            if (statusReason || statusTime) {
              return (
                <TooltipProvider delay={100}>
                  <Tooltip>
                    <TooltipTrigger render={<span />}>
                      <StatusBadge
                        label={label}
                        variant={config.variant}
                        size='sm'
                        copyable={false}
                      />
                    </TooltipTrigger>
                    <TooltipContent side='top' className='max-w-xs'>
                      <div className='space-y-1 text-xs'>
                        {statusReason && (
                          <div className='wrap-anywhere'>
                            {t('Reason:')}{' '}
                            {translateServerText(t, statusReason)}
                          </div>
                        )}
                        {statusTime && (
                          <div>
                            {t('Time:')} {statusTime}
                          </div>
                        )}
                      </div>
                    </TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              )
            }
          }

          return (
            <StatusBadge
              label={label}
              variant={config.variant}
              size='sm'
              copyable={false}
            />
          )
        },
        filterFn: (row, id, value) => {
          if (!value || value.length === 0 || value.includes('all')) {
            return true
          }
          const status = row.getValue(id) as number
          if (value.includes('enabled')) {
            return status === 1
          }
          if (value.includes('disabled')) {
            return status !== 1
          }
          return false
        },
        size: 120,
        enableSorting: false,
      },

      // Models column
      {
        accessorKey: 'models',
        header: t('Models'),
        meta: { detailPriority: 1, mobileHidden: true },
        cell: ({ row }) => {
          const models = row.getValue('models') as string
          const modelArray = parseModelsList(models)
          return (
            <BadgeListCell
              items={modelArray.map((model) => (
                <StatusBadge
                  key={model}
                  label={model}
                  autoColor={model}
                  size='sm'
                  className='font-mono'
                />
              ))}
            />
          )
        },
        size: 200,
        enableSorting: false,
      },

      // Group column
      {
        accessorKey: 'group',
        header: t('Groups'),
        meta: {
          detailPriority: 6,
          mobileHidden: true,
          hasContent: (channel) => parseGroupsList(channel.group).length > 0,
        },
        cell: ({ row }) => {
          const group = row.getValue('group') as string
          const groupArray = parseGroupsList(group)
          return (
            <BadgeListCell
              items={groupArray.map((g) => (
                <GroupBadge
                  key={g}
                  group={g}
                  label={sensitiveVisible ? undefined : SENSITIVE_MASK}
                  size='sm'
                />
              ))}
            />
          )
        },
        filterFn: (row, id, value) => {
          if (!value || value.length === 0 || value.includes('all')) {
            return true
          }
          const group = row.getValue(id) as string
          const groupArray = parseGroupsList(group)
          return groupArray.some((g) => value.includes(g))
        },
        size: 112,
        enableSorting: false,
      },

      // Tag column
      {
        accessorKey: 'tag',
        header: t('Tag'),
        meta: { detailPriority: 2, mobileHidden: true },
        cell: ({ row }) => {
          const tag = row.getValue('tag') as string | null
          if (!tag) {
            return <span className='text-muted-foreground text-xs'>-</span>
          }

          return <StatusBadge label={tag} autoColor={tag} size='sm' />
        },
        size: 120,
        enableSorting: false,
      },

      // Priority column
      {
        accessorKey: 'priority',
        header: t('Priority'),
        meta: { detailPriority: 8, hasToolbarSort: true, mobileHidden: true },
        cell: ({ row }) => (
          <RoutingFieldCell channel={row.original} field='priority' />
        ),
        size: 100,
      },

      // Weight column
      {
        accessorKey: 'weight',
        header: t('Weight'),
        meta: { detailPriority: 8, mobileHidden: true },
        cell: ({ row }) => (
          <RoutingFieldCell channel={row.original} field='weight' />
        ),
        size: 90,
        enableSorting: false,
      },

      // Balance column (Used/Remaining)
      {
        accessorKey: 'balance',
        header: t('Used / Remaining'),
        meta: { detailPriority: 4, hasToolbarSort: true },
        cell: ({ row }) => <BalanceCell channel={row.original} />,
        size: 180,
      },

      // Response Time column
      {
        accessorKey: 'response_time',
        header: t('Response'),
        meta: { detailPriority: 5, hasToolbarSort: true, mobileHidden: true },
        cell: ({ row }) => {
          const responseTime = row.getValue('response_time') as number
          const config = getResponseTimeConfig(responseTime)

          return (
            <StatusBadge
              label={formatResponseTime(responseTime, t, locale)}
              className={responseTime === 0 ? undefined : 'font-mono'}
              variant={config.variant}
              size='sm'
              copyable={false}
            />
          )
        },
        size: 110,
      },

      // Test Time column
      {
        accessorKey: 'test_time',
        header: t('Last Tested'),
        meta: {
          detailPriority: 3,
          hasToolbarSort: true,
          mobileHidden: true,
          hasContent: (channel) => channel.test_time > 0,
        },
        cell: ({ row }) => {
          const testTime = row.getValue('test_time') as number

          if (!testTime || testTime === 0) {
            return <span className='text-muted-foreground text-xs'>-</span>
          }

          const timeText = formatTimestampRelative(
            testTime,
            'seconds',
            locale,
            'short'
          )
          const fullDate = formatTimestampToDate(testTime)

          // For valid timestamps, show tooltip with full date
          return (
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <StatusBadge
                      label={timeText}
                      variant='neutral'
                      size='sm'
                      copyable={false}
                      className='cursor-pointer'
                    />
                  }
                />
                <TooltipContent side='top'>
                  <p className='font-mono text-sm'>{fullDate}</p>
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          )
        },
        size: 120,
        enableSorting: false,
      },

      // Actions column
      {
        id: 'actions',
        header: () => t('Actions'),
        cell: ({ row }) => {
          // Check if this is a tag row (has children)
          const isTagRow = isTagAggregateRow(row.original)

          if (isTagRow) {
            return (
              <DataTableTagRowActions
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                row={row as any}
              />
            )
          }

          return <DataTableRowActions row={row} />
        },
        enableSorting: false,
        enableHiding: false,
        meta: { pinned: 'right' as const },
      },
    ],
    [enableSelection, t, locale, sensitiveVisible, offset, paginatedTags]
  )
}
