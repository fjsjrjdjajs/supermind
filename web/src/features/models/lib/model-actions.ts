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
import type { QueryClient } from '@tanstack/react-query'
import i18next from 'i18next'
import { toast } from 'sonner'

import { handleServerError } from '@/lib/handle-server-error'
import { createServerError } from '@/lib/server-error-message'

import { updateModelStatus } from '../api'
import { invalidateVendorData } from '../vendor-api'

async function setModelVisibility(
  id: number,
  status: 0 | 1,
  queryClient?: QueryClient,
  onSuccess?: () => void
): Promise<void> {
  try {
    const response = await updateModelStatus(id, status)
    if (!response.success) throw createServerError(response)
  } catch (error) {
    handleServerError(
      error,
      status === 1
        ? i18next.t('Failed to show model in model square')
        : i18next.t('Failed to hide model from model square')
    )
    return
  } finally {
    if (queryClient) await invalidateVendorData(queryClient)
  }
  toast.success(
    status === 1
      ? i18next.t('Model shown in model square')
      : i18next.t('Model hidden from model square')
  )
  onSuccess?.()
}

export function handleEnableModel(
  id: number,
  queryClient?: QueryClient,
  onSuccess?: () => void
): Promise<void> {
  return setModelVisibility(id, 1, queryClient, onSuccess)
}

export function handleDisableModel(
  id: number,
  queryClient?: QueryClient,
  onSuccess?: () => void
): Promise<void> {
  return setModelVisibility(id, 0, queryClient, onSuccess)
}

export function handleToggleModelStatus(
  id: number,
  currentStatus: number,
  queryClient?: QueryClient,
  onSuccess?: () => void
): Promise<void> {
  const change = currentStatus === 1 ? handleDisableModel : handleEnableModel
  return change(id, queryClient, onSuccess)
}

async function setSelectedModelsVisibility(
  ids: number[],
  status: 0 | 1,
  queryClient?: QueryClient,
  onSuccess?: () => void
): Promise<void> {
  if (ids.length === 0) {
    toast.error(i18next.t('Please select at least one model'))
    return
  }

  // A deleted row can return 409 while the other updates are still in flight.
  const results = await Promise.allSettled(
    ids.map((id) => updateModelStatus(id, status))
  )
  const succeeded = results.filter(
    (result) => result.status === 'fulfilled' && result.value?.success
  ).length
  const failed = results.length - succeeded

  if (succeeded) {
    toast.success(
      status === 1
        ? i18next.t('Shown {{count}} models in model square', {
            count: succeeded,
          })
        : i18next.t('Hidden {{count}} models from model square', {
            count: succeeded,
          })
    )
  }
  if (failed) {
    toast.error(
      status === 1
        ? i18next.t('Failed to enable {{count}} model(s)', { count: failed })
        : i18next.t('Failed to disable {{count}} model(s)', { count: failed })
    )
  }
  if (queryClient) await invalidateVendorData(queryClient)
  if (succeeded) onSuccess?.()
}

export function handleBatchEnableModels(
  ids: number[],
  queryClient?: QueryClient,
  onSuccess?: () => void
): Promise<void> {
  return setSelectedModelsVisibility(ids, 1, queryClient, onSuccess)
}

export function handleBatchDisableModels(
  ids: number[],
  queryClient?: QueryClient,
  onSuccess?: () => void
): Promise<void> {
  return setSelectedModelsVisibility(ids, 0, queryClient, onSuccess)
}
