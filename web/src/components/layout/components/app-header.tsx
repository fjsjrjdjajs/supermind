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
import { useTranslation } from 'react-i18next'

import { HeaderNotifications } from '@/components/notification-popover'
import { Search } from '@/components/search'
import { Separator } from '@/components/ui/separator'
import { useTopNavLinks } from '@/hooks/use-top-nav-links'

import { defaultTopNavLinks } from '../config/top-nav.config'
import type { TopNavLink } from '../types'
import { Header } from './header'
import { HeaderBreadcrumbs } from './header-breadcrumbs'
import { TopNav } from './top-nav'

/**
 * General application Header component: the location path on the left, the
 * notifications on the right. The account, language, and theme live at the
 * foot of the sidebar (`ProfileDropdown variant='sidebar'`).
 *
 * @example
 * // Basic usage
 * <AppHeader />
 *
 * @example
 * // Custom navigation links
 * <AppHeader navLinks={customLinks} />
 *
 * @example
 * // Hide navigation bar
 * <AppHeader showTopNav={false} />
 *
 * @example
 * // Fully customize left and right content
 * <AppHeader
 *   leftContent={<CustomLeft />}
 *   rightContent={<CustomRight />}
 * />
 */
type AppHeaderProps = {
  /**
   * Custom navigation links, uses default global navigation or dynamically generated from backend if not provided
   */
  navLinks?: TopNavLink[]
  /**
   * Whether to show top navigation bar
   * @default true
   */
  showTopNav?: boolean
  /**
   * Left content; replaces the location path when provided
   */
  leftContent?: React.ReactNode
  /**
   * Custom right content, overrides default right content if provided
   */
  rightContent?: React.ReactNode
  /**
   * Whether to show notification button
   * @default true
   */
  showNotifications?: boolean
}

export function AppHeader({
  navLinks = defaultTopNavLinks,
  showTopNav = false,
  leftContent,
  rightContent,
  showNotifications = true,
}: AppHeaderProps) {
  // Prioritize dynamically generated links from backend
  const dynamicLinks = useTopNavLinks()
  const links = dynamicLinks.length > 0 ? dynamicLinks : navLinks

  const { t } = useTranslation()

  return (
    <Header>
      {leftContent ? (
        <div className='ms-2 flex items-center'>{leftContent}</div>
      ) : (
        <div className='hidden min-w-0 flex-1 items-center gap-3 sm:flex'>
          <Separator
            orientation='vertical'
            className='data-vertical:h-4 data-vertical:self-center'
          />
          <HeaderBreadcrumbs />
        </div>
      )}

      {rightContent ?? (
        <div className='ms-auto flex shrink-0 items-center gap-1 sm:gap-2'>
          <Search
            placeholder={t('Search')}
            className='landscape-phone:flex! size-8 shrink-0 justify-center px-0 sm:w-36 sm:justify-start sm:px-3 md:hidden [&>kbd]:hidden max-sm:[&>span]:hidden'
          />
          {showTopNav && (
            <div className='me-1 hidden lg:block'>
              <TopNav links={links} />
            </div>
          )}
          {showNotifications && <HeaderNotifications />}
        </div>
      )}
    </Header>
  )
}
