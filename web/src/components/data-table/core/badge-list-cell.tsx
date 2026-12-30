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
import * as React from 'react'
import { useTranslation } from 'react-i18next'

import { StatusBadgeList } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'

// Popovers render outside the table and need the same wrapping rules.
export const multilineBadgeLabels =
  '[&_[data-slot=status-badge]]:h-auto [&_[data-slot=status-badge]]:min-h-5 [&_[data-slot=status-badge]_.truncate]:wrap-anywhere [&_[data-slot=status-badge]_.truncate]:whitespace-normal'

interface BadgeListCellProps {
  items: React.ReactNode[]
  max?: number
  tooltipClassName?: string
  expandable?: boolean
  expandLabel?: string
  /** Wrap the inline preview. The full list always shows complete labels. */
  multiline?: boolean
}

/**
 * Table cell renderer for a list of badges with overflow tooltip.
 * Displays up to `max` badges inline; remaining items appear in a tooltip.
 */
export function BadgeListCell({
  items,
  max = 2,
  tooltipClassName,
  expandable = false,
  expandLabel,
  multiline = false,
}: BadgeListCellProps) {
  const { t } = useTranslation()
  if (items.length === 0) {
    return <span className='text-muted-foreground text-xs'>-</span>
  }

  const showTooltip = items.length > max

  if (expandable && showTooltip) {
    const label = expandLabel ?? t('Show all tags')
    return (
      <div className='flex min-w-0 items-center gap-1'>
        <StatusBadgeList
          className={multiline ? 'grid justify-items-center' : undefined}
          items={items.slice(0, max)}
          max={max}
          renderItem={(item) => item}
        />
        <Popover>
          <PopoverTrigger
            render={
              <Button
                variant={multiline ? 'secondary' : 'ghost'}
                size={multiline ? 'xs' : 'sm'}
                className='h-6 shrink-0 px-1'
                aria-label={label}
              />
            }
          >
            +{items.length - max}
          </PopoverTrigger>
          <PopoverContent
            aria-label={label}
            className='max-h-[min(16rem,var(--available-height))]'
          >
            <div
              className={`flex min-w-0 shrink-0 flex-wrap gap-2 ${multilineBadgeLabels}`}
            >
              {items}
            </div>
          </PopoverContent>
        </Popover>
      </div>
    )
  }

  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger
          render={
            <div className='max-w-full in-data-[slot=table-cell]:w-fit' />
          }
        >
          <StatusBadgeList
            className={multiline ? 'flex-wrap justify-center' : undefined}
            items={items}
            max={max}
            renderItem={(item) => item}
          />
        </TooltipTrigger>
        {showTooltip && (
          <TooltipContent
            side='top'
            className={
              tooltipClassName ??
              'border-border bg-popover max-h-48 max-w-[320px] overflow-y-auto p-2'
            }
          >
            <div className='flex flex-wrap gap-1'>{items}</div>
          </TooltipContent>
        )}
      </Tooltip>
    </TooltipProvider>
  )
}
