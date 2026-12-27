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

import { QuotaDetailsPopover } from '@/components/quota-details-popover'
import { Progress } from '@/components/ui/progress'
import { toIntlLocale } from '@/i18n/languages'
import { getCurrencyDisplay } from '@/lib/currency'
import { formatWalletAmount } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { API_KEY_STATUS } from '../constants'
import { getEffectiveApiKeyStatus } from '../lib'
import type { ApiKey } from '../types'

type ApiKeyQuotaCellProps = {
  apiKey: ApiKey
  now: number
  variant?: 'table' | 'card'
}

export function ApiKeyQuotaCell(props: ApiKeyQuotaCellProps) {
  const { t, i18n } = useTranslation()
  useSystemConfigStore((state) => state.config.currency)
  const { meta: currency } = getCurrencyDisplay()
  const quotaUnit = currency.kind === 'tokens' ? t('Tokens') : currency.symbol
  const used = props.apiKey.used_quota
  const remaining = props.apiKey.remain_quota
  const total = used + remaining
  const hasProgress = !props.apiKey.unlimited_quota && total > 0
  const percentage = hasProgress
    ? Math.min(100, Math.max(0, (remaining / total) * 100))
    : 0
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const formattedUsed = formatWalletAmount(used, locale, 6, false)
  const formattedRemaining = formatWalletAmount(remaining, locale, 6, false)
  const formattedTotal = formatWalletAmount(total, locale, 6, false)
  const formattedPercentage = new Intl.NumberFormat(locale, {
    maximumFractionDigits: 1,
  }).format(percentage)
  const isInactive =
    getEffectiveApiKeyStatus(props.apiKey, props.now) !== API_KEY_STATUS.ENABLED
  let progressColor = 'text-success'
  if (isInactive) progressColor = 'text-subtle-foreground'
  else if (percentage <= 10) progressColor = 'text-destructive'
  else if (percentage <= 30) progressColor = 'text-warning-text'
  const usageDescription = `${t('Used amount')} ${formattedUsed}`
  const remainingDescription = hasProgress
    ? `${t('Remaining')} ${formattedRemaining}; ${t('Remaining percentage')} ${formattedPercentage}%`
    : `${t('Remaining')} ${formattedRemaining}`
  const triggerLabel = props.apiKey.unlimited_quota
    ? `${t('No limit')}; ${usageDescription}`
    : `${remainingDescription}; ${usageDescription}`

  const details = []
  if (!props.apiKey.unlimited_quota) {
    details.push({ label: t('Remaining'), value: formattedRemaining })
  }
  details.push({ label: t('Used amount'), value: formattedUsed })
  if (!props.apiKey.unlimited_quota) {
    details.push({ label: t('Total limit'), value: formattedTotal })
  }
  if (hasProgress) {
    details.push({
      label: t('Remaining percentage'),
      value: `${formattedPercentage}%`,
    })
  }

  return (
    <QuotaDetailsPopover
      title={`${t('Key limit')} (${quotaUnit})`}
      triggerLabel={
        props.variant === 'card'
          ? `${t('Key limit')} (${quotaUnit}); ${triggerLabel}`
          : triggerLabel
      }
      details={details}
      description={
        props.apiKey.unlimited_quota
          ? t(
              'This API key has no limit. Requests still need money on the balance or an active subscription.'
            )
          : t(
              'Total = used + remaining. It is not an initial allocation or a periodic budget; changing the remaining limit changes the total and percentage.'
            )
      }
      className={
        // In the table the two amounts sit side by side at their own width
        // and the bar spans them, instead of spreading over a fixed 180 px.
        props.variant === 'card' ? 'space-y-2.5' : 'w-fit space-y-1.5'
      }
      triggerClassName={props.variant === 'card' ? 'py-0' : undefined}
      afterTrigger={
        !props.apiKey.unlimited_quota && (
          <Progress
            value={percentage}
            aria-label={t('Remaining percentage')}
            className={cn(
              'w-full [&_[data-slot=progress-indicator]]:bg-current',
              progressColor
            )}
          />
        )
      }
    >
      <span
        data-slot='api-key-quota-values'
        className={cn(
          'grid items-baseline gap-y-1 text-sm',
          props.variant === 'card'
            ? 'w-full min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-2'
            : 'grid-cols-[max-content_max-content] justify-between gap-x-3'
        )}
      >
        {props.variant === 'card' && (
          <span className='text-muted-foreground'>
            {t('Remaining')}
            <span className='ml-1'>({quotaUnit})</span>
          </span>
        )}
        <span
          className={cn(
            'min-w-0 truncate',
            props.variant === 'card'
              ? 'text-right text-sm leading-5 font-normal'
              : 'text-left font-medium',
            !props.apiKey.unlimited_quota && 'tabular-nums',
            !props.apiKey.unlimited_quota &&
              remaining < 0 &&
              'text-destructive',
            remaining === 0 &&
              !props.apiKey.unlimited_quota &&
              'text-muted-foreground'
          )}
        >
          {props.apiKey.unlimited_quota ? t('No limit') : formattedRemaining}
        </span>
        {props.variant === 'card' && (
          <span className='text-muted-foreground'>{t('Used amount')}</span>
        )}
        <span
          className={cn(
            'text-muted-foreground min-w-0 truncate text-right tabular-nums',
            props.variant === 'card' && 'text-sm leading-5 font-normal'
          )}
        >
          {formattedUsed}
        </span>
      </span>
    </QuotaDetailsPopover>
  )
}
