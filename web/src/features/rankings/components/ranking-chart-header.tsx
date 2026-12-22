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

import { formatTokens } from '../lib/format'

export function RankingChartHeader(props: {
  icon: ReactNode
  title: string
  description: string
  totalTokens: number
}) {
  const { t } = useTranslation()
  return (
    <header className='flex items-center justify-between gap-3 border-b p-4 sm:px-5'>
      <div className='flex min-w-0 items-center gap-2'>
        <IconBadge tone='neutral' size='sm'>
          {props.icon}
        </IconBadge>
        <div className='min-w-0'>
          <h2 className='text-ui font-semibold'>{props.title}</h2>
          <p className='text-muted-foreground mt-0.5 text-xs text-pretty'>
            {props.description}
          </p>
        </div>
      </div>
      <div className='shrink-0 text-right'>
        <div className='font-mono text-lg font-semibold tabular-nums'>
          {formatTokens(props.totalTokens)}
        </div>
        <div className='text-muted-foreground text-xs'>{t('tokens')}</div>
      </div>
    </header>
  )
}
