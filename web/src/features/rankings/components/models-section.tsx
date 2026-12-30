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
import { ChartBarIcon, TrophyIcon } from '@phosphor-icons/react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { ChartViewport } from '@/features/dashboard/components/ui/chart-viewport'
import { SeriesChart } from '@/features/dashboard/components/ui/series-chart'
import { toIntlLocale } from '@/i18n/languages'
import { useChartTheme } from '@/lib/use-chart-theme'

import { buildModelHistorySpec } from '../lib/model-history-chart'
import type { ModelHistorySeries, ModelRanking, RankingPeriod } from '../types'
import { ModelLeaderboard } from './model-leaderboard'
import { RankingChartHeader, RankingHistory } from './ranking-chart-header'

const PERIOD_DESCRIPTIONS: Record<RankingPeriod, string> = {
  today: 'Hourly token usage by model across the last 24 hours',
  week: 'Daily token usage by model across the last 7 days',
  month: 'Daily token usage by model across the last 30 days',
  year: 'Weekly token usage by model across the past year',
}

type ModelsSectionProps = {
  history: ModelHistorySeries
  rows: ModelRanking[]
  period: RankingPeriod
}

/**
 * Combined "Top Models" card: a stacked bar chart showing token usage by
 * model over time, paired below with a two-column LLM Leaderboard. The
 * chart anchors the eye while the leaderboard provides the detailed key.
 */
export function ModelsSection(props: ModelsSectionProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { themeName, themeReady, colors } = useChartTheme()

  const totalTokens = useMemo(
    () => props.history.models.reduce((s, model) => s + model.total, 0),
    [props.history.models]
  )

  const modelIcons = useMemo(
    () => new Map(props.rows.map((row) => [row.model_name, row.vendor_icon])),
    [props.rows]
  )

  const spec = useMemo(
    () =>
      buildModelHistorySpec({
        history: props.history,
        period: props.period,
        colors,
        locale,
        t,
        now: Date.now(),
      }),
    [props.history, props.period, colors, locale, t]
  )

  return (
    <section className='bg-card min-w-0 overflow-hidden rounded-lg border'>
      {/* Chart block ----------------------------------------------------- */}
      <RankingChartHeader
        icon={<ChartBarIcon />}
        title={t('Top Models')}
        description={t(PERIOD_DESCRIPTIONS[props.period])}
        totalTokens={totalTokens}
      />

      <RankingHistory label={t('Token usage over time')}>
        <ChartViewport
          label={t('Top Models')}
          loading={!themeReady && Boolean(spec)}
          empty={!spec}
          emptyMessage={t('No history data available')}
          className='h-auto sm:h-auto'
        >
          {themeReady && spec && (
            <SeriesChart
              key={props.period}
              field='model'
              modelIcons={modelIcons}
              spec={spec}
              theme={themeName}
              accent={colors.series[0]}
            />
          )}
        </ChartViewport>
      </RankingHistory>

      {/* Leaderboard block ----------------------------------------------- */}
      <div className='border-t'>
        <header className='px-5 pt-4 pb-2'>
          <h3 className='text-foreground text-ui inline-flex items-center gap-2 font-semibold'>
            <TrophyIcon
              aria-hidden='true'
              className='text-muted-foreground size-3.5'
            />
            {t('LLM Leaderboard')}
          </h3>
          <p className='text-muted-foreground mt-0.5 text-xs'>
            {t('Compare the most popular models on the platform')}
          </p>
        </header>
        {props.rows.length === 0 ? (
          <div className='text-muted-foreground px-5 py-8 text-center text-sm'>
            {t('No models match the selected filters')}
          </div>
        ) : (
          <div className='px-5 pt-1 pb-4'>
            <ModelLeaderboard period={props.period} rows={props.rows} />
          </div>
        )}
      </div>
    </section>
  )
}
