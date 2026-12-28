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
import { useNavigate, useSearch } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { SectionPageLayout } from '@/components/layout'
import { LoadingState } from '@/components/loading-state'

import {
  MarketShareSection,
  ModelsSection,
  PulseSection,
  RankingsHero,
} from './components'
import { useRankings } from './hooks/use-rankings'
import { RANKING_PERIOD_LABEL_KEYS } from './lib/format'
import type { RankingPeriod } from './types'

const VALID_PERIODS = new Set<RankingPeriod>(['today', 'week', 'month', 'year'])

export function Rankings() {
  const { t } = useTranslation()
  const search = useSearch({ from: '/_authenticated/rankings/' })
  const navigate = useNavigate()

  const period: RankingPeriod = VALID_PERIODS.has(
    search.period as RankingPeriod
  )
    ? (search.period as RankingPeriod)
    : 'week'

  const rankingsQuery = useRankings(period)
  const snapshot = rankingsQuery.data?.data
  const displayedPeriod = rankingsQuery.data?.period ?? period
  const displayedLabel = t(RANKING_PERIOD_LABEL_KEYS[displayedPeriod])

  const handlePeriodChange = (next: RankingPeriod) => {
    navigate({
      to: '/rankings',
      search: (prev) => ({ ...prev, period: next }),
    })
  }

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>{t('Rankings')}</SectionPageLayout.Title>
      <SectionPageLayout.Content>
        <div className='flex flex-col gap-6'>
          <RankingsHero period={period} onPeriodChange={handlePeriodChange} />

          {rankingsQuery.isPlaceholderData && (
            <LoadingState
              inline
              size='sm'
              message={t(
                'Showing rankings for {{period}} while the selected period loads.',
                { period: displayedLabel }
              )}
            />
          )}
          {rankingsQuery.isLoading && (
            <div role='status' className='bg-card rounded-lg border'>
              <LoadingState />
            </div>
          )}
          {!rankingsQuery.isLoading && !snapshot && (
            <div role='alert' className='bg-card rounded-lg border'>
              <ErrorState
                title={t('Unable to load rankings')}
                onRetry={() => void rankingsQuery.refetch()}
                description={
                  rankingsQuery.error instanceof Error
                    ? rankingsQuery.error.message
                    : t('Unable to load rankings data')
                }
              />
            </div>
          )}
          {!rankingsQuery.isLoading && snapshot && (
            <div
              className='flex flex-col gap-6'
              aria-busy={rankingsQuery.isPlaceholderData}
            >
              <ModelsSection
                history={snapshot.models_history}
                rows={snapshot.models}
                period={displayedPeriod}
              />

              <MarketShareSection
                history={snapshot.vendor_share_history}
                rows={snapshot.vendors}
                period={displayedPeriod}
              />

              <PulseSection
                period={displayedPeriod}
                periodLabel={displayedLabel}
                models={snapshot.models}
                movers={snapshot.top_movers}
                droppers={snapshot.top_droppers}
              />
            </div>
          )}
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
