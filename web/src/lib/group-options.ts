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
import type { TFunction } from 'i18next'

// The admin directory lists configured ratios. Accounts and channels can
// already use default before its first ratio is configured.
export function getAdminGroupNames(groups: readonly string[] = []): string[] {
  return [...new Set(['default', ...groups])]
}

export function getGroupLabel(group: string, t: TFunction): string {
  const main = t('Main group')
  if (group === 'default') return main
  if (
    group === main ||
    group === 'Main group' ||
    group === t('Same as account') ||
    group === 'Same as account'
  ) {
    return t('{{group}} (custom)', { group })
  }
  return group
}

export function getGroupOptions(
  groups: readonly string[],
  t: TFunction,
  currentGroup?: string
) {
  const options = groups.map((value) => ({
    value,
    label: getGroupLabel(value, t),
    keywords: value === 'default' ? [value] : undefined,
  }))
  if (!currentGroup || groups.includes(currentGroup)) return options

  // Keep a saved assignment visible without making it selectable.
  return [
    ...options,
    {
      value: currentGroup,
      label: t('{{group}} (Unavailable)', {
        group: getGroupLabel(currentGroup, t),
      }),
      disabled: true,
    },
  ]
}

export function getAccountGroupOptions(
  groups: readonly string[] | undefined,
  t: TFunction,
  currentGroup?: string
) {
  const names = getAdminGroupNames(groups).filter(
    (name) => name !== '' && name !== 'auto'
  )
  return getGroupOptions(names, t, currentGroup)
}
