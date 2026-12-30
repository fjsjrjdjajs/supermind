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

import { formatResetPeriod } from '../lib'
import type { SubscriptionPlan } from '../types'

export function PlanResetPeriod({ plan }: { plan: SubscriptionPlan }) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const full = formatResetPeriod(plan, t, locale)
  if (plan.quota_reset_period !== 'custom') return full
  const compact = formatResetPeriod(plan, t, locale, 'clock')
  if (compact.length >= full.length) return full
  return (
    <span className='whitespace-nowrap tabular-nums' title={full}>
      <span aria-hidden='true'>{compact}</span>
      <span className='sr-only'>{full}</span>
    </span>
  )
}
