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
import { StatusBadge } from '@/components/status-badge'
import { toIntlLocale } from '@/i18n/languages'
import { getCurrencyDisplay } from '@/lib/currency'
import { formatWalletAmount } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useSystemConfigStore } from '@/stores/system-config-store'

type UserQuotaCellProps = {
  remaining: number
  used: number
}

export function UserQuotaCell(props: UserQuotaCellProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  useSystemConfigStore((state) => state.config.currency)

  const { meta: currency } = getCurrencyDisplay()
  // Amounts carry their currency sign; token counts name their unit here.
  const detailsTitle =
    currency.kind === 'tokens'
      ? `${t('Balance')} (${t('Tokens')})`
      : t('Balance')
  const hasQuota = props.remaining !== 0 || props.used !== 0
  // With the currency sign, as every other admin table shows money.
  const formattedRemaining = formatWalletAmount(props.remaining, locale, 6)
  const formattedUsed = formatWalletAmount(props.used, locale, 6)

  return (
    <QuotaDetailsPopover
      title={detailsTitle}
      triggerClassName='in-data-[slot=table-cell]:justify-center-safe in-data-[slot=table-cell]:text-center'
      triggerLabel={
        hasQuota
          ? `${t('Available Balance')} ${formattedRemaining}; ${t('Used amount')} ${formattedUsed}`
          : t('No balance')
      }
      details={[
        { label: t('Available Balance'), value: formattedRemaining },
        { label: t('Total Used'), value: formattedUsed },
      ]}
    >
      {hasQuota ? (
        <span className='grid min-w-0 grid-cols-1 gap-y-1 text-sm wrap-anywhere whitespace-normal tabular-nums'>
          <span
            className={cn(
              props.remaining < 0 && 'text-destructive',
              props.remaining === 0 && 'text-muted-foreground'
            )}
          >
            {formattedRemaining}
          </span>{' '}
          {/* The spaces keep the visible words apart in the button's text, so
              the accessible name above contains them (WCAG 2.5.3). Grid and
              flex layout does not render them. */}
          <span
            data-table-text='secondary'
            className='text-muted-foreground flex flex-wrap items-baseline gap-x-1 text-xs font-normal in-data-[slot=table-cell]:justify-center-safe'
          >
            <span>{t('Used amount')}</span>{' '}
            <span className='text-foreground font-medium tabular-nums'>
              {formattedUsed}
            </span>
          </span>
        </span>
      ) : (
        <StatusBadge
          label={t('No balance')}
          variant='neutral'
          copyable={false}
          className='font-normal'
        />
      )}
    </QuotaDetailsPopover>
  )
}
