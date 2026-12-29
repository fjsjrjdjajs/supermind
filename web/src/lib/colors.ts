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
export type SemanticColor =
  | 'blue'
  | 'green'
  | 'cyan'
  | 'purple'
  | 'pink'
  | 'red'
  | 'orange'
  | 'amber'
  | 'yellow'
  | 'lime'
  | 'light-green'
  | 'teal'
  | 'light-blue'
  | 'indigo'
  | 'violet'
  | 'grey'
  | 'slate'

// A saved color names the swatch shown in the picker and on the API card.
export const colorToBgClass: Record<SemanticColor, string> = {
  blue: 'bg-swatch-blue',
  green: 'bg-swatch-green',
  cyan: 'bg-swatch-cyan',
  purple: 'bg-swatch-purple',
  pink: 'bg-swatch-pink',
  red: 'bg-swatch-red',
  orange: 'bg-swatch-orange',
  amber: 'bg-swatch-amber',
  yellow: 'bg-swatch-yellow',
  lime: 'bg-swatch-lime',
  'light-green': 'bg-swatch-light-green',
  teal: 'bg-swatch-teal',
  'light-blue': 'bg-swatch-light-blue',
  indigo: 'bg-swatch-indigo',
  violet: 'bg-swatch-violet',
  grey: 'bg-swatch-grey',
  slate: 'bg-swatch-slate',
}

export function getBgColorClass(color?: string): string {
  return color && Object.hasOwn(colorToBgClass, color)
    ? colorToBgClass[color as SemanticColor]
    : colorToBgClass.blue
}

/**
 * Announcement status types
 */
export type AnnouncementType =
  | 'default'
  | 'ongoing'
  | 'success'
  | 'warning'
  | 'error'

/**
 * Announcement status color mapping
 */
export const ANNOUNCEMENT_TYPE_COLORS: Record<AnnouncementType, string> = {
  default: 'bg-neutral',
  ongoing: 'bg-info',
  success: 'bg-success',
  warning: 'bg-warning',
  error: 'bg-destructive',
}

/**
 * Get announcement status color class
 */
export function getAnnouncementColorClass(type?: string): string {
  const validType = (type || 'default') as AnnouncementType
  return ANNOUNCEMENT_TYPE_COLORS[validType] || ANNOUNCEMENT_TYPE_COLORS.default
}

/**
 * Label colors assigned automatically to tags, groups and models. Status
 * colors (green, red, yellow, grey) and the brand color are left out so an
 * automatic label never reads as a status.
 */
const TAG_COLORS = [
  'amber',
  'blue',
  'cyan',
  'lime',
  'orange',
  'purple',
  'teal',
] as const

/**
 * Convert string to a stable semantic color
 * Used for model tags, group badges, user avatars, etc.
 * Same string always returns the same color
 *
 * @param str - Input string (model name, group name, username, etc.)
 * @returns Semantic color name from TAG_COLORS
 *
 */
export function stringToColor(str: string): SemanticColor {
  let sum = 0
  for (let i = 0; i < str.length; i++) {
    sum += str.charCodeAt(i)
  }
  const index = sum % TAG_COLORS.length
  return TAG_COLORS[index]
}
