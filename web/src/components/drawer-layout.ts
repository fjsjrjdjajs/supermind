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
import { createElement, type ReactNode } from 'react'

import { IconBadge } from '@/components/ui/icon-badge'
import { cn } from '@/lib/utils'

export const sideDrawerContentClassName = (className?: string) =>
  cn('flex h-dvh w-full flex-col gap-0 overflow-hidden p-0', className)

export const sideDrawerHeaderClassName = (className?: string) =>
  cn(
    'bg-card border-b py-4 ps-4 pe-12 text-start sm:ps-6 sm:pe-14 sm:py-5',
    className
  )

export const sideDrawerFormClassName = (className?: string) =>
  cn(
    'flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-5',
    className
  )

export const sideDrawerFooterClassName = (className?: string) =>
  cn(
    'bg-card grid grid-cols-2 gap-2 border-t px-4 py-3 max-sm:[&>button]:h-auto max-sm:[&>button]:min-h-8 max-sm:[&>button]:py-1 max-sm:[&>button]:whitespace-normal max-sm:[&>button]:wrap-anywhere sm:flex sm:flex-row sm:flex-wrap sm:justify-end sm:px-6 sm:py-4',
    className
  )

export const sideDrawerSectionClassName = (className?: string) =>
  cn('flex flex-col gap-4 border-b pb-6 last:border-b-0 last:pb-0', className)

export const sideDrawerSwitchItemClassName = (className?: string) =>
  cn(
    'flex min-h-14 flex-row items-center justify-between gap-3 border-y py-3',
    className
  )

export function SideDrawerSection(props: {
  children: ReactNode
  className?: string
}) {
  return createElement(
    'section',
    { className: sideDrawerSectionClassName(props.className) },
    props.children
  )
}

export function SideDrawerSectionHeader(props: {
  title: ReactNode
  description?: ReactNode
  icon?: ReactNode
  className?: string
}) {
  return createElement(
    'div',
    { className: cn('flex items-start gap-3', props.className) },
    props.icon
      ? createElement(IconBadge, { tone: 'primary', size: 'md' }, props.icon)
      : null,
    createElement(
      'div',
      { className: 'min-w-0 flex-1' },
      createElement('h3', { className: 'text-ui font-semibold' }, props.title),
      props.description
        ? createElement(
            'p',
            {
              className: 'text-muted-foreground mt-0.5 text-xs leading-relaxed',
            },
            props.description
          )
        : null
    )
  )
}
