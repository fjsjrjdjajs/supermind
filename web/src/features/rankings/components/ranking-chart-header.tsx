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
import { CaretDownIcon, ChartLineIcon } from '@phosphor-icons/react'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { IconBadge } from '@/components/ui/icon-badge'
import { useIsMobile } from '@/hooks/use-mobile'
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

// Keep the ranking visible on the first phone screen. The chart and list
// still use the same period and the same response.
export function RankingHistory({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  const mobile = useIsMobile()
  const [expanded, setExpanded] = useState(!mobile)

  return (
    <Collapsible
      className='h-full'
      open={!mobile || expanded}
      onOpenChange={setExpanded}
    >
      {mobile && (
        <CollapsibleTrigger className='group hover:bg-muted/40 text-muted-foreground text-ui flex min-h-11 w-full items-center gap-2 px-4 py-2 text-start font-medium focus-visible:-outline-offset-2'>
          <ChartLineIcon className='size-4' />
          {label}
          <CaretDownIcon className='ms-auto size-4 group-aria-expanded:rotate-180' />
        </CollapsibleTrigger>
      )}
      <CollapsibleContent className='h-full' keepMounted>
        {children}
      </CollapsibleContent>
    </Collapsible>
  )
}
