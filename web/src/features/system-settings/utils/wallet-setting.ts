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
import i18next from 'i18next'
import type { RefinementCtx } from 'zod'

import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

// The limit is expressed in the field's own units, either raw quota or USD.
export function validateWalletSetting(
  ctx: RefinementCtx,
  key: string,
  value: number,
  maximum: number,
  minimum = 0
): void {
  let message: string
  if (!Number.isInteger(value)) {
    message = i18next.t('Enter a whole number')
  } else if (value < minimum) {
    message = i18next.t('Must be at least {{min}}', { min: minimum })
  } else if (value > maximum) {
    const locale = toIntlLocale(i18next.resolvedLanguage || i18next.language)
    message = i18next.t('Must be at most {{max}}', {
      max: formatNumber(maximum, locale),
    })
  } else {
    return
  }
  ctx.addIssue({ code: 'custom', path: [key], message })
}
