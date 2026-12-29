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
'use client'

import {
  CheckCircleIcon,
  XCircleIcon,
  InfoIcon,
  CircleNotchIcon,
  WarningIcon,
} from '@phosphor-icons/react'
import { Toaster as Sonner, type ToasterProps } from 'sonner'

import { useTheme } from '@/context/theme-provider'

import './sonner.css'

const Toaster = (props: ToasterProps) => {
  const { resolvedTheme } = useTheme()

  return (
    <Sonner
      theme={resolvedTheme}
      className='toaster group'
      icons={{
        success: (
          <CheckCircleIcon className='bg-success-subtle text-success size-7 rounded-md p-1' />
        ),
        info: (
          <InfoIcon className='bg-info-subtle text-info size-7 rounded-md p-1' />
        ),
        warning: (
          <WarningIcon className='bg-warning-subtle text-warning-text size-7 rounded-md p-1' />
        ),
        error: (
          <XCircleIcon className='bg-destructive-subtle text-destructive size-7 rounded-md p-1' />
        ),
        loading: (
          <CircleNotchIcon className='text-muted-foreground size-5 motion-safe:animate-spin' />
        ),
      }}
      style={
        {
          '--normal-bg': 'var(--popover)',
          '--normal-text': 'var(--popover-foreground)',
          '--normal-border': 'var(--border-strong)',
          '--border-radius': 'var(--radius-xl)',
        } as React.CSSProperties
      }
      {...props}
    />
  )
}

export { Toaster }
