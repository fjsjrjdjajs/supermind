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
import type { ComponentProps } from 'react'

import { CopyButton } from '@/components/copy-button'
import { Button } from '@/components/ui/button'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { cn } from '@/lib/utils'

export function MaskedValueTrigger({
  children,
  className,
  ...props
}: ComponentProps<typeof Button>) {
  return (
    <Button
      variant='ghost'
      size='sm'
      {...props}
      className={cn(
        'text-muted-foreground me-2 h-auto min-h-7 max-w-full min-w-0 shrink justify-start px-0 font-mono text-xs hover:bg-transparent aria-expanded:bg-transparent',
        className
      )}
    >
      <span className='min-w-0 text-balance break-all whitespace-normal'>
        {children}
      </span>
    </Button>
  )
}

interface MaskedValueDisplayProps {
  /** Popover title, e.g. "Full API Key" or "Full Code". */
  label: string
  /** Full value shown in the popover. */
  fullValue: string
  /** Masked value shown in the table. */
  maskedValue: string
  /** Copy button tooltip. */
  copyTooltip: string
  /** Copy button aria-label. */
  copyAriaLabel: string
}

/**
 * Display masked keys or redemption codes in a table. Click to reveal the full text and copy it.
 */
export function MaskedValueDisplay(props: MaskedValueDisplayProps) {
  return (
    <div className='flex max-w-full min-w-0 items-center'>
      <Popover>
        <PopoverTrigger render={<MaskedValueTrigger />}>
          {props.maskedValue}
        </PopoverTrigger>
        <PopoverContent
          className='w-auto max-w-[min(90vw,28rem)]'
          align='start'
        >
          <div className='space-y-2'>
            <p className='text-muted-foreground text-xs'>{props.label}</p>
            <pre
              className='bg-muted/50 max-h-[50vh] overflow-auto rounded-md border px-3 py-2 font-mono text-xs leading-relaxed break-all whitespace-pre-wrap'
              style={{ wordBreak: 'break-all' }}
            >
              {props.fullValue}
            </pre>
          </div>
        </PopoverContent>
      </Popover>
      <CopyButton
        value={props.fullValue}
        className='size-7'
        iconClassName='size-3.5'
        tooltip={props.copyTooltip}
        aria-label={props.copyAriaLabel}
      />
    </div>
  )
}
