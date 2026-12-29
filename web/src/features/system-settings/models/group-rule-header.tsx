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
import {
  CaretDownIcon,
  PlusIcon,
  TrashIcon,
  WarningIcon,
} from '@phosphor-icons/react'
import { useTranslation } from 'react-i18next'

import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { CollapsibleTrigger } from '@/components/ui/collapsible'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

export function UnknownGroupBadge() {
  const { t } = useTranslation()
  return (
    <StatusBadge
      variant='danger'
      copyable={false}
      className='h-auto min-h-5 whitespace-normal'
    >
      <WarningIcon aria-hidden='true' className='size-3' />
      {t('Not in pricing table')}
    </StatusBadge>
  )
}

type GroupRuleHeaderProps = {
  group: string
  known: boolean
  count: number
  addLabel: string
  onAdd: () => void
  onRemove: () => void
}

export function GroupRuleHeader(props: GroupRuleHeaderProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const count = t('Rules: {{value}}', {
    value: formatNumber(props.count, locale),
  })

  return (
    <div className='flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 sm:py-3'>
      <CollapsibleTrigger
        render={
          <Button
            variant='ghost'
            className='h-auto min-h-8 max-w-full min-w-0 px-2 py-1 text-start whitespace-normal'
          />
        }
        aria-label={t('Rules for {{group}}', { group: props.group })}
        aria-description={count}
      >
        <CaretDownIcon
          aria-hidden='true'
          className='in-aria-expanded:rotate-180 motion-safe:transition-transform'
        />
        <span className='min-w-0 font-semibold [overflow-wrap:anywhere]'>
          {props.group}
        </span>
      </CollapsibleTrigger>
      <div className='flex grow items-center gap-1'>
        <span
          aria-hidden='true'
          className='text-muted-foreground me-auto text-xs tabular-nums'
        >
          {count}
        </span>
        <Button
          variant='ghost'
          size='icon'
          aria-label={props.addLabel}
          onClick={props.onAdd}
        >
          <PlusIcon aria-hidden='true' />
        </Button>
        <Button
          variant='ghost'
          size='icon'
          className='text-destructive'
          aria-label={t('Remove {{group}}', { group: props.group })}
          onClick={props.onRemove}
        >
          <TrashIcon aria-hidden='true' />
        </Button>
      </div>
      {!props.known && (
        <div className='w-full min-w-0'>
          <UnknownGroupBadge />
        </div>
      )}
    </div>
  )
}
