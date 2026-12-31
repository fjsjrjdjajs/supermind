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
import { GitBranchIcon, SparkleIcon } from '@phosphor-icons/react'
import type { ColumnDef } from '@tanstack/react-table'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { StatusBadge, type StatusBadgeProps } from '@/components/status-badge'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { usePricingData } from '@/features/pricing/hooks/use-pricing-data'
import {
  normalizeTierLabel,
  parseTaskTiersFromExpr,
} from '@/features/pricing/lib/billing-expr'
import {
  formatTaskUsageUnitPrice,
  getTaskUsagePriceUnitLabelKey,
} from '@/features/pricing/lib/dynamic-price'
import { pluginUsageSchema } from '@/features/pricing/lib/plugin-pricing'
import { taskUsageUnitLabel } from '@/features/pricing/lib/task-price-display'
import type { BillingUsageSchema } from '@/features/pricing/types'
import { useIsMobile } from '@/hooks/use-mobile'
import { toIntlLocale } from '@/i18n/languages'
import { getUserAvatarFallback, getUserAvatarStyle } from '@/lib/avatar'
import { formatBillingCurrencyFromUSD } from '@/lib/currency'
import { formatLogQuota, formatTimestampToDate } from '@/lib/format'
import { getGroupLabel } from '@/lib/group-options'
import { cn } from '@/lib/utils'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { LOG_TYPE_ALL_VALUE } from '../../constants'
import type { UsageLog } from '../../data/schema'
import {
  formatModelName,
  decodeBillingExprB64,
  getTieredBillingSummary,
  parseLogOther,
  isViolationFeeLog,
  formatRatioCompact,
  renderAuditContent,
  renderLogContent,
} from '../../lib/format'
import {
  isDisplayableLogType,
  isTimingLogType,
  isProcessedPluginEntry,
  getLogTypeConfig,
} from '../../lib/utils'
import type { LogOtherData } from '../../types'
import { DetailsDialog } from '../dialogs/details-dialog'
import { LogCostDisplay } from '../log-cost-display'
import { LogApiKeySummary, LogTokensSummary } from '../log-summary-cells'
import { ModelBadge } from '../model-badge'
import { RequestPluginLogMarker } from '../request-plugin-record'
import { TimingMetricsCell, StreamTpsCell } from '../timing-metrics-cell'
import { useUsageLogsContext } from '../usage-logs-provider'

interface DetailSegment {
  text: string
  muted?: boolean
  danger?: boolean
}

function buildDetailSegments(
  log: UsageLog,
  other: LogOtherData | null,
  t: (key: string, opts?: Record<string, unknown>) => string,
  isAdmin: boolean,
  language: string,
  usageSchema?: BillingUsageSchema
): DetailSegment[] {
  const segments = buildTypeDetailSegments(log, other, t, language, usageSchema)
  const adminSegments: DetailSegment[] = []
  // Quota saturation is a rare, admin-only anomaly marker; surface it first
  // and in danger styling so it stands out on the related billing log. The
  // backend already strips admin_info for non-admins; gate on isAdmin too as
  // defense in depth so the marker never leaks if that changes.
  if (isAdmin && other?.admin_info?.quota_saturation) {
    adminSegments.push({ text: t('Quota clamped'), danger: true })
  }
  return [...adminSegments, ...segments]
}

function buildTypeDetailSegments(
  log: UsageLog,
  other: LogOtherData | null,
  t: (key: string, opts?: Record<string, unknown>) => string,
  language: string,
  usageSchema?: BillingUsageSchema
): DetailSegment[] {
  // Top-up, audit, and login logs can carry a localized operation descriptor.
  if (log.type === 1 || log.type === 3 || log.type === 7) {
    const text = renderAuditContent(other, t) ?? renderLogContent(other, t)
    return text ? [{ text }] : []
  }

  if (log.type === 6) {
    return [{ text: t('Async task refund') }]
  }

  if (log.type !== 2) return []

  const isViolation = isViolationFeeLog(other)
  if (isViolation) {
    const segments: DetailSegment[] = []
    segments.push({ text: t('Violation Fee'), danger: true })
    if (other?.violation_fee_code) {
      segments.push({
        text: other.violation_fee_code,
        muted: true,
      })
    }
    segments.push({
      text: `${t('Fee')}: ${formatLogQuota(other?.fee_quota ?? log.quota)}`,
      muted: true,
    })
    return segments
  }

  if (!other) return []

  const segments: DetailSegment[] = []

  const priceOpts = { digitsLarge: 4, digitsSmall: 6, abbreviate: false }
  const formatPrice = (price: number) =>
    `${formatBillingCurrencyFromUSD(price, priceOpts)}/M`
  const formatPriceCompact = (price: number) =>
    formatBillingCurrencyFromUSD(price, priceOpts)
  const formatPriceList = (prices: string[], showUnit: boolean) => {
    const text = prices.join(' / ')
    return showUnit ? `${text}/M` : text
  }
  const isTieredExpr = other.billing_mode === 'tiered_expr'
  const tieredSummary = getTieredBillingSummary(other, log.model_name)
  if (isTieredExpr && other.is_task) {
    const tiers = parseTaskTiersFromExpr(
      decodeBillingExprB64(other.expr_b64),
      usageSchema,
      true
    )
    const tier = tiers.find(
      (entry) =>
        Boolean(other.matched_tier) &&
        normalizeTierLabel(entry.label) ===
          normalizeTierLabel(other.matched_tier)
    )
    if (tier) {
      const prices = Object.entries(tier.unitPrices).map(([field, price]) => {
        const definition = usageSchema?.[field]
        const unitKey = getTaskUsagePriceUnitLabelKey(definition?.unit)
        const unitLabel = taskUsageUnitLabel(definition, language, t(unitKey))
        return `${field} ${formatTaskUsageUnitPrice(price, { tokenUnit: 'M' })}/${unitLabel}`
      })
      if (tier.constant > 0) {
        prices.push(
          `${t('Additional charge')} ${formatTaskUsageUnitPrice(tier.constant, { tokenUnit: 'M' })}/${t('request')}`
        )
      }
      segments.push({
        text: `${tier.label || t('Default')} · ${prices.join(' · ')}`,
      })
    } else {
      segments.push({
        text: `${t('Dynamic Pricing')} · ${other.matched_tier || t('Special billing expression')}`,
        muted: true,
      })
    }
  } else if (isTieredExpr) {
    if (tieredSummary) {
      const baseEntries = tieredSummary.priceEntries
        .filter((entry) => ['inputPrice', 'outputPrice'].includes(entry.field))
        .map((entry) => formatPriceCompact(entry.price))
      if (baseEntries.length > 0) {
        const tierLabel = tieredSummary.tier.label || t('Default')
        segments.push({
          text: `${tierLabel} · ${formatPriceList(baseEntries, true)}`,
        })
      }

      const cacheEntries = tieredSummary.priceEntries
        .filter((entry) =>
          [
            'cacheReadPrice',
            'cacheCreatePrice',
            'cacheCreate1hPrice',
            'cacheCreate12hPrice',
          ].includes(entry.field)
        )
        .map((entry) => {
          return `${t(entry.shortLabel)} ${formatPrice(entry.price)}`
        })
      if (cacheEntries.length > 0) {
        segments.push({
          text: cacheEntries.join(' · '),
          muted: true,
        })
      }

      const otherEntries = tieredSummary.priceEntries
        .filter(
          (entry) =>
            ![
              'inputPrice',
              'outputPrice',
              'cacheReadPrice',
              'cacheCreatePrice',
              'cacheCreate1hPrice',
              'cacheCreate12hPrice',
            ].includes(entry.field)
        )
        .map((entry) =>
          entry.unit
            ? `${tieredSummary.tier.label || t('Default')} · ${t(entry.shortLabel)} ${formatPriceCompact(entry.price)}/${t(entry.unit)}`
            : `${t(entry.shortLabel)} ${formatPrice(entry.price)}`
        )
      if (otherEntries.length > 0) {
        segments.push({
          text: otherEntries.join(' · '),
          muted: true,
        })
      }
    } else {
      segments.push({
        text: `${t('Dynamic Pricing')} · ${other.matched_tier || t('Special billing expression')}`,
        muted: true,
      })
    }
  } else {
    const userGroupRatio = other.user_group_ratio
    const groupRatio = other.group_ratio
    const isUserGroup =
      userGroupRatio != null &&
      Number.isFinite(userGroupRatio) &&
      userGroupRatio !== -1
    const effectiveRatio = isUserGroup ? userGroupRatio : groupRatio
    const ratioLabel = isUserGroup
      ? t('User Exclusive Ratio')
      : t('Group Ratio')

    if (effectiveRatio != null && Number.isFinite(effectiveRatio)) {
      segments.push({
        text: `${ratioLabel} ${formatRatioCompact(effectiveRatio)}x`,
      })
    }
  }

  if (other.is_system_prompt_overwritten) {
    segments.push({
      text: t('System Prompt Override'),
      danger: true,
    })
  }

  return segments
}

export function useCommonLogsColumns(
  isAdmin: boolean,
  isRoot: boolean,
  showBillingSource = false
): ColumnDef<UsageLog>[] {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const isMobile = useIsMobile()
  const currency = useSystemConfigStore((state) => state.config.currency)
  return useMemo(() => {
    // Mobile cards decide which source and group fields to show individually.
    const hasLogSource = (log: UsageLog) =>
      isDisplayableLogType(log.type) && (isMobile || !!log.token_name)
    // What a request cost follows what it was: time, model, tokens, cost
    // and timing lead, so the cost shows without scrolling the table at
    // usual desktop widths (measured down to 1024 px). Who sent it and where
    // it went (channel, user, key) come after.
    const columns: ColumnDef<UsageLog>[] = [
      {
        accessorKey: 'created_at',
        header: t('Time'),
        cell: ({ row }) => {
          const log = row.original
          const timestamp = row.getValue('created_at') as number
          const config = getLogTypeConfig(log.type)
          // The date and the time may part onto two lines when the table is
          // tight, but neither breaks inside itself.
          const [datePart, timePart] = formatTimestampToDate(timestamp).split(
            ' ',
            2
          )

          return (
            <div className='mx-auto flex w-fit min-w-0 flex-col items-center gap-0.5 text-center'>
              <span className='font-mono text-xs'>
                <span className='inline-block tabular-nums'>{datePart}</span>
                {timePart ? (
                  <>
                    {' '}
                    <span className='inline-block tabular-nums'>
                      {timePart}
                    </span>
                  </>
                ) : null}
              </span>
              <StatusBadge
                label={t(config.label)}
                variant={config.color as StatusBadgeProps['variant']}
                size='sm'
                showDot
                copyable={false}
                className='px-2 !text-xs [&_span]:!text-xs'
              />
            </div>
          )
        },
        filterFn: (row, _id, value) => {
          if (!Array.isArray(value) || value.length === 0) return true
          if (value.includes(LOG_TYPE_ALL_VALUE)) return true
          return value.includes(String(row.original.type))
        },
        enableHiding: false,
        size: 180,
      },
      {
        accessorKey: 'model_name',
        header: t('Model'),
        cell: function ModelCell({ row }) {
          const log = row.original
          if (!isDisplayableLogType(log.type)) return null

          const modelInfo = formatModelName(log)
          const requestPlugins = parseLogOther(log.other)?.request_plugins

          return (
            <div className='mx-auto flex w-fit max-w-52 min-w-28 flex-col items-center gap-0.5 text-center'>
              {modelInfo.name && (
                <ModelBadge
                  modelName={modelInfo.name}
                  actualModel={modelInfo.actualModel}
                  responseModel={modelInfo.responseModel}
                  wrapText
                />
              )}
              {requestPlugins?.length ? (
                <RequestPluginLogMarker items={requestPlugins} />
              ) : null}
            </div>
          )
        },
        meta: {
          mobileTitle: true,
          hasContent: (log) =>
            isDisplayableLogType(log.type) &&
            (!!log.model_name ||
              !!parseLogOther(log.other)?.request_plugins?.some(
                isProcessedPluginEntry
              )),
        },
      },
      {
        accessorKey: 'quota',
        meta: { hasContent: (log) => isDisplayableLogType(log.type) },
        header: t('Cost'),
        cell: function CostCell({ row }) {
          const { sensitiveVisible } = useUsageLogsContext()
          const log = row.original
          if (!isDisplayableLogType(log.type)) return null

          const quota = row.getValue('quota') as number
          const other = parseLogOther(log.other)
          return (
            <div className='mx-auto flex w-fit flex-col items-center gap-1 text-center'>
              {sensitiveVisible ? (
                <LogCostDisplay
                  quota={quota}
                  other={other}
                  showBillingSource={showBillingSource}
                />
              ) : (
                <span>••••</span>
              )}
              <div data-slot='log-tokens'>
                <LogTokensSummary log={log} other={other} locale={locale} />
              </div>
            </div>
          )
        },
      },
      {
        accessorKey: 'use_time',
        header: t('Timing'),
        meta: {
          detailsBelow: 688,
          hasContent: (log) => isTimingLogType(log.type),
        },
        cell: ({ row }) => {
          const log = row.original
          if (!isTimingLogType(log.type)) return null

          const useTime = row.getValue('use_time') as number
          const other = parseLogOther(log.other)
          const tokensPerSecond =
            useTime > 0 && log.completion_tokens > 0
              ? log.completion_tokens / useTime
              : null

          return (
            <div className='mx-auto flex w-fit flex-col items-center gap-1 text-center'>
              <StreamTpsCell
                compact
                isStream={log.is_stream}
                isTask={other?.is_task === true}
                isSyncTask={other?.task_sync === true}
                tokensPerSecond={tokensPerSecond}
                streamStatus={other?.stream_status}
              />
              <TimingMetricsCell
                useTimeSec={useTime}
                completionTokens={log.completion_tokens}
                frtMs={other?.frt}
                isStream={log.is_stream}
                indicator='dot'
                compact
                className='justify-center [&>div]:justify-center'
              />
            </div>
          )
        },
      },
    ]

    if (isAdmin) {
      columns.push(
        {
          id: 'channel',
          header: t('Channel'),
          meta: {
            detailsBelow: 912,
            hasContent: (log) =>
              isDisplayableLogType(log.type) && log.channel > 0,
          },
          accessorFn: (row) => row.channel,
          cell: function ChannelCell({ row }) {
            const {
              sensitiveVisible,
              setAffinityTarget,
              setAffinityDialogOpen,
            } = useUsageLogsContext()
            const log = row.original

            if (!isDisplayableLogType(log.type) || log.channel <= 0) return null
            if (!sensitiveVisible) return <span>••••</span>

            const other = parseLogOther(log.other)
            const adminInfo = other?.admin_info
            const affinity = adminInfo?.channel_affinity
            const rawUseChannel = adminInfo?.use_channel ?? []
            const useChannel = Array.isArray(rawUseChannel)
              ? rawUseChannel.map(String).filter(Boolean)
              : []
            const hasRetryChain = useChannel.length > 1
            const channelChain = hasRetryChain
              ? useChannel.join(' → ')
              : undefined
            const channelDisplay = log.channel_name
              ? `${log.channel_name} #${log.channel}`
              : `#${log.channel}`
            const channelIdDisplay = `#${log.channel}`
            const multiKeyIndex = adminInfo?.multi_key_index
            const showMultiKeyIndex =
              adminInfo?.is_multi_key === true &&
              typeof multiKeyIndex === 'number' &&
              Number.isFinite(multiKeyIndex)

            return (
              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <div
                        tabIndex={0}
                        className='focus-ring mx-auto flex w-28 max-w-full min-w-0 flex-col items-center gap-0.5 rounded-sm text-center'
                      />
                    }
                  >
                    <div className='relative inline-flex w-fit items-center gap-1'>
                      <StatusBadge
                        label={channelIdDisplay}
                        autoColor={String(log.channel)}
                        copyText={String(log.channel)}
                        size='sm'
                        showDot={false}
                        className='font-mono'
                      />
                      {showMultiKeyIndex && (
                        <StatusBadge
                          label={String(multiKeyIndex)}
                          size='sm'
                          showDot={false}
                          copyable={false}
                          variant='neutral'
                          className='h-5 min-w-5 justify-center rounded-full px-1 font-mono text-xs'
                          aria-label={`${t('Key')} ${multiKeyIndex}`}
                        />
                      )}
                      {hasRetryChain && (
                        <Popover>
                          <PopoverTrigger
                            render={
                              <button
                                type='button'
                                className='text-muted-foreground hover:text-foreground focus-ring inline-flex size-5 shrink-0 items-center justify-center rounded-full transition-colors'
                                aria-label={t('Retry Chain')}
                                onClick={(e) => e.stopPropagation()}
                              />
                            }
                          >
                            <GitBranchIcon
                              className='text-warning-text size-3.5'
                              aria-hidden='true'
                            />
                          </PopoverTrigger>
                          <PopoverContent
                            side='top'
                            align='start'
                            className='w-64 text-xs'
                          >
                            <div className='flex flex-col gap-1'>
                              <p className='font-medium'>{t('Retry Chain')}</p>
                              <p className='text-muted-foreground font-mono break-all'>
                                {channelChain}
                              </p>
                            </div>
                          </PopoverContent>
                        </Popover>
                      )}
                      {affinity && (
                        <button
                          type='button'
                          className='text-warning-text focus-ring absolute -top-1 -right-1 rounded-full leading-none'
                          aria-label={t('Channel Affinity')}
                          onClick={(e) => {
                            e.stopPropagation()
                            setAffinityTarget({
                              rule_name: affinity.rule_name || '',
                              using_group:
                                affinity.using_group ||
                                affinity.selected_group ||
                                '',
                              key_hint: affinity.key_hint || '',
                              key_fp: affinity.key_fp || '',
                            })
                            setAffinityDialogOpen(true)
                          }}
                        >
                          <SparkleIcon weight='fill' className='size-3' />
                        </button>
                      )}
                    </div>
                    {log.channel_name && (
                      <span className='text-muted-foreground line-clamp-3 max-w-full [font-family:var(--font-body)] !text-xs leading-4 wrap-anywhere whitespace-normal'>
                        {log.channel_name}
                      </span>
                    )}
                  </TooltipTrigger>
                  <TooltipContent>
                    <div className='space-y-1'>
                      <p className='wrap-anywhere'>{channelDisplay}</p>
                      {channelChain && (
                        <p className='text-muted-foreground text-xs'>
                          {t('Chain')}: {channelChain}
                        </p>
                      )}
                      {showMultiKeyIndex && (
                        <p className='text-muted-foreground text-xs'>
                          {t('Key')}: {multiKeyIndex}
                        </p>
                      )}
                      {affinity && (
                        <div className='border-t pt-1 text-xs'>
                          <p className='font-medium'>{t('Channel Affinity')}</p>
                          <p>
                            {t('Rule')}: {affinity.rule_name || '-'}
                          </p>
                          <p>
                            {t('Group')}:{' '}
                            {getGroupLabel(
                              affinity.using_group ||
                                affinity.selected_group ||
                                '-',
                              t
                            )}
                          </p>
                        </div>
                      )}
                    </div>
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            )
          },
        },
        {
          // One column for who sent the request: the user, then their key.
          id: 'user',
          header: t('User'),
          accessorFn: (row) => row.username,
          cell: function UserCell({ row }) {
            const {
              sensitiveVisible,
              setSelectedUserId,
              setUserInfoDialogOpen,
            } = useUsageLogsContext()
            const log = row.original

            const showKey = isDisplayableLogType(log.type)
            if (!log.username && !showKey) return null

            return (
              <div className='mx-auto flex w-fit flex-col items-center gap-1 text-center'>
                {log.username && (
                  <button
                    type='button'
                    disabled={!sensitiveVisible}
                    className='focus-ring flex items-center gap-1.5 rounded-sm'
                    onClick={(e) => {
                      e.stopPropagation()
                      setSelectedUserId(log.user_id)
                      setUserInfoDialogOpen(true)
                    }}
                  >
                    <Avatar className='ring-border/60 size-6 ring-1 max-sm:hidden'>
                      <AvatarFallback
                        className={cn(
                          'text-2xs font-semibold',
                          !sensitiveVisible && 'bg-muted text-muted-foreground'
                        )}
                        style={
                          sensitiveVisible
                            ? getUserAvatarStyle(log.username)
                            : undefined
                        }
                      >
                        {sensitiveVisible
                          ? getUserAvatarFallback(log.username)
                          : '•'}
                      </AvatarFallback>
                    </Avatar>
                    <TooltipProvider delay={300}>
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <span className='text-muted-foreground max-w-[100px] truncate text-sm hover:underline' />
                          }
                        >
                          {sensitiveVisible ? log.username : '••••'}
                        </TooltipTrigger>
                        {sensitiveVisible && log.username.length > 12 && (
                          <TooltipContent side='top'>
                            {log.username}
                          </TooltipContent>
                        )}
                      </Tooltip>
                    </TooltipProvider>
                  </button>
                )}
                {showKey && <LogApiKeySummary log={log} />}
              </div>
            )
          },
          meta: {
            label: `${t('User')} · ${t('Source')}`,
            detailsBelow: 752,
            hasContent: (log) => !!log.username || hasLogSource(log),
          },
        }
      )
    }

    if (!isAdmin) {
      columns.push({
        accessorKey: 'token_name',
        meta: {
          hasContent: hasLogSource,
        },
        header: t('Source'),
        cell: ({ row }) =>
          isDisplayableLogType(row.original.type) ? (
            <LogApiKeySummary log={row.original} />
          ) : null,
        size: 160,
      })
    }
    columns.push({
      accessorKey: 'content',
      header: t('Details'),
      cell: function DetailsCell({ row }) {
        const { t, i18n } = useTranslation()
        const { sensitiveVisible } = useUsageLogsContext()
        const [dialogOpen, setDialogOpen] = useState(false)
        const log = row.original
        const other = parseLogOther(log.other)

        const pricingData = usePricingData(
          sensitiveVisible &&
            log.type === 2 &&
            other?.is_task === true &&
            other.billing_mode === 'tiered_expr'
        )
        if (!sensitiveVisible) {
          return (
            <span title={t('Show sensitive data to view details')}>••••</span>
          )
        }
        const usageSchema = pluginUsageSchema(
          pricingData.models.find(
            (model) => model.model_name === log.model_name
          ),
          other?.admin_info?.task_plugin?.key
        )
        const segments = buildDetailSegments(
          log,
          other,
          t,
          isAdmin,
          i18n.language,
          usageSchema
        )
        const primary = segments[0]
        const hasMore = segments.length > 1
        let primaryTextClass = 'text-foreground'
        if (primary?.muted) {
          primaryTextClass = 'text-subtle-foreground'
        } else if (primary?.danger) {
          primaryTextClass = 'text-destructive'
        }
        let detailPreview = (
          <span className='text-signal group-hover:underline'>
            {t('Details')}
          </span>
        )
        if (primary) {
          detailPreview = (
            <span
              className={cn(
                'line-clamp-3 leading-snug break-words group-hover:underline',
                primaryTextClass
              )}
            >
              {primary.text}
              {hasMore && (
                <span className='text-subtle-foreground ml-0.5'>
                  +{segments.length - 1}
                </span>
              )}
            </span>
          )
        } else if (log.content) {
          detailPreview = (
            <span className='text-muted-foreground line-clamp-3 break-words group-hover:underline'>
              {renderLogContent(other, t) ?? log.content}
            </span>
          )
        }

        return (
          <>
            <button
              type='button'
              className='group focus-ring mx-auto flex max-w-32 min-w-22 items-center justify-center gap-1 rounded-sm text-center text-xs'
              onClick={() => setDialogOpen(true)}
              title={t('Click to view full details')}
            >
              {detailPreview}
            </button>
            <DetailsDialog
              log={log}
              isAdmin={isAdmin}
              isRoot={isRoot}
              open={dialogOpen}
              onOpenChange={setDialogOpen}
            />
          </>
        )
      },
      size: 180,
      maxSize: 200,
    })

    return columns
    // Log formatters read currency settings from the store.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, locale, isAdmin, isRoot, showBillingSource, currency, isMobile])
}
