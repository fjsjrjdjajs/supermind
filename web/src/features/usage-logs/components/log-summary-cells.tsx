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

import { CopyButton } from '@/components/copy-button'
import { GroupBadge } from '@/components/group-badge'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import { SOURCE_ICONS } from '../constants'
import type { UsageLog } from '../data/schema'
import { formatRatioCompact, getLogSource, parseLogOther } from '../lib/format'
import type { LogOtherData } from '../types'
import { useUsageLogsContext } from './usage-logs-provider'

function getGroupRatio(other: LogOtherData | null): number | null {
  const userGroupRatio = other?.user_group_ratio
  if (
    userGroupRatio != null &&
    userGroupRatio !== -1 &&
    Number.isFinite(userGroupRatio)
  ) {
    return userGroupRatio
  }

  const groupRatio = other?.group_ratio
  if (groupRatio != null && groupRatio !== 1 && Number.isFinite(groupRatio)) {
    return groupRatio
  }

  return null
}

/** Input / output tokens, with cache reads and writes, under the cost. */
export function LogTokensSummary(props: {
  log: UsageLog
  other: LogOtherData | null
  locale?: string
  layout?: 'table' | 'card'
}) {
  const { t } = useTranslation()
  const { log, locale, other } = props

  const promptTokens = log.prompt_tokens || 0
  const completionTokens = log.completion_tokens || 0

  const cacheReadTokens = other?.cache_tokens || 0
  const cacheWrite5m = other?.cache_creation_tokens_5m || 0
  const cacheWrite1h = other?.cache_creation_tokens_1h || 0
  const hasSplitCache = cacheWrite5m > 0 || cacheWrite1h > 0
  const cacheWriteTokens = hasSplitCache
    ? cacheWrite5m + cacheWrite1h
    : other?.cache_creation_tokens || 0

  if (
    !promptTokens &&
    !completionTokens &&
    !cacheReadTokens &&
    !cacheWriteTokens
  ) {
    return null
  }

  const hasRead = cacheReadTokens > 0
  const hasWrite = cacheWriteTokens > 0
  const singleCache = hasRead !== hasWrite
  const readLabel = singleCache ? t('Cache Read') : `${t('Cache')} ↓`

  if (props.layout === 'card') {
    const metrics = [
      { label: t('Input'), amount: promptTokens },
      { label: t('Output'), amount: completionTokens },
      {
        label: readLabel,
        amount: cacheReadTokens,
        description: t('Cache Read'),
      },
      {
        label: singleCache ? t('Cache Write') : `${t('Cache')} ↑`,
        amount: cacheWriteTokens,
        description: t('Cache Write'),
      },
    ]
      .filter((metric) => !metric.description || metric.amount > 0)
      .map((metric) => ({
        ...metric,
        value: formatNumber(metric.amount, locale),
      }))
    // Keep label/value pairs on the same baseline. Reserve more room for
    // grouped counts so one long number never wraps by itself.
    const longCount = metrics.some((metric) => metric.value.length > 9)
    const pairedColumns = longCount
      ? '@min-[28rem]/record:grid-cols-2'
      : 'grid-cols-2'
    return (
      <dl
        className={cn(
          'grid min-w-0 grid-cols-1 gap-x-5 gap-y-1 border-t pt-1.5 text-xs',
          singleCache ? '@min-[48rem]/record:grid-cols-3' : pairedColumns
        )}
      >
        {metrics.map((metric) => (
          <div
            key={metric.label}
            className='flex min-w-0 items-baseline justify-between gap-1.5'
          >
            <dt
              className='text-muted-foreground shrink-0'
              title={metric.description}
              aria-label={metric.description}
            >
              {metric.label}
            </dt>
            <dd className='text-foreground min-w-0 text-end font-mono wrap-anywhere tabular-nums'>
              {metric.value}
            </dd>
          </div>
        ))}
      </dl>
    )
  }

  return (
    <div className='flex flex-col gap-0.5'>
      <span className='text-muted-foreground font-mono text-xs whitespace-nowrap'>
        <span className='tabular-nums'>
          {formatNumber(promptTokens, locale)}
        </span>{' '}
        <span className='tabular-nums'>
          / {formatNumber(completionTokens, locale)}
        </span>
      </span>
      {(hasRead || hasWrite) && (
        <div className='text-subtle-foreground text-2xs text-center tabular-nums'>
          {hasRead && (
            <span className='whitespace-nowrap'>
              {readLabel} {formatNumber(cacheReadTokens, locale)}
            </span>
          )}{' '}
          {hasWrite && (
            <span className='whitespace-nowrap'>
              {singleCache ? t('Cache Write') : '↑'}{' '}
              {formatNumber(cacheWriteTokens, locale)}
            </span>
          )}
        </div>
      )}
    </div>
  )
}

export function LogApiKeySummary(props: { log: UsageLog }) {
  const { t } = useTranslation()
  const log = props.log
  const { sensitiveVisible } = useUsageLogsContext()

  const other = parseLogOther(log.other)
  const { name: tokenName, kind } = getLogSource(log, t, other)
  if (!tokenName) return null

  const copyHint = sensitiveVisible
    ? t('Copy “{{name}}” for the “Exact API key name” filter', {
        name: log.token_name,
      })
    : ''
  const Icon = sensitiveVisible ? SOURCE_ICONS[kind] : SOURCE_ICONS.key
  const sourceLabel = (
    <span className='text-muted-foreground line-clamp-2 min-w-0 text-xs leading-4 wrap-anywhere'>
      <Icon aria-hidden className='mr-1 inline size-3.5 align-[-2px]' />
      {sensitiveVisible ? tokenName : '••••'}
    </span>
  )
  let group = log.group
  if (!group) group = other?.group || ''
  const groupRatio = sensitiveVisible ? getGroupRatio(other) : null

  return (
    <div className='flex max-w-40 flex-col items-center gap-0.5 text-center'>
      {sensitiveVisible ? (
        <CopyButton
          value={log.token_name}
          aria-label={kind === 'key' ? copyHint : `${tokenName}. ${copyHint}`}
          tooltip={copyHint}
          size='xs'
          iconClassName='hidden'
          className='h-auto min-h-6 max-w-full min-w-0 cursor-copy px-0 py-0 font-normal whitespace-normal'
        >
          {sourceLabel}
        </CopyButton>
      ) : (
        sourceLabel
      )}
      {(group || groupRatio != null) && (
        <span className='block max-w-full truncate text-xs leading-none'>
          {group ? (
            <GroupBadge
              group={group}
              label={sensitiveVisible ? undefined : '••••'}
              type='text'
              size='sm'
              className='inline align-baseline text-xs leading-none [&>span]:leading-none'
            />
          ) : null}
          {group && groupRatio != null ? ' ' : null}
          {groupRatio != null ? (
            <span className='text-subtle-foreground relative top-px align-baseline tabular-nums'>
              {formatRatioCompact(groupRatio)}x
            </span>
          ) : null}
        </span>
      )}
    </div>
  )
}
