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
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'

import { handleServerError } from '@/lib/handle-server-error'
import { useAuthStore } from '@/stores/auth-store'

import { chatModelsKey, getUserGroups, getUserModels } from '../api'
import {
  getGroupFallback,
  getModelFallback,
  getOptionLoadErrorMessage,
  shouldClearModelForGroup,
} from '../lib'
import type { GroupOption, PlaygroundConfig } from '../types'

type UsePlaygroundOptionsParams = {
  currentGroup: string
  currentModel: string
  keepRejectedModel?: boolean
  selectionInUse: boolean
  setGroups: (groups: GroupOption[]) => void
  updateConfig: <K extends keyof PlaygroundConfig>(
    key: K,
    value: PlaygroundConfig[K]
  ) => void
}

export function usePlaygroundOptions({
  currentGroup,
  currentModel,
  keepRejectedModel,
  selectionInUse,
  setGroups,
  updateConfig,
}: UsePlaygroundOptionsParams) {
  const { t } = useTranslation()
  const userId = useAuthStore((s) => s.auth.user?.id)

  const {
    data: catalog,
    error: modelsError,
    isError: isModelsError,
    isLoading: isLoadingModels,
  } = useQuery({
    queryKey: chatModelsKey(userId, currentGroup),
    queryFn: () => getUserModels(currentGroup),
    enabled: currentGroup !== '',
    // The operator may have just checked the provider on the Channels page.
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
    refetchInterval: (query) =>
      keepRejectedModel || query.state.data?.unavailableModels.length
        ? 60_000
        : false,
    meta: { errorToast: false, redirectOn500: false },
  })

  const {
    data: groupsData,
    error: groupsError,
    isError: isGroupsError,
  } = useQuery({
    queryKey: ['playground-groups', userId],
    queryFn: getUserGroups,
  })

  // Without a group, the server lists the models of every group the account
  // can use. Asked only when the chosen group has none and there are others,
  // so the chat suggests another group only when one has models.
  const modelsData = catalog?.models
  const awaitingModel = catalog?.unavailableModels.includes(currentModel)
  const hasOtherGroups = (groupsData?.length ?? 0) > 1
  const { data: anyGroupModelsData, isError: isAnyGroupError } = useQuery({
    // Group names are arbitrary strings, including "any-group".
    queryKey: chatModelsKey(userId, null),
    queryFn: () => getUserModels(''),
    enabled: modelsData?.length === 0 && hasOtherGroups,
    refetchOnMount: 'always',
    meta: { errorToast: false, redirectOn500: false },
  })

  useEffect(() => {
    if (!isModelsError) return

    handleServerError(
      modelsError,
      getOptionLoadErrorMessage(
        modelsError,
        t('Failed to load playground models')
      )
    )
  }, [isModelsError, modelsError, t])

  useEffect(() => {
    if (!isGroupsError) return

    handleServerError(
      groupsError,
      getOptionLoadErrorMessage(
        groupsError,
        t('Failed to load playground groups')
      )
    )
  }, [isGroupsError, groupsError, t])

  useEffect(() => {
    // A catalog refresh can remove the model before a background request
    // reports its rejection. Keep the selection until its outcome is known.
    if (selectionInUse || !modelsData || awaitingModel) return
    // A disabled or deleted channel can disappear from both lists. Only
    // release the original selection once the same ID is usable again.
    if (keepRejectedModel) {
      if (modelsData.some((model) => model.value === currentModel)) {
        updateConfig('keepRejectedModel', false)
      }
      return
    }

    const fallback = getModelFallback(modelsData, currentModel)

    if (fallback) {
      updateConfig('model', fallback)
      return
    }

    if (shouldClearModelForGroup(modelsData, currentModel)) {
      updateConfig('model', '')
    }
  }, [
    modelsData,
    currentModel,
    awaitingModel,
    keepRejectedModel,
    selectionInUse,
    updateConfig,
  ])

  useEffect(() => {
    if (!groupsData) return

    setGroups(groupsData)
    if (selectionInUse) return
    const fallback = getGroupFallback(groupsData, currentGroup)

    if (fallback) {
      updateConfig('group', fallback)
    }
  }, [groupsData, currentGroup, selectionInUse, setGroups, updateConfig])

  const hasModelsInOtherGroups =
    hasOtherGroups &&
    !isAnyGroupError &&
    (anyGroupModelsData?.models.length ?? 0) > 0
  return {
    // Only the chosen group's query can supply models for selection and sending.
    models: modelsData ?? [],
    hasUnavailableModels: Boolean(
      keepRejectedModel || catalog?.unavailableModels.length
    ),
    isLoadingModels,
    // The server answered with no group, or with no model for the chosen one.
    // Undefined data (loading, failed) is not an empty answer.
    areModelsUnavailable: groupsData?.length === 0 || modelsData?.length === 0,
    hasModelsInOtherGroups,
    // If the hint fails, the user can still check another group directly.
    canSwitchGroups:
      hasModelsInOtherGroups || (hasOtherGroups && isAnyGroupError),
  }
}
