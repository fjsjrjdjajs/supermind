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
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { HelpPopover } from '@/components/help-popover'
import { cn } from '@/lib/utils'

type LongTextProps = {
  children: ReactNode
  className?: string
  contentClassName?: string
  lines?: 1 | 2
}

export function LongText({
  children,
  className,
  contentClassName,
  lines = 1,
}: LongTextProps) {
  const { t } = useTranslation()
  const ref = useRef<HTMLSpanElement>(null)
  const [clipped, setClipped] = useState(false)

  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    const measure = () => {
      setClipped(
        node.scrollWidth > node.clientWidth ||
          node.scrollHeight > node.clientHeight
      )
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [children, lines, clipped])

  const text = (
    <span
      ref={ref}
      className={
        lines === 2
          ? 'line-clamp-2 wrap-anywhere whitespace-normal'
          : 'block truncate'
      }
    >
      {children}
    </span>
  )
  return (
    <span className={cn('block min-w-0 max-w-full', className)}>
      {clipped ? (
        <HelpPopover
          label={t('Details')}
          trigger={
            <button
              type='button'
              className='focus-ring block w-full min-w-0 cursor-help rounded-sm [text-align:inherit]'
            >
              {text}
            </button>
          }
        >
          <span className={contentClassName}>{children}</span>
        </HelpPopover>
      ) : (
        text
      )}
    </span>
  )
}
