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
  LightningIcon,
  ArrowSquareOutIcon,
  GaugeIcon,
} from '@phosphor-icons/react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import {
  getLatencyColorClass,
  openExternalSpeedTest,
} from '@/features/dashboard/lib/api-info'
import type { ApiInfoItem, PingStatus } from '@/features/dashboard/types'
import { getBgColorClass } from '@/lib/colors'
import { cn } from '@/lib/utils'

interface ApiInfoItemProps {
  item: ApiInfoItem
  status: PingStatus
  onTest: (url: string) => void
}

export function ApiInfoItemComponent(props: ApiInfoItemProps) {
  const { t } = useTranslation()
  const item = props.item
  const status = props.status

  return (
    <Collapsible className='group/route hover:bg-muted/40 px-3 py-2.5 transition-colors sm:px-5 sm:py-3'>
      <div className='flex items-center justify-between gap-2 sm:gap-3'>
        <CollapsibleTrigger
          aria-label={t('API details for {{route}}', { route: item.route })}
          className='flex min-w-0 flex-1 items-center gap-2 rounded-md text-start sm:gap-3'
        >
          <span
            className={cn(
              'inline-block size-2 shrink-0 rounded-full',
              getBgColorClass(item.color)
            )}
          />
          <span className='flex min-w-0 flex-1 flex-col gap-0.5'>
            <span className='flex items-baseline gap-2'>
              <span
                className='line-clamp-3 min-w-0 font-mono text-sm font-semibold wrap-anywhere group-data-[open]/route:line-clamp-none'
                title={item.route}
              >
                {item.route}
              </span>
              <span className='text-subtle-foreground hidden truncate text-xs group-data-[open]/route:hidden md:inline'>
                {item.description}
              </span>
            </span>
            <span className='text-subtle-foreground truncate font-mono text-xs group-data-[open]/route:hidden'>
              {item.url}
            </span>
          </span>
          <CaretDownIcon
            aria-hidden='true'
            className='text-muted-foreground size-3.5 shrink-0 group-data-[open]/route:rotate-180'
          />
        </CollapsibleTrigger>
        <div className='flex shrink-0 items-center gap-2'>
          <div className='flex items-center'>
            {status.testing && (
              <StatusBadge
                label={t('Testing...')}
                variant='warning'
                className='animate-pulse'
                copyable={false}
              />
            )}
            {status.latency !== null && !status.testing && (
              <StatusBadge
                variant='success'
                label={`${status.latency}${t('ms')}`}
                className={cn(
                  'font-mono font-medium',
                  getLatencyColorClass(status.latency)
                )}
                copyable={false}
              />
            )}
            {status.error && (
              <StatusBadge
                label={t('N/A')}
                variant='neutral'
                copyable={false}
              />
            )}
          </div>

          <div className='flex items-center gap-0.5'>
            <Button
              variant='ghost'
              size='sm'
              onClick={() => props.onTest(item.url)}
              disabled={status.testing}
              className='size-7 p-0'
              title={t('Test Latency')}
            >
              <LightningIcon
                className={cn('size-3.5', status.testing && 'animate-pulse')}
              />
            </Button>

            <Button
              variant='ghost'
              size='sm'
              onClick={() => openExternalSpeedTest(item.url)}
              className='hidden size-7 p-0 sm:inline-flex'
              title={t('External Speed Test')}
            >
              <GaugeIcon className='size-3.5' />
            </Button>

            <CopyButton
              value={item.url}
              variant='ghost'
              size='sm'
              className='size-7 p-0'
              iconClassName='size-3.5'
              tooltip={t('Copy URL')}
              aria-label={t('Copy URL')}
            />

            <Button
              variant='ghost'
              size='sm'
              className='hidden size-7 p-0 sm:inline-flex'
              title={t('Open in New Tab')}
              render={<a href={item.url} target='_blank' rel='noreferrer' />}
            >
              <ArrowSquareOutIcon className='size-3.5' />
            </Button>
          </div>
        </div>
      </div>
      <CollapsibleContent className='space-y-1 pt-2 wrap-anywhere'>
        <p className='text-muted-foreground text-ui'>{item.description}</p>
        <p className='font-mono text-xs select-all'>{item.url}</p>
      </CollapsibleContent>
    </Collapsible>
  )
}
