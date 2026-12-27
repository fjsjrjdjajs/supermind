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
import { ChatRuntimeBoundary } from '@/features/playground/runtime-boundary'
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
function readChosenSidebarOpen(cookieName: string): boolean | undefined {
  const stored = getCookie(cookieName)
  if (stored === 'true') return true
  if (stored === 'false') return false
  return undefined
}

type AuthenticatedLayoutProps = {
  children?: React.ReactNode
}

export function AuthenticatedLayout(props: AuthenticatedLayoutProps) {
  const userId = useAuthStore((s) => s.auth.user?.id)
  if (userId === undefined) return null
  return <AccountLayout key={userId} userId={userId} {...props} />
}

function AccountLayout({
  userId,
  children,
}: AuthenticatedLayoutProps & { userId: number }) {
  const cookieName = `sidebar_state_${userId}`
  const wideScreen = useMediaQuery(WIDE_SCREEN_QUERY)
  const defaultCollapsed = useSystemConfigStore(
    (s) => s.config.defaultCollapseSidebar
  )
  // Only an explicit user choice overrides the site and screen defaults.
  const [chosenOpen, setChosenOpen] = useState(() =>
    readChosenSidebarOpen(cookieName)
  )

  function chooseSidebarOpen(open: boolean) {
    setChosenOpen(open)
    document.cookie = `${cookieName}=${open}; path=/; max-age=${60 * 60 * 24 * 7}`
  }

  return (
    <SearchProvider>
      <SidebarProvider
        open={chosenOpen ?? (wideScreen && !defaultCollapsed)}
        onOpenChange={chooseSidebarOpen}
      >
        <SkipToMain />
        <AppSidebar />
        {/* The header stays outside the main region, so the skip link lands
            past its controls. */}
        <div className='flex h-svh min-w-0 flex-1 flex-col'>
          <AppHeader />
          <SidebarInset className='@container/content min-h-0 overflow-hidden'>
            <ChatRuntimeBoundary>
              {children ?? <AnimatedOutlet />}
            </ChatRuntimeBoundary>
            {/* Docs live in the sidebar at every width. */}
            <SiteFooter className='landscape-phone:block! shrink-0 md:hidden' />
          </SidebarInset>
          {/* Desktop only: on a phone the row would cost content height. */}
          <StatusBar className='landscape-phone:hidden! hidden md:flex' />
        </div>
      </SidebarProvider>
      <CommandMenu />
    </SearchProvider>
  )
}
