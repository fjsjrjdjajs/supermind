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
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from '@/components/ui/sidebar'
import { useStatus } from '@/hooks/use-status'
import { useSystemConfig } from '@/hooks/use-system-config'
import { cn } from '@/lib/utils'

// An administrator's logo may be drawn for either theme; the tile gives it a
// surface and an edge on both.
const LOGO_TILE =
  'bg-card flex shrink-0 items-center justify-center overflow-hidden border'

type SystemBrandProps = {
  defaultName?: string
  /**
   * Visual layout:
   * - 'sidebar': stacked card style (used inside the sidebar header).
   * - 'inline': compact horizontal pill (used inside the top app bar).
   */
  variant?: 'sidebar' | 'inline'
}

/**
 * System brand component
 * Displays current system logo + name.
 * - inline: compact pill in the top app bar; clicking navigates to home (/)
 * - sidebar: home link with configured name and logo
 */
export function SystemBrand(props: SystemBrandProps) {
  const { t } = useTranslation()
  const { status } = useStatus()
  const { logo } = useSystemConfig()

  const variant = props.variant ?? 'sidebar'
  const name = status?.system_name || props.defaultName || 'SuperMind'

  if (variant === 'inline') {
    return (
      <Link
        to='/'
        aria-label={t('{{name}}, go to home', { name })}
        className={cn(
          'text-foreground focus-ring inline-flex h-7 min-w-0 items-center gap-1.5 rounded-md px-1.5 text-sm font-medium transition-colors select-none',
          'hover:bg-accent'
        )}
      >
        <div className={cn(LOGO_TILE, 'size-5 rounded-sm')}>
          <img src={logo} alt={t('Logo')} className='size-full object-cover' />
        </div>
        <span className='max-w-[12rem] truncate'>{name}</span>
      </Link>
    )
  }

  return <SidebarBrand name={name} logo={logo} />
}

function SidebarBrand(props: { name: string; logo: string }) {
  const { t } = useTranslation()
  const { setOpenMobile } = useSidebar()
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton
          size='lg'
          aria-label={t('{{name}}, go to home', { name: props.name })}
          className='text-foreground h-8 p-1 group-data-[collapsible=icon]:justify-center'
          render={<Link to='/' onClick={() => setOpenMobile(false)} />}
        >
          <div className={cn(LOGO_TILE, 'size-6 rounded-md')}>
            <img src={props.logo} alt='' className='size-full object-cover' />
          </div>
          <span className='min-w-0 truncate text-lg font-semibold tracking-tight group-data-[collapsible=icon]:hidden'>
            {props.name}
          </span>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  )
}
