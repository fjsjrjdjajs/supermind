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
import { formatPercent } from '@/lib/format'
import { cn } from '@/lib/utils'

type GrowthTextProps = {
  value: number
  className?: string
}

/**
 * Render a period-over-period growth percent as `↑303%`, `↓12.4%`, or
 * `0%` (when no change). The arrow is encoded in the text so the value
 * still aligns inside a tabular column.
 */
export function GrowthText(props: GrowthTextProps) {
  const { i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const v = props.value
  if (!Number.isFinite(v) || v === 0) {
    return (
      <span
        className={cn(
          'text-muted-foreground font-mono tabular-nums',
          props.className
        )}
      >
        {formatPercent(0, locale)}
      </span>
    )
  }
  const isUp = v > 0
  return (
    <span
      className={cn(
        'font-mono tabular-nums',
        isUp ? 'text-success' : 'text-destructive',
        props.className
      )}
    >
      {isUp ? '↑' : '↓'}
      {formatPercent(
        Number(Math.abs(v).toFixed(Math.abs(v) >= 100 ? 0 : 1)),
        locale
      )}
    </span>
  )
}
