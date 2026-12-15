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
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ignoreHandledServerError } from '@/lib/handle-server-error'

import type { useUpdateOption } from '../hooks/use-update-option'
import type { ContentSettings } from '../types'

export function useContentVisibility(
  key: Extract<keyof ContentSettings, `console_setting.${string}_enabled`>,
  enabled: boolean,
  updateOption: ReturnType<typeof useUpdateOption>
) {
  const { t } = useTranslation()
  const [checked, setChecked] = useState(enabled)
  const saving = useRef(false)

  useEffect(() => {
    setChecked(enabled)
  }, [enabled])

  async function save(value: boolean) {
    // A second click can arrive before React Query renders isPending.
    if (saving.current) return
    saving.current = true
    try {
      await updateOption.mutateAsync({ key, value })
      setChecked(value)
      toast.success(t('Setting saved'))
    } finally {
      saving.current = false
    }
  }

  return {
    checked,
    onCheckedChange: (value: boolean) => ignoreHandledServerError(save(value)),
    disabled: updateOption.isPending,
  }
}
