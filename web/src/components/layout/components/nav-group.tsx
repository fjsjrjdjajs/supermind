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
import { CaretRightIcon } from '@phosphor-icons/react'
import { Link, useLocation } from '@tanstack/react-router'
import { motion, useReducedMotion } from 'motion/react'
import { type ReactNode, useState, useEffect } from 'react'

import { Badge } from '@/components/ui/badge'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  useSidebar,
} from '@/components/ui/sidebar'
import { MOTION_TRANSITION } from '@/lib/motion'
import { cn } from '@/lib/utils'
import { useSidebarGroupsStore } from '@/stores/sidebar-groups-store'

import { checkIsActive } from '../lib/url-utils'
import type {
  NavCollapsible,
  NavLink,
  NavGroup as NavGroupProps,
} from '../types'

/**
 * Sidebar navigation group: a label and its entries. The label folds the
 * group away and the sidebar remembers that per group id; the group opens
 * again when the user reaches one of its pages. A group whose single entry
 * repeats the group name shows no label, and the icon-only sidebar shows
 * every entry.
 */
export function NavGroup({ id, title, items }: NavGroupProps) {
  const { state, isMobile } = useSidebar()
  const href = useLocation({ select: (location) => location.href })
  const pathname = useLocation({ select: (location) => location.pathname })
  const groupId = id || title
  const isCollapsed = useSidebarGroupsStore((store) =>
    store.collapsed.includes(groupId)
  )
  const setGroupOpen = useSidebarGroupsStore((store) => store.setGroupOpen)
  const hasActivePage = items.some((item) => checkIsActive(href, item))
  const repeatsOnlyEntry = items.length === 1 && items[0]?.title === title
  const isIconOnly = state === 'collapsed' && !isMobile
  const isOpen = isIconOnly || repeatsOnlyEntry || !isCollapsed

  // Reaching a page of a folded group, from the command menu or a link,
  // opens the group so the current page stays visible. It runs on each new
  // page, not on a filter change, so a group folded on its own page stays
  // folded.
  useEffect(() => {
    if (hasActivePage) setGroupOpen(groupId, true)
  }, [pathname, hasActivePage, groupId, setGroupOpen])

  return (
    <Collapsible
      open={isOpen}
      onOpenChange={(open) => setGroupOpen(groupId, open)}
      // The icon-only sidebar hides the label and shows every entry, so the
      // label leaves the tab order there.
      disabled={isIconOnly}
      render={
        <SidebarGroup className='px-2 py-0 group-data-[collapsible=icon]:px-1.5' />
      }
    >
      {!repeatsOnlyEntry && (
        <SidebarGroupLabel
          className='group/group-label hover:text-muted-foreground h-6 w-full justify-between group-data-[collapsible=icon]:mt-0 group-data-[collapsible=icon]:h-0'
          tabIndex={isIconOnly ? -1 : undefined}
          render={<CollapsibleTrigger />}
        >
          <span className='truncate'>{title}</span>
          <span className='flex shrink-0 items-center gap-1'>
            {!isOpen && (
              <span aria-hidden='true' className='font-mono tabular-nums'>
                {items.length}
              </span>
            )}
            <CaretRightIcon
              className={cn(
                'size-3! transition-[transform,opacity] duration-(--motion-feedback)',
                isOpen &&
                  'rotate-90 opacity-0 group-hover/group-label:opacity-100 group-focus-visible/group-label:opacity-100'
              )}
            />
          </span>
        </SidebarGroupLabel>
      )}
      <CollapsibleContent className='CollapsibleContent'>
        <SidebarMenu className='gap-0'>
          {items.map((item) => {
            const key = `${item.title}-${item.url || item.type}`

            // If no sub-items, render regular link
            if (!item.items) {
              return (
                <SidebarMenuLink key={key} item={item as NavLink} href={href} />
              )
            }

            // In collapsed state on non-mobile, render dropdown menu
            if (state === 'collapsed' && !isMobile) {
              return (
                <SidebarMenuCollapsedDropdown
                  key={key}
                  item={item as NavCollapsible}
                  href={href}
                />
              )
            }

            // Render collapsible menu
            return (
              <SidebarMenuCollapsible
                key={key}
                item={item as NavCollapsible}
                href={href}
              />
            )
          })}
        </SidebarMenu>
      </CollapsibleContent>
    </Collapsible>
  )
}

/**
 * Brand bar on the active entry. Every entry renders it under one `layoutId`,
 * so on navigation it glides from the old entry to the new one instead of
 * jumping. It sits on the list item, outside the button's `overflow-hidden`,
 * so the glide is not clipped.
 */
function ActiveIndicator() {
  const shouldReduce = useReducedMotion()
  return (
    <motion.span
      aria-hidden='true'
      data-slot='nav-active-indicator'
      layoutId='nav-active-indicator'
      transition={
        shouldReduce ? MOTION_TRANSITION.none : MOTION_TRANSITION.indicator
      }
      className='bg-brand pointer-events-none absolute inset-y-1.5 start-0 w-0.5 rounded-full'
    />
  )
}

/**
 * Navigation badge component
 */
function NavBadge({ children }: { children: ReactNode }) {
  return <Badge className='shrink-0 px-1 py-0 text-xs'>{children}</Badge>
}

/**
 * Sidebar menu link item
 */
function SidebarMenuLink({ item, href }: { item: NavLink; href: string }) {
  const { isMobile, setOpenMobile } = useSidebar()
  const isActive = checkIsActive(href, item)
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={isActive}
        tooltip={item.title}
        render={
          <Link
            to={item.url}
            aria-current={isActive ? 'location' : undefined}
            preload={isMobile ? false : undefined}
            onClick={() => setOpenMobile(false)}
          />
        }
      >
        {item.icon && <item.icon className='shrink-0' />}
        <span className='min-w-0 flex-1 truncate'>{item.title}</span>
        {item.badge && <NavBadge>{item.badge}</NavBadge>}
      </SidebarMenuButton>
      {isActive && <ActiveIndicator />}
    </SidebarMenuItem>
  )
}

/**
 * Sidebar collapsible menu item
 */
function SidebarMenuCollapsible({
  item,
  href,
}: {
  item: NavCollapsible
  href: string
}) {
  // Check whether the current path matches a submenu item.
  const isSubItemActive = checkIsActive(href, item)
  // Initialize the controlled state from the current path.
  const [isOpen, setIsOpen] = useState(() => isSubItemActive)

  // Expand the parent when the new path matches a submenu item.
  useEffect(() => {
    if (isSubItemActive) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setIsOpen(true)
    }
  }, [isSubItemActive])

  return (
    <Collapsible
      open={isOpen}
      onOpenChange={setIsOpen}
      className='group/collapsible'
      render={<SidebarMenuItem />}
    >
      <CollapsibleTrigger
        className='group/collapsible-trigger'
        render={<SidebarMenuButton tooltip={item.title} />}
      >
        {item.icon && <item.icon className='shrink-0' />}
        <span className='min-w-0 flex-1 truncate'>{item.title}</span>
        {item.badge && <NavBadge>{item.badge}</NavBadge>}
        <CaretRightIcon className='ms-auto size-4 shrink-0 transition-transform duration-200 group-data-[panel-open]/collapsible-trigger:rotate-90' />
      </CollapsibleTrigger>
      <CollapsibleContent className='CollapsibleContent'>
        <SidebarMenuSub>
          {item.items.map((subItem) => (
            <SidebarMenuSubLink
              key={subItem.title}
              item={subItem}
              href={href}
            />
          ))}
        </SidebarMenuSub>
      </CollapsibleContent>
    </Collapsible>
  )
}

function SidebarMenuSubLink({
  item,
  href,
}: {
  item: NavCollapsible['items'][number]
  href: string
}) {
  const { isMobile, setOpenMobile } = useSidebar()
  const isActive = checkIsActive(href, item)
  return (
    <SidebarMenuSubItem>
      <SidebarMenuSubButton
        isActive={isActive}
        render={
          <Link
            to={item.url}
            aria-current={isActive ? 'location' : undefined}
            preload={isMobile ? false : undefined}
            onClick={() => setOpenMobile(false)}
          />
        }
      >
        {item.icon && <item.icon className='shrink-0' />}
        <span className='line-clamp-2 min-w-0 flex-1'>{item.title}</span>
        {item.badge && <NavBadge>{item.badge}</NavBadge>}
      </SidebarMenuSubButton>
      {isActive && <ActiveIndicator />}
    </SidebarMenuSubItem>
  )
}

/**
 * Sidebar dropdown menu item when collapsed
 */
function SidebarMenuCollapsedDropdown({
  item,
  href,
}: {
  item: NavCollapsible
  href: string
}) {
  const isActive = checkIsActive(href, item)
  return (
    <SidebarMenuItem>
      <DropdownMenu>
        <DropdownMenuTrigger
          className='group/dropdown-trigger'
          render={
            <SidebarMenuButton tooltip={item.title} isActive={isActive} />
          }
        >
          {item.icon && <item.icon className='shrink-0' />}
          <span className='min-w-0 flex-1 truncate'>{item.title}</span>
          {item.badge && <NavBadge>{item.badge}</NavBadge>}
          <CaretRightIcon className='ms-auto size-4 shrink-0 transition-transform duration-200 group-data-[popup-open]/dropdown-trigger:rotate-90' />
        </DropdownMenuTrigger>
        <DropdownMenuContent side='right' align='start' sideOffset={4}>
          <DropdownMenuGroup>
            <DropdownMenuLabel>
              {item.title} {item.badge ? `(${item.badge})` : ''}
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            {item.items.map((sub) => (
              <DropdownMenuItem
                key={`${sub.title}-${sub.url}`}
                render={
                  <Link
                    to={sub.url}
                    aria-current={
                      checkIsActive(href, sub) ? 'location' : undefined
                    }
                    className={checkIsActive(href, sub) ? 'bg-accent' : ''}
                  />
                }
              >
                {sub.icon && <sub.icon />}
                <span className='max-w-52 text-wrap'>{sub.title}</span>
                {sub.badge && (
                  <span className='ms-auto text-xs'>{sub.badge}</span>
                )}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {isActive && <ActiveIndicator />}
    </SidebarMenuItem>
  )
}
