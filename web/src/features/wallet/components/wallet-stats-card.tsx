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
import { ChartBarIcon, CoinsIcon, WalletIcon } from '@phosphor-icons/react'
import { useTranslation } from 'react-i18next'

import { Skeleton } from '@/components/ui/skeleton'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber, formatWalletAmount } from '@/lib/format'

import type { UserWalletData } from '../types'

const statsGrid = 'grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4'
const statCell = 'min-w-0 rounded-lg border p-4 sm:px-5'
const balanceCell =
  'corners col-span-2 bg-brand-subtle border-brand-border sm:col-span-1'

interface WalletStatsCardProps {
  user: UserWalletData | null
  loading?: boolean
}

export function WalletStatsCard(props: WalletStatsCardProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const stats: {
    icon: typeof WalletIcon
    label: string
    value: string
    description: string
    primary?: boolean
  }[] = [
    {
      icon: WalletIcon,
      label: t('Current Balance'),
      value: formatWalletAmount(props.user?.quota ?? 0, locale, 6),
      description: t('Available for requests'),
      primary: true,
    },
    {
      icon: CoinsIcon,
      label: t('Total spend'),
      value: formatWalletAmount(props.user?.used_quota ?? 0, locale, 6),
      description: t('Spent on requests, all time'),
    },
    {
      icon: ChartBarIcon,
      label: t('API Requests'),
      value: formatNumber(props.user?.request_count ?? 0, locale),
      description: t('Total requests made'),
    },
  ]

  // Labels and descriptions are static, so the loading state keeps them and
  // only stands in for the numbers: the card keeps its size when they arrive.
  return (
    <dl className={statsGrid} aria-busy={props.loading || undefined}>
      {stats.map((item) => (
        <div
          key={item.label}
          className={`${statCell} ${item.primary ? balanceCell : 'bg-card'}`}
        >
          <dt className='text-muted-foreground sm:text-ui flex items-center gap-2 text-xs font-medium wrap-anywhere'>
            <item.icon className='size-4 shrink-0 max-sm:hidden' />
            {item.label}
          </dt>

          <dd className='mt-1.5 font-mono text-lg font-semibold tracking-tight wrap-anywhere tabular-nums sm:text-2xl xl:text-[1.75rem]'>
            {props.loading ? (
              <Skeleton className='inline-block h-[0.8em] w-24 max-w-full align-middle' />
            ) : (
              item.value
            )}
            <span className='text-muted-foreground mt-1 hidden font-sans text-xs font-normal tracking-normal md:block'>
              {item.description}
            </span>
          </dd>
        </div>
      ))}
    </dl>
  )
}
