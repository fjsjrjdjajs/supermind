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
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { IconBadge } from '@/components/ui/icon-badge'
import { toIntlLocale } from '@/i18n/languages'

import { formatTokens } from '../lib/format'

export function RankingChartHeader(props: {
  icon: ReactNode
  title: string
  description: string
  totalTokens: number
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  return (
    <header className='grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 border-b p-4 sm:gap-y-0.5 sm:px-5'>
      <IconBadge tone='neutral' size='sm' className='sm:row-span-2'>
        {props.icon}
      </IconBadge>
      <h2 className='text-ui font-semibold sm:self-end'>{props.title}</h2>
      <p className='text-muted-foreground col-span-full row-start-2 text-xs text-pretty sm:col-span-1 sm:col-start-2 sm:self-start'>
        {props.description} <span className='whitespace-nowrap'>· UTC</span>
      </p>
      <div className='col-start-3 row-start-1 text-right sm:row-span-2'>
        <div className='font-mono text-lg font-semibold tabular-nums'>
          {formatTokens(props.totalTokens, locale)}
        </div>
        <div className='text-muted-foreground text-xs'>{t('Tokens')}</div>
      </div>
    </header>
  )
}
