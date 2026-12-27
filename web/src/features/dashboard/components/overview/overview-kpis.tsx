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
  ChartBarIcon,
  CoinsIcon,
  PlusIcon,
  StackIcon,
  WalletIcon,
} from '@phosphor-icons/react'
import type { UseQueryResult } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { CountUp } from '@/components/count-up'
import { buttonVariants } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { formatChartSpend } from '@/features/dashboard/lib/charts'
import {
  type OverviewPeriod,
  type OverviewWindow,
  relativeChange,
  runwayDays,
  sumUsage,
  type UsageTotals,
} from '@/features/dashboard/lib/overview'
import type { QuotaDataItem } from '@/features/dashboard/types'
import { useSelfQuery } from '@/hooks/use-self-query'
import { useSidebarModuleVisibility } from '@/hooks/use-sidebar-config'
import { toIntlLocale } from '@/i18n/languages'
import {
  formatCompactNumber,
  formatNumber,
  formatWalletAmount,
  formatUnitCount,
} from '@/lib/format'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

const CHANGE_KEYS: Record<OverviewPeriod, string> = {
  '24h': '{{change}} vs previous 24 hours',
  '7d': '{{change}} vs previous 7 days',
  '30d': '{{change}} vs previous 30 days',
}

// Below this many days left the runway reads as a warning.
const LOW_RUNWAY_DAYS = 3
const LONG_RUNWAY_DAYS = 365

function Kpi(props: {
  icon: ReactNode
  label: string
  value: ReactNode
  detail: ReactNode
  valueLoading: boolean
  detailLoading: boolean
  detailClassName?: string
}) {
  return (
    <div className='flex min-w-0 flex-col gap-1.5'>
      <dt className='text-muted-foreground sm:text-ui flex items-center gap-2 text-xs font-medium [&_svg]:size-4'>
        {props.icon}
        {props.label}
      </dt>
      <dd className='min-h-6 font-mono text-lg leading-6 font-semibold tracking-tight wrap-anywhere tabular-nums @sm/overview:text-2xl @sm/overview:leading-8 @min-[60rem]/overview:text-[1.75rem]'>
        {props.valueLoading ? (
          <Skeleton className='mt-1 h-5 w-20 max-w-full sm:h-6 sm:w-24' />
        ) : (
          props.value
        )}
      </dd>
      <dd
        className={cn(
          'text-muted-foreground min-h-4 text-2xs wrap-anywhere @sm/overview:text-xs',
          props.detailClassName
        )}
      >
        {props.detailLoading ? (
          <Skeleton className='mt-0.5 h-3 w-28 max-w-full' />
        ) : (
          props.detail
        )}
      </dd>
    </div>
  )
}

function Unavailable() {
  const { t } = useTranslation()
  return (
    <>
      <span aria-hidden='true'>—</span>
      <span className='sr-only'>{t('Unavailable')}</span>
    </>
  )
}

/**
 * The four figures the overview opens with: the balance and how long it
 * lasts, then the period's spend, requests and tokens with their change
 * against the same length of time before.
 */
export function OverviewKpis(props: {
  period: OverviewPeriod
  window: OverviewWindow
  usage: UseQueryResult<QuotaDataItem[]>
  previousUsage: UseQueryResult<QuotaDataItem[]>
  /** Usage statistics are switched off on the server. */
  statsOff: boolean
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const signInUser = useAuthStore((state) => state.auth.user)
  const isVisible = useSidebarModuleVisibility()
  // Read a fresh balance on every visit; the sidebar balance shares this
  // entry. The sign-in snapshot stands in only when the read fails.
  const selfQuery = useSelfQuery({ staleTime: 0 })
  const balance = Number(
    selfQuery.data?.quota ??
      (selfQuery.isError ? signInUser?.quota : Number.NaN)
  )
  const hasBalance = Number.isFinite(balance)
  // Size the count from the final amount so the top-up button stays put
  // while the displayed digits change.
  const balanceLength = hasBalance
    ? formatWalletAmount(balance, locale, 6).length
    : 1
  // Nothing spent and nothing left: the balance was never funded, which is
  // the start of an account rather than an alarm.
  const neverFunded =
    Number(
      selfQuery.data?.used_quota ??
        (selfQuery.isError ? signInUser?.used_quota : Number.NaN)
    ) === 0

  const current = props.usage.data ? sumUsage(props.usage.data) : undefined
  const previous = props.previousUsage.data
    ? sumUsage(props.previousUsage.data)
    : undefined
  const usageLoading = !props.statsOff && props.usage.isPending
  const usageFailed = !props.statsOff && props.usage.isError
  const changeLoading =
    usageLoading || (!props.statsOff && props.previousUsage.isPending)
  const percent = new Intl.NumberFormat(locale, {
    style: 'percent',
    maximumFractionDigits: 0,
    signDisplay: 'exceptZero',
  })

  const changeDetail = (pick: (totals: UsageTotals) => number) => {
    if (props.statsOff) return t('Usage statistics are off')
    if (usageFailed) return t('Failed to load')
    if (!current || !previous) {
      return props.previousUsage.isError ? t('Change unavailable') : null
    }
    const change = relativeChange(pick(current), pick(previous))
    // Nothing before to compare with: no change to state.
    if (change === null) return null
    return t(CHANGE_KEYS[props.period], { change: percent.format(change) })
  }
  const usageValue = (
    value: number | undefined,
    format: (n: number) => string
  ) =>
    props.statsOff || usageFailed || value === undefined ? (
      <Unavailable />
    ) : (
      <CountUp value={value} format={format} />
    )

  const runway = current
    ? runwayDays(balance, current.quota, props.window.days)
    : null
  // Without a balance (it shows as unavailable) there is no runway to state.
  let runwayText: ReactNode = null
  let runwayTone: string | undefined
  if (!hasBalance) {
    runwayText = null
  } else if (balance <= 0 && neverFunded) {
    runwayText = t('Not topped up yet')
  } else if (balance <= 0) {
    runwayText = t('Balance depleted')
    runwayTone = 'text-destructive'
  } else if (props.statsOff || !current) {
    runwayText = t('No usage data')
  } else if (runway === null) {
    runwayText = t('No spend in this period')
  } else if (runway < 1) {
    runwayText = t('Less than 1 day left')
    runwayTone = 'text-warning-text'
  } else if (runway > LONG_RUNWAY_DAYS) {
    runwayText = t('Enough for over a year')
  } else {
    runwayText = t('Enough for about {{duration}}', {
      duration: formatUnitCount(Math.floor(runway), 'day', locale),
    })
    if (runway < LOW_RUNWAY_DAYS) runwayTone = 'text-warning-text'
  }

  return (
    <section className='grid gap-4 @min-[60rem]/overview:grid-cols-3'>
      <div className='corners bg-brand-subtle border-brand-border flex min-w-0 flex-wrap items-center gap-x-2 gap-y-3 rounded-lg border p-4 @min-[64rem]/overview:px-5'>
        <dl
          aria-busy={selfQuery.isPending}
          className='@container/balance min-w-0 grow [&_dd:first-of-type]:leading-8'
          style={{ flexBasis: `${Math.max(9, balanceLength * 0.625)}rem` }}
        >
          <Kpi
            icon={<WalletIcon />}
            label={t('Balance')}
            value={
              hasBalance ? (
                <span
                  style={{
                    fontSize: `clamp(0.875rem, ${160 / balanceLength}cqi, 1.65rem)`,
                  }}
                >
                  <CountUp
                    value={balance}
                    format={(quota) => formatWalletAmount(quota, locale, 6)}
                  />
                </span>
              ) : (
                <Unavailable />
              )
            }
            detail={runwayText}
            detailClassName={runwayTone}
            valueLoading={selfQuery.isPending}
            detailLoading={selfQuery.isPending || usageLoading}
          />
        </dl>
        {isVisible('/wallet') && (
          <Link
            to='/wallet'
            className={cn(
              buttonVariants(),
              'gap-1 px-2 has-data-[icon=inline-start]:pl-2'
            )}
          >
            <PlusIcon aria-hidden='true' data-icon='inline-start' />
            {t('Top up')}
          </Link>
        )}
      </div>
      <dl
        aria-busy={usageLoading}
        className='bg-card grid min-w-0 grid-cols-3 divide-x rounded-lg border py-4 @max-sm/overview:text-center @min-[60rem]/overview:col-span-2 @max-sm/overview:[&_dd:first-of-type]:text-sm @max-[22rem]/overview:[&_dd:first-of-type]:text-xs @max-sm/overview:[&_dt]:justify-center @max-sm/overview:[&_svg]:hidden [&>div]:px-1.5 @sm/overview:[&>div]:px-4 @min-[60rem]/overview:[&>div]:px-6'
      >
        <Kpi
          icon={<CoinsIcon />}
          label={t('Spend')}
          value={usageValue(current?.quota, (quota) =>
            formatChartSpend(quota, locale)
          )}
          detail={changeDetail((totals) => totals.quota)}
          valueLoading={usageLoading}
          detailLoading={changeLoading}
        />
        <Kpi
          icon={<ChartBarIcon />}
          label={t('Requests')}
          value={usageValue(current?.count, (count) =>
            formatNumber(count, locale)
          )}
          detail={changeDetail((totals) => totals.count)}
          valueLoading={usageLoading}
          detailLoading={changeLoading}
        />
        <Kpi
          icon={<StackIcon />}
          label={t('Tokens')}
          value={usageValue(current?.tokens, (tokens) =>
            formatCompactNumber(tokens, locale)
          )}
          detail={changeDetail((totals) => totals.tokens)}
          valueLoading={usageLoading}
          detailLoading={changeLoading}
        />
      </dl>
    </section>
  )
}
