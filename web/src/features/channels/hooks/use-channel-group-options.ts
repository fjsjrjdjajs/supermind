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
import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { requireServerSuccess } from '@/lib/server-error-message'

import { getGroups } from '../api'
import { CHANNEL_FORM_DEFAULT_VALUES, parseGroups } from '../lib/channel-form'

export function useChannelGroupOptions(
  enabled = true,
  savedGroups = ''
): { label: string; value: string }[] {
  const { t } = useTranslation()
  const { data } = useQuery({
    queryKey: ['groups'],
    queryFn: async () => requireServerSuccess(await getGroups()),
    enabled,
    // The channel remains editable with its saved groups if the list fails.
    meta: { redirectOn500: false },
  })

  return useMemo(() => {
    // Removing a chip changes access in the draft, never the available choices.
    const groups = new Set([
      ...CHANNEL_FORM_DEFAULT_VALUES.group,
      ...(data?.data ?? []),
      ...parseGroups(savedGroups),
    ])
    return [...groups].map((value) => ({
      value,
      label: value === 'default' ? t('Main (default)') : value,
    }))
  }, [data, savedGroups, t])
}
