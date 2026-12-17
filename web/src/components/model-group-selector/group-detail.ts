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
import { translateServerText } from '@/lib/server-error-message'

export interface GroupDetailSource {
  value?: string
  ratio?: number | string
  desc?: string
  description?: string
}

/**
 * The line under a group name: its description and billing ratio. Built-in
 * descriptions arrive as English source keys, and the auto group has a
 * non-numeric ratio.
 */
export function formatGroupDetail(
  group: GroupDetailSource,
  t: (key: string, options?: Record<string, unknown>) => string
): string {
  const description =
    group.desc && group.desc !== group.value
      ? translateServerText(t, group.desc)
      : (group.description ?? '')
  if (group.ratio == null || group.ratio === '') return description
  const value = typeof group.ratio === 'number' ? group.ratio : t('Auto')
  const ratio = t('Ratio: {{value}}', { value })
  return description.trim() ? `${description} · ${ratio}` : ratio
}
