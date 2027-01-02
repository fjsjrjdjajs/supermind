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
import {
  ArrowUpRightIcon,
  BookOpenTextIcon,
  CaretRightIcon,
  LifebuoyIcon,
} from '@phosphor-icons/react'
import { Link } from '@tanstack/react-router'
import {
  AnimatePresence,
  LayoutGroup,
  motion,
  useReducedMotion,
} from 'motion/react'
import type { CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'

import { ProfileDropdown } from '@/components/profile-dropdown'
import { Search } from '@/components/search'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenuButton,
  SidebarRail,
  useSidebar,
} from '@/components/ui/sidebar'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { usePaymentResourceLinks } from '@/features/legal/use-payment-resource-links'
import { useSidebarView } from '@/hooks/use-sidebar-view'
import { MOTION_TRANSITION, MOTION_VARIANTS } from '@/lib/motion'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { NavGroup } from './nav-group'
import { SidebarViewHeader } from './sidebar-view-header'
import { SystemBrand } from './system-brand'

/**
 * Application sidebar.
 *
 * Adopts the Vercel / Cloudflare "drill-in" pattern: the URL drives
 * which sidebar *view* is rendered. Clicking a top-level entry like
 * `System Settings` swaps the sidebar to a contextual workspace —
 * with a `← Back to Dashboard` affordance — instead of stacking the
 * sub-navigation inside the root tree.
 *
 * Architecture:
 *   - View resolution + filtering: {@link useSidebarView}
 *   - View registry: `layout/lib/sidebar-view-registry.ts`
 *   - Per-view back link: {@link SidebarViewHeader}
 *
 * Adding a new nested view only requires registering a {@link SidebarView}
 * in the registry; this component requires no changes.
 */
export function AppSidebar() {
  const { key, view, navGroups } = useSidebarView()
  const { state, isMobile, setOpenMobile } = useSidebar()
  const rail = !isMobile && state === 'collapsed'
  const docsLink = useSystemConfigStore((s) => s.config.docsLink?.trim())
  // Budget for every group open so folding one never moves the other links
  // by resizing them. The icon rail has no section captions.
  const navigationSize = {
    '--nav-items': Math.max(
      1,
      navGroups.reduce((count, group) => count + group.items.length, 0)
    ),
    '--nav-labels': rail ? 0 : navGroups.length,
    '--nav-gaps': Math.max(0, navGroups.length - 1),
  } as CSSProperties
  const shouldReduce = useReducedMotion()
  const { t } = useTranslation()

  return (
    <Sidebar collapsible='icon'>
      {/* A navigation landmark, so assistive technology can reach the sidebar
          directly and its content is not left outside every landmark. */}
      <nav aria-label={t('Sidebar')} className='flex min-h-0 flex-1 flex-col'>
        <SidebarHeader className='relative gap-0 p-0'>
          {/* As tall as the app header, so one hairline runs across both. */}
          <div className='sidebar-brand-row flex h-(--app-header-height) shrink-0 items-center border-b px-4 group-data-[collapsible=icon]:px-2'>
            <SystemBrand />
          </div>
          <Search className='sidebar-search landscape-phone:hidden! mx-3 mt-3 hidden w-auto min-w-0 px-2.5 group-data-[collapsible=icon]:mx-2 md:flex group-data-[collapsible=icon]:md:w-8 group-data-[collapsible=icon]:md:px-2 group-data-[collapsible=icon]:md:[&>kbd]:hidden group-data-[collapsible=icon]:md:[&>span]:hidden' />
          {view && <SidebarViewHeader view={view} />}
        </SidebarHeader>

        <SidebarContent className='[container-type:size] px-1 py-2 group-data-[collapsible=icon]:px-0'>
          <AnimatePresence mode='wait' initial={false}>
            <motion.div
              key={key}
              initial={
                shouldReduce ? false : MOTION_VARIANTS.sidebarSlide.initial
              }
              animate={MOTION_VARIANTS.sidebarSlide.animate}
              exit={
                shouldReduce ? undefined : MOTION_VARIANTS.sidebarSlide.exit
              }
              transition={MOTION_TRANSITION.fast}
              className='sidebar-navigation flex shrink-0 flex-col'
              style={navigationSize}
            >
              {/* Scoped per view, so the active marker glides within a
                  view and never flies across a view switch. */}
              <LayoutGroup id={key}>
                {navGroups.map((props) => (
                  <NavGroup key={props.id || props.title} {...props} />
                ))}
              </LayoutGroup>
            </motion.div>
          </AnimatePresence>
        </SidebarContent>

        {/* The account, with language and theme in its menu, sits at the
            foot, so the header is left to the page. */}
        <SidebarFooter className='shrink-0 gap-2 px-3 py-1.5 group-data-[collapsible=icon]:px-1.5'>
          {docsLink && <DocumentationLink href={docsLink} rail={rail} />}
          <PaymentResourcesMenu />
          <div className='border-t pt-1.5'>
            <ProfileDropdown
              variant='sidebar'
              onNavigate={isMobile ? () => setOpenMobile(false) : undefined}
            />
          </div>
        </SidebarFooter>

        <SidebarRail />
      </nav>
    </Sidebar>
  )
}

function DocumentationLink(props: { href: string; rail: boolean }) {
  const { t } = useTranslation()
  const label = t('Docs')
  const link = (
    <a
      href={props.href}
      aria-label={label}
      target='_blank'
      rel='noopener noreferrer'
    >
      <BookOpenTextIcon aria-hidden='true' />
      <span className='min-w-0 flex-1 truncate'>{label}</span>
      <ArrowUpRightIcon
        aria-hidden='true'
        className='group-data-[collapsible=icon]:hidden'
      />
    </a>
  )
  return (
    // Keep the anchor mounted when the keyboard shortcut toggles the rail.
    <Tooltip disabled={!props.rail}>
      <SidebarMenuButton render={<TooltipTrigger render={link} />} />
      <TooltipContent side='right'>{label}</TooltipContent>
    </Tooltip>
  )
}

function PaymentResourcesMenu() {
  const { t } = useTranslation()
  const { isMobile, setOpenMobile } = useSidebar()
  const links = usePaymentResourceLinks('sidebar')
  if (!links.length) return null
  const label = t('Terms and support')

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        render={<SidebarMenuButton aria-label={label} tooltip={label} />}
      >
        <LifebuoyIcon aria-hidden='true' />
        <span className='min-w-0 flex-1 truncate'>{label}</span>
        <CaretRightIcon
          aria-hidden='true'
          className='group-data-[collapsible=icon]:hidden'
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side={isMobile ? 'top' : 'right'}
        align='end'
        sideOffset={6}
        className='w-64 max-w-[calc(100vw-2rem)]'
      >
        {links.map(({ label, href, detail, icon: Icon }) => (
          <DropdownMenuItem
            key={label}
            render={
              href.startsWith('/') ? (
                <Link to={href} />
              ) : (
                <a
                  href={href}
                  target={href.startsWith('mailto:') ? undefined : '_blank'}
                  rel='noopener noreferrer'
                />
              )
            }
            onClick={() => {
              if (isMobile) setOpenMobile(false)
            }}
            className='min-h-9 gap-2 px-2.5'
          >
            <Icon aria-hidden='true' className='text-muted-foreground' />
            <span className='min-w-0'>
              {label}{' '}
              {detail && (
                <span className='text-muted-foreground block text-xs wrap-anywhere'>
                  {detail}
                </span>
              )}
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
