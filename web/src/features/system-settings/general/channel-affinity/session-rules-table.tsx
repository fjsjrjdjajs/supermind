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
  ArrowsLeftRightIcon,
  PencilSimpleIcon,
  EraserIcon,
  FileTextIcon,
  LinkBreakIcon,
  FunnelSimpleIcon,
  LockKeyIcon,
  TrashIcon,
} from '@phosphor-icons/react'
import { useTranslation } from 'react-i18next'

import {
  DataTableRowActionMenu,
  StaticDataTable,
  TruncatedCell,
} from '@/components/data-table'
import { EmptyState } from '@/components/empty-state'
import { StatusBadge, StatusBadgeList } from '@/components/status-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenuGroup,
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber, formatUnitCount } from '@/lib/format'

import { policyLabel } from '../../request-policies/policy-label'
import type { AffinityRule, CacheStats, SessionMode } from './types'

interface SessionRulesTableProps {
  rules: AffinityRule[]
  cacheStats: CacheStats | null
  clearCacheDisabled: boolean
  enabled?: boolean
  globalSessionMode?: SessionMode | ''
  onEdit: (rule: AffinityRule) => void
  onDelete: (rule: AffinityRule) => void
  onClearCache: (name: string, trigger: HTMLButtonElement) => void
  onFillTemplates: () => void
}

export function SessionRulesTable(props: SessionRulesTableProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)

  if (props.rules.length === 0) {
    return (
      <EmptyState
        icon={FunnelSimpleIcon}
        title={t('No rules yet')}
        description={t('Fill a CLI template or add a blank rule.')}
        className='min-h-56'
        action={
          <Button variant='outline' onClick={props.onFillTemplates}>
            <FileTextIcon aria-hidden='true' />
            {t('Fill Templates')}
          </Button>
        }
      />
    )
  }

  const hasScope = props.rules.some(
    (rule) =>
      rule.include_using_group ||
      rule.include_model_name ||
      rule.include_rule_name
  )

  return (
    <StaticDataTable
      className='@container/records rounded-none border-0'
      scrollLabel={t('Session rules table')}
      tableClassName='table-fixed [&_th]:px-2 [&_th]:text-muted-foreground [&_td]:px-2 [&_td]:py-3 [&_code]:font-mono!'
      headerRowClassName='bg-muted/35 hover:bg-muted/35'
      data={props.rules}
      getRowKey={(rule) => rule.id ?? rule.name}
      columns={[
        {
          id: 'name',
          header: t('Name'),
          className: 'w-[14%]',
          cellClassName:
            'tablet-record:col-span-4! tablet-record:self-center tablet-record:before:hidden!',
          cell: (rule) => (
            <div className='flex min-w-0 flex-col gap-1.5 @max-[60rem]/records:flex-row @max-[60rem]/records:flex-wrap @max-[60rem]/records:items-baseline @max-[60rem]/records:gap-x-2'>
              <TruncatedCell
                tabIndex={0}
                contentClassName='@max-[60rem]/records:font-semibold!'
              >
                {rule.name || '—'}
              </TruncatedCell>
              <div
                className='text-muted-foreground min-w-0'
                data-table-text='secondary'
                aria-label={t('Model Regex')}
              >
                <TruncatedCell
                  tabIndex={0}
                  tooltipContent={
                    (rule.model_regex || []).join('\n') || t('All models')
                  }
                >
                  <code>
                    {(rule.model_regex || []).join(' · ') || t('All models')}
                  </code>
                </TruncatedCell>
              </div>
            </div>
          ),
        },
        {
          id: 'key-sources',
          header: t('Key Sources'),
          className: 'w-[21%]',
          cellClassName: 'tablet-record:col-span-3!',
          cell: (rule) => (
            <div className='flex min-w-0 flex-col gap-1.5'>
              {(rule.key_sources || []).map((source) => (
                <div
                  key={`${source.type}:${source.path || source.key}`}
                  className='flex min-w-0 items-center gap-2'
                >
                  <Badge className='shrink-0'>{source.type}</Badge>
                  <TruncatedCell
                    tabIndex={0}
                    tooltipContent={
                      source.type === 'gjson' ? source.path : source.key
                    }
                  >
                    <code>
                      {source.type === 'gjson' ? source.path : source.key}
                    </code>
                  </TruncatedCell>
                </div>
              ))}
              {!rule.key_sources?.length ? (
                <span className='text-muted-foreground'>—</span>
              ) : null}
            </div>
          ),
        },
        {
          id: 'session',
          header: t('Session behavior'),
          cellClassName: hasScope ? 'tablet-record:col-span-3!' : undefined,
          cell: (rule) => {
            let mode =
              rule.session_mode ||
              (rule.skip_retry_on_failure ? 'strict' : 'prefer')
            let source = t('Rule override')
            if (mode === 'inherit') {
              mode = props.globalSessionMode || 'prefer'
              source = t('Inherit global default')
            }
            if (props.enabled === false) {
              mode = 'off'
              source = t('Disabled globally')
            }
            let icon = ArrowsLeftRightIcon
            if (mode === 'strict') icon = LockKeyIcon
            if (mode === 'off') icon = LinkBreakIcon
            return (
              <div className='flex min-w-0 flex-col gap-1.5'>
                <StatusBadge
                  label={policyLabel(t, mode)}
                  icon={icon}
                  variant='neutral'
                  type='text'
                  copyable={false}
                  className='text-foreground h-auto whitespace-normal [&>span]:overflow-visible [&>span]:text-balance [&>span]:whitespace-normal'
                />
                <span
                  data-table-text='secondary'
                  className='text-muted-foreground whitespace-normal'
                >
                  {source}
                </span>
              </div>
            )
          },
        },
        {
          id: 'ttl',
          mobileHalf: hasScope,
          header: t('TTL'),
          className: 'w-28',
          cellClassName:
            'text-muted-foreground tablet-record:col-[4/-1]! tablet-record:row-start-2',
          cell: (rule) => (
            <span className='inline-block max-w-full whitespace-normal'>
              {rule.ttl_seconds > 0
                ? formatUnitCount(rule.ttl_seconds, 'second', locale)
                : t('Default')}
            </span>
          ),
        },
        {
          id: 'scope',
          hasContent: () => hasScope,
          mobileHalf: true,
          header: t('Scope'),
          className: 'w-24',
          cellClassName: 'tablet-record:col-span-3!',
          cell: (rule) => {
            const items = [
              rule.include_using_group && t('Group'),
              rule.include_model_name && t('Model'),
              rule.include_rule_name && t('Rule'),
            ].filter(Boolean) as string[]
            return (
              <StatusBadgeList
                items={items}
                max={3}
                className='flex-wrap gap-1.5'
                renderItem={(item) => (
                  <Badge appearance='outline'>{item}</Badge>
                )}
              />
            )
          },
        },
        {
          id: 'cache',
          header: t('Cache Entries'),
          className: 'w-44',
          cellClassName:
            'tabular-nums @max-[36rem]/records:col-span-4! tablet-record:flex! tablet-record:items-center tablet-record:gap-3 tablet-record:border-t tablet-record:pt-2! tablet-record:before:mb-0!',
          cell: (rule) => {
            const ruleName = rule.name
            const count = props.cacheStats?.by_rule_name?.[ruleName]
            let unavailableReason = ''
            if (!rule.include_rule_name) {
              unavailableReason = t(
                'This rule shares its cache and cannot be cleared separately.'
              )
            } else if (!props.cacheStats) {
              unavailableReason = t(
                'Cache statistics are unavailable. Refresh to try again.'
              )
            } else if (count === undefined) {
              unavailableReason = t('Save this rule before clearing its cache.')
            } else if (count === 0) {
              unavailableReason = t('No records')
            }
            let countLabel = '—'
            if (!rule.include_rule_name) countLabel = t('N/A')
            else if (count !== undefined) {
              countLabel = formatNumber(count, locale)
            }
            return (
              <div className='flex flex-wrap items-center justify-end gap-2'>
                <span>{countLabel}</span>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <span
                        className='inline-flex'
                        tabIndex={unavailableReason ? 0 : undefined}
                      />
                    }
                  >
                    <Button
                      variant='destructive'
                      size='sm'
                      aria-label={t('Clear cache for {{name}}', {
                        name: rule.name,
                      })}
                      disabled={
                        Boolean(unavailableReason) || props.clearCacheDisabled
                      }
                      onClick={(event) =>
                        props.onClearCache(ruleName, event.currentTarget)
                      }
                    >
                      <EraserIcon aria-hidden='true' />
                      {t('Clear cache')}
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>
                    {unavailableReason || t('Clear cache for this rule')}
                  </TooltipContent>
                </Tooltip>
              </div>
            )
          },
        },
        {
          id: 'actions',
          header: t('Actions'),
          className: 'w-22',
          cellClassName:
            '@max-[36rem]/records:col-span-2! tablet-record:col-[5/-1]! tablet-record:row-start-1',
          cell: (rule) => (
            <div
              role='group'
              aria-label={t('Actions for {{name}}', { name: rule.name })}
              className='flex items-center justify-end gap-0.5'
            >
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      variant='ghost'
                      size='icon'
                      aria-label={t('Edit Rule')}
                      onClick={() => props.onEdit(rule)}
                    >
                      <PencilSimpleIcon aria-hidden='true' />
                    </Button>
                  }
                />
                <TooltipContent>{t('Edit Rule')}</TooltipContent>
              </Tooltip>
              <DataTableRowActionMenu ariaLabel={t('More actions')}>
                <DropdownMenuGroup>
                  <DropdownMenuItem
                    variant='destructive'
                    onClick={() => props.onDelete(rule)}
                  >
                    <TrashIcon aria-hidden='true' />
                    {t('Delete Rule')}
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DataTableRowActionMenu>
            </div>
          ),
        },
      ]}
    />
  )
}
