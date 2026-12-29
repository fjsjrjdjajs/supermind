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
import type { TextLengthState } from '@/lib/text-length'
import { cn } from '@/lib/utils'

export function CharacterCount({
  length,
  id,
}: {
  length: TextLengthState
  id: string
}) {
  const { i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  return (
    <span
      id={id}
      className={cn(
        'ms-auto shrink-0 font-mono text-xs tabular-nums',
        length.overLimit ? 'text-destructive' : 'text-muted-foreground'
      )}
    >
      {formatNumber(length.current, locale)} /{' '}
      {formatNumber(length.max, locale)}
    </span>
  )
}

export function TextLimitError({ length }: { length: TextLengthState }) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  return t('Maximum {{max}} characters. Entered {{current}} ({{over}} over).', {
    max: formatNumber(length.max, locale),
    current: formatNumber(length.current, locale),
    over: formatNumber(length.current - length.max, locale),
  })
}
