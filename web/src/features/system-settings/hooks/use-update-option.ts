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
import { useMutation, useQueryClient } from '@tanstack/react-query'
import i18next from 'i18next'
import { toast } from 'sonner'

import { captureRequestSession } from '@/lib/api'
import { handleServerError } from '@/lib/handle-server-error'
import { requireServerSuccess } from '@/lib/server-error-message'
import { STATUS_QUERY_KEY } from '@/lib/status-query'

import { updateSystemOption } from '../api'
import type { SystemOptionsResponse, UpdateOptionRequest } from '../types'

// These resources have independent caches in addition to the shared status.
function dependentQueries(key: string): readonly (readonly string[])[] {
  if (key === 'Notice') return [['notice']]
  if (key === 'legal.user_agreement') return [['user-agreement']]
  if (key === 'legal.privacy_policy') return [['privacy-policy']]
  if (key.startsWith('checkin_setting.')) return [['checkin-status']]
  if (key.startsWith('console_setting.uptime_kuma')) {
    return [['dashboard', 'uptime']]
  }
  if (/group/i.test(key)) {
    return [
      ['groups'],
      ['user-groups'],
      ['token-auto-groups'],
      ['playground-groups'],
      ['playground-models'],
      ['user-models'],
      ['user-models-ccswitch'],
    ]
  }
  return []
}

type SettingsWrite = {
  request: UpdateOptionRequest
  checkSession: () => void
}

export function useUpdateOption() {
  const queryClient = useQueryClient()
  const { checkSession: checkFormSession } = captureRequestSession()

  const mutation = useMutation({
    mutationFn: async ({ request, checkSession }: SettingsWrite) => {
      checkSession()
      const response = await updateSystemOption(request).finally(checkSession)
      return requireServerSuccess(response)
    },
    onSuccess: async (_, { request: { key, value }, checkSession }) => {
      checkSession()
      // PUT acknowledges the write. Only patch options GET already exposed;
      // write-only credentials must never be added to the shared cache.
      queryClient.setQueryData<SystemOptionsResponse>(
        ['system-options'],
        (cached) => {
          if (!cached) return cached
          const nextValue = String(value)
          const found = cached.data.some((option) => option.key === key)
          if (!found) return cached
          return {
            ...cached,
            data: cached.data.map((option) =>
              option.key === key ? { ...option, value: nextValue } : option
            ),
          }
        }
      )
      await Promise.all(
        [
          ['system-options'],
          STATUS_QUERY_KEY,
          ...(key.includes('Ratio') || key.includes('Pricing')
            ? [['pricing']]
            : []),
          ...(key.startsWith('Pay') ||
          key.startsWith('Epay') ||
          key.startsWith('Stripe') ||
          key.startsWith('Creem') ||
          key.startsWith('Waffo') ||
          key.includes('TopUp')
            ? [['wallet-topup-info']]
            : []),
          ...dependentQueries(key),
        ].map((queryKey) => queryClient.invalidateQueries({ queryKey }))
      )
    },
    onError: (error: Error) => {
      handleServerError(error, i18next.t('Failed to update setting'))
    },
  })

  async function mutateAsync(request: UpdateOptionRequest) {
    const result = await mutation.mutateAsync({
      request,
      checkSession: checkFormSession,
    })
    checkFormSession()
    return result
  }

  async function saveOptions(
    updates: UpdateOptionRequest[],
    onSaved?: (key: string) => void
  ) {
    // Every section reports an unchanged save the same way.
    if (!updates.length) {
      toast.info(i18next.t('No changes to save'))
      return
    }
    for (const update of updates) {
      await mutateAsync(update)
      onSaved?.(update.key)
    }
    toast.success(i18next.t('Setting updated successfully'))
  }

  return { isPending: mutation.isPending, mutateAsync, saveOptions }
}
