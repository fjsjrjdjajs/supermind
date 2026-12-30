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
import { TrendDownIcon, TrendUpIcon } from '@phosphor-icons/react'
import { useTranslation } from 'react-i18next'

import { ModelIcon } from '@/components/model-icon'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import type { ModelRanking, RankingMover, RankingPeriod } from '../types'
import { ModelLink, VendorLink } from './entity-links'

type PulseSectionProps = {
  period: RankingPeriod
  periodLabel: string
  models: ModelRanking[]
  movers: RankingMover[]
  droppers: RankingMover[]
}

export function PulseSection(props: PulseSectionProps) {
  const { t } = useTranslation()
  let emptyReason: string | undefined
  if (props.models.length === 0) {
    emptyReason = t('No token usage was recorded for this period.')
  } else if (
    !props.movers.length &&
    !props.droppers.length &&
    props.models.every((model) => model.previous_rank === undefined)
  ) {
    emptyReason = t(
      'The models shown in the leaderboard had no rank in the previous period.'
    )
  }

  return (
    <section className='space-y-3'>
      <header>
        <h2 className='text-ui font-semibold'>{t('Changes in model rank')}</h2>
        <p className='text-muted-foreground mt-1 text-sm'>
          {t(
            'Models are ranked by token usage in each period ({{period}}). Only models ranked in both the latest and previous periods can move.',
            { period: props.periodLabel }
          )}
        </p>
        {emptyReason && <p className='mt-1 text-sm'>{emptyReason}</p>}
      </header>
      <div className='grid grid-cols-1 gap-4 lg:grid-cols-2'>
        <PulseCard period={props.period} direction='up' rows={props.movers} />
        <PulseCard
          period={props.period}
          direction='down'
          rows={props.droppers}
        />
      </div>
    </section>
  )
}

function PulseCard(props: {
  period: RankingPeriod
  direction: 'up' | 'down'
  rows: RankingMover[]
}) {
  const { t, i18n } = useTranslation()
  const up = props.direction === 'up'
  const Icon = up ? TrendUpIcon : TrendDownIcon
  const tone = up ? 'text-success' : 'text-destructive'
  const locale = toIntlLocale(i18n.language)
  return (
    <div className='bg-card overflow-hidden rounded-lg border'>
      <header className='border-b px-4 py-3'>
        <h3 className='text-foreground text-ui inline-flex items-center gap-2 font-semibold'>
          <Icon aria-hidden='true' className={cn('size-4', tone)} />
          {up ? t('Trending up') : t('Trending down')}
        </h3>
      </header>
      {props.rows.length === 0 ? (
        <Empty className='py-6'>
          <EmptyDescription>
            {up ? t('No models moved up') : t('No models moved down')}
          </EmptyDescription>
        </Empty>
      ) : (
        <ul className='divide-border/70 divide-y py-1'>
          {props.rows.map((row) => {
            const previous = formatNumber(
              row.current_rank + row.rank_delta,
              locale
            )
            const current = formatNumber(row.current_rank, locale)
            return (
              <li
                key={row.model_name}
                className='flex items-center gap-3 px-4 py-2'
              >
                <ModelIcon
                  name={row.model_name}
                  vendorIcon={row.vendor_icon}
                  size={20}
                />
                <div className='min-w-0 flex-1'>
                  <ModelLink
                    period={props.period}
                    modelName={row.model_name}
                    className='text-foreground block truncate font-mono text-xs font-medium'
                  />
                  <p className='text-muted-foreground text-2xs truncate'>
                    <VendorLink vendor={row.vendor} />
                  </p>
                </div>
                <span
                  className={cn(
                    'shrink-0 font-mono text-xs font-semibold tabular-nums',
                    tone
                  )}
                >
                  <span aria-hidden='true'>
                    #{previous} → #{current}
                  </span>
                  <span className='sr-only'>
                    {t('Rank changed from {{previous}} to {{current}}', {
                      previous,
                      current,
                    })}
                  </span>
                </span>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
