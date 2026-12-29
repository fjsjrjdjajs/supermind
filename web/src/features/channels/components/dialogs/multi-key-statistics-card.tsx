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

import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

type StatisticsCardProps = {
  label: string
  count: number
  total: number
}

export function StatisticsCard({ label, count, total }: StatisticsCardProps) {
  const { i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  return (
    <div className='flex min-w-0 items-center justify-between gap-x-2 px-3 py-1.5 sm:flex-col sm:items-start sm:gap-y-1 sm:py-3'>
      <span className='text-muted-foreground text-xs leading-snug'>
        {label}
      </span>
      <span className='text-muted-foreground shrink-0 text-xs tabular-nums sm:text-sm'>
        <span className='text-foreground text-sm font-semibold sm:text-xl'>
          {formatNumber(count, locale)}
        </span>
        {' / '}
        {formatNumber(total, locale)}
      </span>
    </div>
  )
}
