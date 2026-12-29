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
import { IconContext, type IconProps } from '@phosphor-icons/react'
import { QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider, createRouter } from '@tanstack/react-router'
import { StrictMode } from 'react'
import ReactDOM from 'react-dom/client'

import { applyDocumentTitle, applyFaviconToDom } from '@/lib/dom-utils'
import '@/lib/dayjs'
import { initializeFrontendCache } from '@/lib/frontend-cache'
import { createAppQueryClient } from '@/lib/query-client'
import { parseConsoleSearch } from '@/lib/search-params'
import { readCachedStatus, statusQueryOptions } from '@/lib/status-query'

import { ThemeProvider } from './context/theme-provider'
import { i18nReady } from './i18n/config'
// Generated Routes
import { routeTree } from './routeTree.gen'

// Styles
import './styles/index.css'

// Ensure VChart theme is initialized before any chart mounts (prevents white default theme flash)
// VChart theme is driven by our ThemeProvider (html.light/html.dark) via per-chart `theme` prop.
// Remove legacy key searches before the router can copy them to a sign-in redirect.
if (
  window.location.pathname === '/keys' ||
  window.location.pathname === '/keys/'
) {
  const url = new URL(window.location.href)
  if (url.searchParams.has('token')) {
    url.searchParams.delete('token')
    window.history.replaceState(window.history.state, '', url)
  }
}
initializeFrontendCache()

// Icons render at 24 px unless a size-* class or parent rule sizes them, and
// are decorative: screen readers skip them. An icon that carries meaning on
// its own passes aria-hidden={false} and an alt text.
const iconDefaults: IconProps = { size: 24, 'aria-hidden': true }

const queryClient = createAppQueryClient(() => {
  void router.navigate({ to: '/500' })
})

// Create a new router instance
const router = createRouter({
  parseSearch: parseConsoleSearch,
  routeTree,
  context: { queryClient },
  defaultPreload: 'intent',
  defaultPreloadStaleTime: 0,
})

// Register the router instance for type safety
declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}

// Render the app
const rootElement = document.querySelector<HTMLElement>('#root')
if (!rootElement) {
  throw new Error('Root element not found')
}
// Set document.title and favicon from cached status, then refresh from network
;(function initSystemBranding() {
  try {
    if (typeof window === 'undefined' || typeof document === 'undefined') return
    // Cache-first
    const cached = readCachedStatus()
    if (cached?.system_name) applyDocumentTitle(cached.system_name as string)
    if (cached?.logo) applyFaviconToDom(cached.logo as string)

    // Background refresh through the shared cache. This primes ['status']
    // before React mounts, so the root guard and every status consumer reuse
    // this one request instead of firing their own. `fetchStatus` owns the
    // localStorage write and the system-config store sync.
    queryClient.ensureQueryData(statusQueryOptions).catch(() => {
      /* empty */
    })
  } catch {
    /* empty */
  }
})()
if (!rootElement.innerHTML) {
  const root = ReactDOM.createRoot(rootElement)
  // The interface language arrives in its own chunk: render once it is in,
  // so the first paint is already translated.
  void i18nReady.finally(() => {
    root.render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <ThemeProvider>
            <IconContext.Provider value={iconDefaults}>
              <RouterProvider router={router} />
            </IconContext.Provider>
          </ThemeProvider>
        </QueryClientProvider>
      </StrictMode>
    )
  })
}
