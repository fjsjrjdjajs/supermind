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
  CheckIcon,
  WarningCircleIcon,
  CircleDashedIcon,
} from '@phosphor-icons/react'
import { type ReactNode, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ResponsiveTabsList } from '@/components/responsive-tabs-list'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { useIsMobile } from '@/hooks/use-mobile'
import { cn } from '@/lib/utils'

import type {
  ChannelConfigurationSection,
  ChannelConfigurationStatus,
} from '../../lib/channel-configuration'

type ChannelConfigurationProps = {
  section: ChannelConfigurationSection
  onSectionChange: (section: ChannelConfigurationSection) => void
  statuses: Record<ChannelConfigurationSection, ChannelConfigurationStatus>
  /** Item counts shown on a tab; a count replaces the plain configured mark. */
  badges?: Partial<
    Record<ChannelConfigurationSection, { count: number; label: string }>
  >
  connection: ReactNode
  models: ReactNode
  quickOptions: ReactNode
  routing: ReactNode
  request: ReactNode
  other: ReactNode
}

export function ChannelConfigurationStatusIndicator(props: {
  status: ChannelConfigurationStatus
  required?: boolean
  inlineLabel?: boolean
}) {
  const { t } = useTranslation()
  if (props.status === 'idle' && !props.required) return null
  let label = t('Incomplete')
  let StatusIcon = CircleDashedIcon
  let iconColor = 'text-warning-text'
  if (props.status === 'error') {
    label = t('Error')
    StatusIcon = WarningCircleIcon
    iconColor = 'text-destructive'
  }
  if (props.status === 'ready') {
    label = t('Ready')
    StatusIcon = CheckIcon
    iconColor = 'text-success'
  }
  if (props.status === 'configured') {
    label = t('Configured')
    StatusIcon = CheckIcon
    iconColor = 'text-success'
  }
  if (props.inlineLabel) {
    return (
      <span
        className={cn(
          'inline-flex min-w-0 items-center gap-1 text-xs',
          iconColor
        )}
      >
        <StatusIcon className='size-3.5 shrink-0' aria-hidden='true' />
        {label}
      </span>
    )
  }
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            role='img'
            aria-label={label}
            className={cn('inline-flex shrink-0 items-center', iconColor)}
          />
        }
      >
        <StatusIcon className='size-3.5' aria-hidden='true' />
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

export function ChannelConfiguration(props: ChannelConfigurationProps) {
  const { t } = useTranslation()
  const phone = useIsMobile()
  const [visited, setVisited] = useState(() => new Set([props.section]))
  useEffect(() => {
    setVisited((previous) => {
      if (previous.has(props.section)) return previous
      return new Set([...previous, props.section])
    })
  }, [props.section])
  const sections = [
    { value: 'connection', label: t('Connection & Models') },
    { value: 'routing', label: t('Routing & Mapping') },
    { value: 'request', label: t('Request & Response') },
    { value: 'other', label: t('Other Settings') },
  ] as const
  const options = sections.map((section) => {
    const status = props.statuses[section.value]
    const badge = props.badges?.[section.value]
    const showBadge = badge !== undefined && badge.count > 0
    return {
      ...section,
      content: (
        <span
          className={
            phone
              ? 'flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1'
              : 'contents'
          }
        >
          <span className='min-w-0 wrap-anywhere'>{section.label}</span>
          {showBadge && (
            <Badge
              aria-label={badge.label}
              className='text-2xs h-4 min-w-4 px-1 tabular-nums'
            >
              {badge.count}
            </Badge>
          )}
          {!(showBadge && status === 'configured') && (
            <ChannelConfigurationStatusIndicator
              status={status}
              required={section.value === 'connection'}
              inlineLabel={phone}
            />
          )}
        </span>
      ),
    }
  })

  return (
    <Tabs
      value={props.section}
      onValueChange={(value) =>
        props.onSectionChange(value as ChannelConfigurationSection)
      }
      className='min-h-0 flex-1 gap-5 [@media(max-height:30rem)]:gap-3'
    >
      <ResponsiveTabsList
        label={t('Channel configuration')}
        value={props.section}
        onValueChange={props.onSectionChange}
        options={options}
      >
        <div className='-mt-1 shrink-0 overflow-x-auto py-1'>
          <TabsList
            aria-label={t('Channel configuration')}
            variant='line'
            className='min-w-full justify-start'
          >
            {options.map((option) => (
              <TabsTrigger
                key={option.value}
                value={option.value}
                className='gap-2 px-3'
              >
                {option.content}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
      </ResponsiveTabsList>
      <TabsContent
        value='connection'
        keepMounted
        className='-m-1 min-h-0 overflow-y-auto overscroll-contain p-1'
      >
        <div className='grid min-w-0 items-start gap-6 lg:grid-cols-2'>
          <div className='flex min-w-0 flex-col gap-5'>{props.connection}</div>
          <div className='flex min-w-0 flex-col gap-5'>
            {props.models}
            {props.quickOptions}
          </div>
        </div>
      </TabsContent>
      <TabsContent
        value='routing'
        keepMounted
        className='-m-1 min-h-0 space-y-5 overflow-y-auto overscroll-contain p-1'
      >
        {(props.section === 'routing' || visited.has('routing')) &&
          props.routing}
      </TabsContent>
      <TabsContent
        value='request'
        keepMounted
        className='-m-1 min-h-0 space-y-5 overflow-y-auto overscroll-contain p-1'
      >
        {(props.section === 'request' || visited.has('request')) &&
          props.request}
      </TabsContent>
      <TabsContent
        value='other'
        keepMounted
        className='-m-1 min-h-0 space-y-5 overflow-y-auto overscroll-contain p-1'
      >
        {(props.section === 'other' || visited.has('other')) && props.other}
      </TabsContent>
    </Tabs>
  )
}
