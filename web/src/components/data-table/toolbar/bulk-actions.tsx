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
import { XIcon } from '@phosphor-icons/react'
import type { Table } from '@tanstack/react-table'
import { useState, useEffect, useLayoutEffect, useRef } from 'react'
import { Trans, useTranslation } from 'react-i18next'

import { TableId } from '@/components/table-id'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

export function BulkActionTargetList({
  targets,
}: {
  targets: readonly { id: number; name: string }[]
}) {
  return (
    <ul className='bg-muted/40 border-border max-h-32 space-y-1 overflow-y-auto rounded-md border p-2 text-sm'>
      {targets.map(({ id, name }) => (
        <li key={id} className='flex items-baseline gap-2'>
          <TableId className='shrink-0' value={`#${id}`} />
          <bdi className='min-w-0 wrap-anywhere'>{name}</bdi>
        </li>
      ))}
    </ul>
  )
}

type DataTableBulkActionsProps<TData> = {
  table: Table<TData>
  placement?: 'floating' | 'inline'
  children: React.ReactNode
}

/**
 * A modular toolbar for displaying bulk actions when table rows are selected.
 *
 * @template TData The type of data in the table.
 * @param {object} props The component props.
 * @param {Table<TData>} props.table The react-table instance.
 * @param {React.ReactNode} props.children The action buttons to be rendered inside the toolbar.
 * @returns {React.ReactNode | null} The rendered component or null if no rows are selected.
 */
export function DataTableBulkActions<TData>({
  table,
  placement = 'inline',
  children,
}: DataTableBulkActionsProps<TData>): React.ReactNode | null {
  const { t } = useTranslation()
  const selectedRows = table.getFilteredSelectedRowModel().rows
  const selectedCount = selectedRows.length
  const toolbarRef = useRef<HTMLDivElement>(null)
  const buttonsRef = useRef<HTMLButtonElement[]>([])
  const [announcement, setAnnouncement] = useState('')

  useLayoutEffect(() => {
    buttonsRef.current = toolbarRef.current
      ? [...toolbarRef.current.querySelectorAll('button')]
      : []
  })

  // Announce selection changes to screen readers
  useEffect(() => {
    if (selectedCount > 0) {
      const message = t(
        '{{count}} records selected. Bulk actions are available.',
        { count: selectedCount }
      )
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setAnnouncement(message)

      // Clear announcement after a delay
      const timer = setTimeout(() => setAnnouncement(''), 3000)
      return () => clearTimeout(timer)
    }
  }, [selectedCount, t])

  const handleClearSelection = () => {
    table.resetRowSelection()
  }

  const handleKeyDown = (event: React.KeyboardEvent) => {
    const buttons = buttonsRef.current.filter((button) => !button.disabled)
    if (buttons.length === 0) return

    const currentIndex = buttons.indexOf(
      document.activeElement as HTMLButtonElement
    )

    let destination: HTMLButtonElement | undefined
    switch (event.key) {
      case 'ArrowRight':
        destination = buttons[(currentIndex + 1) % buttons.length]
        break
      case 'ArrowLeft':
        destination = buttons.at(currentIndex - 1)
        break
      case 'Home':
        destination = buttons[0]
        break
      case 'End':
        destination = buttons.at(-1)
        break
      case 'Escape': {
        // Check if the Escape key came from a dropdown trigger or content
        // We can't check dropdown state because the menu closes before our handler runs.
        const target = event.target as HTMLElement
        const activeElement = document.activeElement as HTMLElement

        // Check if the event target or currently focused element is a dropdown trigger
        const isFromDropdownTrigger =
          target?.getAttribute('data-slot') === 'dropdown-menu-trigger' ||
          activeElement?.getAttribute('data-slot') ===
            'dropdown-menu-trigger' ||
          target?.closest('[data-slot="dropdown-menu-trigger"]') ||
          activeElement?.closest('[data-slot="dropdown-menu-trigger"]')

        // Check if the focused element is inside dropdown content (which is portaled)
        const isFromDropdownContent =
          activeElement?.closest('[data-slot="dropdown-menu-content"]') ||
          target?.closest('[data-slot="dropdown-menu-content"]')

        if (isFromDropdownTrigger || isFromDropdownContent) {
          // Escape was meant for the dropdown - don't clear selection
          return
        }

        // Escape was meant for the toolbar - clear selection
        event.preventDefault()
        handleClearSelection()
        return
      }
    }
    if (!destination) return
    event.preventDefault()
    // On short screens focusing a pinned action can scroll the records
    // behind it even though the action is already visible.
    destination.focus({
      preventScroll:
        getComputedStyle(event.currentTarget).position === 'sticky',
    })
  }

  if (selectedCount === 0) {
    return null
  }

  return (
    <>
      {/* Live region for screen reader announcements */}
      <div
        aria-live='polite'
        aria-atomic='true'
        className='sr-only'
        role='status'
      >
        {announcement}
      </div>

      <div
        ref={toolbarRef}
        role='toolbar'
        inert={table.options.meta?.isPlaceholderData}
        aria-busy={table.options.meta?.isPlaceholderData}
        aria-label={t('Bulk actions for {{count}} selected records', {
          count: selectedCount,
        })}
        aria-describedby='bulk-actions-description'
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        className={cn(
          placement === 'floating'
            ? 'fixed bottom-6 left-1/2 z-50 w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-xl transition-all delay-100 duration-300 ease-out hover:scale-105'
            : 'min-w-0 shrink-0 self-center rounded-lg [@media(max-height:40rem)]:sticky [@media(max-height:40rem)]:bottom-0 [@media(max-height:40rem)]:z-10 [@media(max-height:40rem)]:self-stretch [@media(max-height:40rem)]:bg-background [@media(max-height:40rem)]:py-2',
          'focus-ring aria-busy:opacity-60'
        )}
      >
        <div
          className={cn(
            'flex flex-wrap items-center justify-center gap-2 border p-2',
            placement === 'floating'
              ? 'bg-popover border-border-strong rounded-xl shadow-lg'
              : 'bg-card rounded-lg'
          )}
        >
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant='outline'
                  size='icon'
                  onClick={handleClearSelection}
                  className='size-6'
                  aria-label={t('Clear selection')}
                  title={t('Clear selection (Escape)')}
                />
              }
            >
              <XIcon />
              <span className='sr-only'>{t('Clear selection')}</span>
            </TooltipTrigger>
            <TooltipContent>
              <p>{t('Clear selection (Escape)')}</p>
            </TooltipContent>
          </Tooltip>

          <Separator
            className='h-5'
            orientation='vertical'
            aria-hidden='true'
          />

          <div
            className='flex items-center gap-x-1 text-sm'
            id='bulk-actions-description'
          >
            {/* One sentence with the count inside, so each language orders it
                and puts its words in the form the number takes. */}
            <Trans
              t={t}
              i18nKey='<count>{{number}}</count> selected'
              values={{ number: selectedCount }}
              components={{
                count: <Badge tone='brand' className='min-w-8 rounded-lg' />,
              }}
            />
          </div>

          {children && (
            <>
              <Separator
                className='hidden h-5 md:block'
                orientation='vertical'
                aria-hidden='true'
              />
              <div className='flex max-w-full flex-wrap items-center justify-center gap-2 md:contents'>
                {children}
              </div>
            </>
          )}
        </div>
      </div>
    </>
  )
}
