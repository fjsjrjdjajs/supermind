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

import { ModelIcon } from '@/components/model-icon'
import { toIntlLocale } from '@/i18n/languages'
import { cn } from '@/lib/utils'

import { formatTokens } from '../lib/format'
import type { ModelRanking, RankingPeriod } from '../types'
import { ModelLink, VendorLink } from './entity-links'
import { GrowthText } from './growth-text'

type ModelLeaderboardProps = {
  period: RankingPeriod
  rows: ModelRanking[]
  /** Density variant. `compact` is used inside per-category sections; the
   * default fits the larger overall "Top Models" section. */
  variant?: 'default' | 'compact'
  /** Optional cap (rows beyond this are dropped). */
  limit?: number
}

/**
 * Two-column model leaderboard list: "rank · model
 * (with vendor below) · tokens (with growth below)" rendering. Splits
 * `rows` evenly between the two columns so the visual rhythm matches a
 * single ranked list rather than two independent lists.
 *
 * Both the model name and vendor name are clickable: model jumps to
 * `/pricing/{modelName}` and vendor jumps to `/pricing?vendor={vendor}`.
 */
export function ModelLeaderboard(props: ModelLeaderboardProps) {
  const limited = props.limit ? props.rows.slice(0, props.limit) : props.rows
  const half = Math.ceil(limited.length / 2)
  const left = limited.slice(0, half)
  const right = limited.slice(half)
  const variant = props.variant ?? 'default'

  if (limited.length === 0) {
    return null
  }

  return (
    <div className='grid grid-cols-1 gap-x-8 md:grid-cols-2'>
      <ModelList period={props.period} rows={left} variant={variant} />
      {right.length > 0 && (
        <ModelList period={props.period} rows={right} variant={variant} />
      )}
    </div>
  )
}

function ModelList(props: {
  period: RankingPeriod
  rows: ModelRanking[]
  variant: 'default' | 'compact'
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const compact = props.variant === 'compact'
  return (
    <ol
      start={props.rows[0]?.rank}
      className='divide-border/70 @container/leaders divide-y'
    >
      {props.rows.map((row) => (
        <li
          key={row.model_name}
          className={cn(
            'grid grid-cols-[auto_auto_minmax(0,1fr)] items-center gap-x-2 gap-y-1 @sm/leaders:flex @sm/leaders:gap-3',
            compact ? 'py-2' : 'py-2.5'
          )}
        >
          <span
            className={cn(
              'inline-grid size-7 shrink-0 place-items-center rounded-md border font-mono text-xs tabular-nums text-muted-foreground',
              row.rank === 1 && 'border-border-strong bg-muted text-foreground'
            )}
          >
            {row.rank}
          </span>
          <ModelIcon
            name={row.model_name}
            vendorIcon={row.vendor_icon}
            size={compact ? 20 : 22}
          />
          <div className='min-w-0 flex-1'>
            <ModelLink
              period={props.period}
              modelName={row.model_name}
              className={cn(
                'text-foreground block font-mono text-xs font-medium wrap-anywhere',
                !compact && '@sm/leaders:text-sm'
              )}
            >
              {row.model_name}
            </ModelLink>
            <p
              className={
                compact
                  ? 'text-muted-foreground text-2xs'
                  : 'text-muted-foreground text-xs'
              }
            >
              <VendorLink
                vendor={row.vendor}
                className='landscape-phone:whitespace-normal! block wrap-anywhere md:truncate'
              />
            </p>
          </div>
          <div className='col-start-3 flex shrink-0 flex-wrap items-baseline gap-x-2 @sm/leaders:block @sm/leaders:text-right'>
            <div
              className={cn(
                'text-foreground font-mono text-xs font-semibold tabular-nums',
                !compact && '@sm/leaders:text-sm'
              )}
            >
              {compact
                ? formatTokens(row.total_tokens, locale)
                : t('Tokens: {{number}}', {
                    number: formatTokens(row.total_tokens, locale),
                  })}
            </div>
            {/* A model without usage in the previous period has no growth to
                compare; the server reports it as 100%, which reads as "doubled". */}
            {row.previous_rank === undefined && row.growth_pct > 0 ? (
              <span className='text-success text-2xs font-medium'>
                {t('New')}
              </span>
            ) : (
              <GrowthText value={row.growth_pct} className='text-2xs' />
            )}
          </div>
        </li>
      ))}
    </ol>
  )
}
