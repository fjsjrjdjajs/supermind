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
import { useState } from 'react'

import { CommandMenu } from '@/components/command-menu'
import { AnimatedOutlet } from '@/components/page-transition'
import { SkipToMain } from '@/components/skip-to-main'
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar'
import { SearchProvider } from '@/context/search-provider'
import { useMediaQuery } from '@/hooks/use-media-query'
import { getCookie } from '@/lib/cookies'
import { useAuthStore } from '@/stores/auth-store'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { AppHeader } from './app-header'
import { AppSidebar } from './app-sidebar'
import { SiteFooter } from './site-footer'
import { StatusBar } from './status-bar'

// From 768 px to 1279 px an expanded sidebar takes about a third of the
// screen, so it starts as the icon rail there.
const WIDE_SCREEN_QUERY = '(min-width: 1280px)'

/** The open state the user last chose with the trigger or the shortcut. */
function readChosenSidebarOpen(): boolean | undefined {
  const stored = getCookie('sidebar_state')
  if (stored === undefined) return undefined
  return stored !== 'false'
}

type AuthenticatedLayoutProps = {
  children?: React.ReactNode
}

export function AuthenticatedLayout(props: AuthenticatedLayoutProps) {
  const wideScreen = useMediaQuery(WIDE_SCREEN_QUERY)
  const defaultCollapsed = useSystemConfigStore(
    (s) => s.config.defaultCollapseSidebar
  )
  // Only an explicit user choice overrides the site and screen defaults.
  const [chosenOpen, setChosenOpen] = useState(readChosenSidebarOpen)
  const signedIn = useAuthStore((s) => !!s.auth.user)
  // Unmount pages on sign-out, otherwise their queries refetch and toast "Session expired!" / "invalid access token"
  if (!signedIn) return null

  return (
    <SearchProvider>
      <SidebarProvider
        open={chosenOpen ?? (wideScreen && !defaultCollapsed)}
        onOpenChange={setChosenOpen}
      >
        <SkipToMain />
        <AppSidebar />
        {/* The header stays outside the main region, so the skip link lands
            past its controls. */}
        <div className='flex h-svh min-w-0 flex-1 flex-col'>
          <AppHeader />
          <SidebarInset className='@container/content min-h-0 overflow-hidden'>
            {props.children ?? <AnimatedOutlet />}
            {/* On desktop the status bar carries the footer text and docs link. */}
            <SiteFooter className='shrink-0 md:hidden' />
          </SidebarInset>
          {/* Desktop only: on a phone the row would cost content height. */}
          <StatusBar className='hidden md:flex' />
        </div>
      </SidebarProvider>
      <CommandMenu />
    </SearchProvider>
  )
}
