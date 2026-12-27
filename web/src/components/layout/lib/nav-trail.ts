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
import type { NavCollapsible, NavGroup, NavLink } from '../types'
import { checkIsActive, normalizeHref } from './url-utils'

type NavEntry = {
  link: NavLink | NavCollapsible['items'][number]
  trail: string[]
}

/** Every link of the navigation with the titles leading to it. */
function listEntries(navGroups: NavGroup[]): NavEntry[] {
  return navGroups.flatMap((group) =>
    group.items.flatMap((item) => {
      if (item.items) {
        return item.items.map((sub) => ({
          link: sub,
          trail: [group.title, item.title, sub.title],
        }))
      }
      return [{ link: item, trail: [group.title, item.title] }]
    })
  )
}

/** The entry's path without query, or null for a non-string destination. */
function entryPath(entry: NavEntry): string | null {
  return typeof entry.link.url === 'string'
    ? normalizeHref(entry.link.url)
    : null
}

/** Drop a title that repeats the one before it, as in "Chat / Chat". */
function collapseRepeats(trail: string[]): string[] {
  return trail.filter((title, index) => title !== trail[index - 1])
}

/**
 * Titles from the navigation group down to the page at `href`, for the
 * header's location path.
 *
 * An entry the sidebar would mark active wins. A page below an entry, such as
 * one chat under `/chat`, falls back to the entry with the longest matching
 * path. A page outside the navigation gets an empty trail.
 */
export function getNavTrail(navGroups: NavGroup[], href: string): string[] {
  const entries = listEntries(navGroups)
  const active = entries.find((entry) => checkIsActive(href, entry.link))
  const pathname = normalizeHref(href)
  if (active) {
    const tab = active.link.tabs?.find((tab) => tab.url === pathname)
    return collapseRepeats(tab ? [...active.trail, tab.title] : active.trail)
  }

  let parent: { entry: NavEntry; length: number } | undefined
  for (const entry of entries) {
    const base = entryPath(entry)
    if (!base || base === '/' || !pathname.startsWith(`${base}/`)) continue
    if (!parent || base.length > parent.length) {
      parent = { entry, length: base.length }
    }
  }
  return parent ? collapseRepeats(parent.entry.trail) : []
}
