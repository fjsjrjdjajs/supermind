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
import { InfoIcon } from '@phosphor-icons/react'
import { useRef, type ReactElement, type ReactNode } from 'react'

import { Button } from '@/components/ui/button'
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover'

export function HelpPopover({
  label,
  children,
  trigger: customTrigger,
}: {
  label: string
  children: ReactNode
  trigger?: ReactElement
}) {
  const trigger = useRef<HTMLButtonElement>(null)
  const pinned = useRef(false)

  return (
    <Popover
      onOpenChange={(open, details) => {
        // Base UI normally closes a hover preview on a delayed click.
        // The first click should pin it however long the preview was open.
        if (details.reason === 'trigger-press' && !pinned.current) {
          pinned.current = true
          if (!open) details.cancel()
        } else if (details.reason === 'trigger-hover' && pinned.current) {
          details.cancel()
        } else if (!open) {
          pinned.current = false
        }
      }}
    >
      <PopoverTrigger
        ref={trigger}
        openOnHover
        closeDelay={100}
        render={
          customTrigger ?? (
            <Button
              type='button'
              variant='ghost'
              size='icon-xs'
              className='text-muted-foreground hover:text-foreground aria-expanded:bg-accent aria-expanded:text-foreground shrink-0'
              aria-label={label}
            >
              <InfoIcon aria-hidden='true' className='size-3.5' />
            </Button>
          )
        }
      />
      <PopoverContent
        finalFocus={(type) => (type === 'keyboard' ? trigger.current : false)}
        sideOffset={6}
        className='max-h-(--available-height) w-[min(20rem,calc(100vw-2rem))] overflow-y-auto overscroll-contain p-3'
      >
        <PopoverTitle className='sr-only'>{label}</PopoverTitle>
        <PopoverDescription
          render={<div />}
          className='text-popover-foreground text-xs leading-relaxed wrap-anywhere'
        >
          {children}
        </PopoverDescription>
      </PopoverContent>
    </Popover>
  )
}
