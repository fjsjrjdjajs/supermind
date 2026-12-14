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
import { KeyIcon } from '@phosphor-icons/react'
import { useTranslation } from 'react-i18next'

import { GroupBadge } from '@/components/group-badge'
import { StatusBadge } from '@/components/status-badge'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { formatNumber } from '@/lib/format'

import type { UsageLog } from '../data/schema'
import { formatRatioCompact, logTokenName, parseLogOther } from '../lib/format'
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
export function LogTokensSummary(props: { log: UsageLog; locale?: string }) {
  const { t } = useTranslation()
  const { log, locale } = props

  const other = parseLogOther(log.other)

  const promptTokens = log.prompt_tokens || 0
  const completionTokens = log.completion_tokens || 0
  if (promptTokens === 0 && completionTokens === 0) {
    return null
  }

  const cacheReadTokens = other?.cache_tokens || 0
  const cacheWrite5m = other?.cache_creation_tokens_5m || 0
  const cacheWrite1h = other?.cache_creation_tokens_1h || 0
  const hasSplitCache = cacheWrite5m > 0 || cacheWrite1h > 0
  const cacheWriteTokens = hasSplitCache
    ? cacheWrite5m + cacheWrite1h
    : other?.cache_creation_tokens || 0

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
      {(cacheReadTokens > 0 || cacheWriteTokens > 0) && (
        <div className='text-2xs flex items-center gap-1'>
          {cacheReadTokens > 0 && (
            <span className='text-subtle-foreground'>
              {t('Cache')}↓ {formatNumber(cacheReadTokens, locale)}
            </span>
          )}
          {cacheWriteTokens > 0 && (
            <span className='text-subtle-foreground'>
              ↑ {formatNumber(cacheWriteTokens, locale)}
            </span>
          )}
        </div>
      )}
    </div>
  )
}

/** The API key that made the request, with its group and group ratio. */
export function LogApiKeySummary(props: { log: UsageLog }) {
  const { t } = useTranslation()
  const log = props.log
  const { sensitiveVisible } = useUsageLogsContext()

  const tokenName = logTokenName(log, t)
  if (!tokenName) return null

  const other = parseLogOther(log.other)
  const displayName = sensitiveVisible ? tokenName : '••••'
  let group = log.group
  if (!group) group = other?.group || ''
  const groupRatio = getGroupRatio(other)

  return (
    <div className='flex max-w-40 flex-col items-center gap-0.5 text-center'>
      <TooltipProvider delay={300}>
        <Tooltip>
          <TooltipTrigger render={<div className='max-w-full' />}>
            <StatusBadge
              label={displayName}
              copyText={sensitiveVisible ? log.token_name : undefined}
              size='sm'
              showDot={false}
              className='text-muted-foreground h-auto max-w-full justify-center border-0 bg-transparent px-0 py-0 [font-family:var(--font-body)] text-xs whitespace-normal'
            >
              {/* The icon flows with the name, so a wrapped name stays centred with it. */}
              <span className='line-clamp-2 min-w-0 leading-4 break-words'>
                <KeyIcon
                  aria-hidden
                  className='mr-1 inline size-3.5 align-[-2px]'
                />
                {displayName}
              </span>
            </StatusBadge>
          </TooltipTrigger>
          {sensitiveVisible && tokenName.length > 24 && (
            <TooltipContent side='top' className='max-w-xs break-all'>
              {tokenName}
            </TooltipContent>
          )}
        </Tooltip>
      </TooltipProvider>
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
