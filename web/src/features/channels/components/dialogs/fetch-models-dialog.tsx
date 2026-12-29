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
import { CircleNotchIcon } from '@phosphor-icons/react'
import { useQueryClient } from '@tanstack/react-query'
import { useState, useEffect, useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { useDialogRequest } from '@/hooks/use-dialog-request'
import { handleServerError } from '@/lib/handle-server-error'

import { fetchUpstreamModels, updateChannel } from '../../api'
import {
  channelsQueryKeys,
  normalizeModelName,
  parseModelsString,
} from '../../lib'
import { useChannels } from '../channels-provider'
import { UpstreamModelSelection } from '../upstream-model-selection'

function normalizeModelNameList(models: readonly string[]): string[] {
  return [...new Set(models.map((m) => normalizeModelName(m)).filter(Boolean))]
}

type FetchModelsDialogBaseProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  redirectModels?: string[]
  redirectSourceModels?: string[]
  customFetcher?: () => Promise<string[]>
  channelName?: string | null
}

type FetchModelsDialogProps = FetchModelsDialogBaseProps &
  (
    | {
        onModelsSelected: (models: string[]) => void
        existingModelsOverride: string[]
      }
    | {
        onModelsSelected?: undefined
        existingModelsOverride?: undefined
      }
  )

export function FetchModelsDialog({
  open,
  onOpenChange,
  onModelsSelected,
  redirectModels = [],
  redirectSourceModels = [],
  customFetcher,
  existingModelsOverride,
  channelName,
}: FetchModelsDialogProps) {
  const { t } = useTranslation()
  const { currentRow } = useChannels()
  const activeChannel = customFetcher ? null : currentRow
  const beginRequest = useDialogRequest(open, activeChannel?.id)
  const queryClient = useQueryClient()
  const [isFetching, setIsFetching] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [fetchedModels, setFetchedModels] = useState<string[]>([])
  const [candidateModels, setCandidateModels] = useState<string[]>([])
  const [selectedModels, setSelectedModels] = useState<string[]>([])

  // Parse existing models
  const existingModels = useMemo(
    () =>
      existingModelsOverride ?? parseModelsString(activeChannel?.models || ''),
    [existingModelsOverride, activeChannel?.models]
  )

  const fetchedModelSet = new Set(normalizeModelNameList(fetchedModels))
  const redirectSourceSet = new Set(
    normalizeModelNameList(redirectSourceModels)
  )
  const hasUnlistedModels = normalizeModelNameList([
    ...candidateModels,
    ...selectedModels,
  ]).some(
    (model) => !fetchedModelSet.has(model) && !redirectSourceSet.has(model)
  )

  useEffect(() => {
    if (open && (activeChannel || customFetcher)) {
      setIsSaving(false)
      void handleFetchModels()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, activeChannel?.id, customFetcher])

  const handleFetchModels = async () => {
    if (!activeChannel && !customFetcher) return

    const isCurrent = beginRequest()
    setIsFetching(true)
    setFetchedModels([])
    setCandidateModels([])
    setSelectedModels([])
    try {
      let list: string[]
      if (customFetcher) {
        list = await customFetcher()
      } else {
        if (!activeChannel) return
        const response = await fetchUpstreamModels(activeChannel.id)
        if (!isCurrent()) return
        if (!response.success) {
          handleServerError(response, t('Failed to fetch models'))
          return
        }
        list = Array.isArray(response.data) ? response.data : []
      }
      if (!isCurrent()) return
      setFetchedModels(list)
      setCandidateModels(existingModels)
      setSelectedModels(existingModels)
      toast.success(t('Fetched {{count}} models', { count: list.length }))
    } catch (error) {
      if (isCurrent()) handleServerError(error, t('Failed to fetch models'))
    } finally {
      if (isCurrent()) setIsFetching(false)
    }
  }

  // A draft form can be cleared. A standalone channel update must keep
  // a model, just like the channel editor. The API omits empty strings.
  const emptySelection = !onModelsSelected && selectedModels.length === 0
  const confirmLabel = onModelsSelected ? t('Apply') : t('Save')

  const handleSave = async () => {
    // If onModelsSelected callback is provided, use it (form filling mode)
    if (onModelsSelected) {
      onModelsSelected(selectedModels)
      toast.success(t('Models filled to form'))
      onOpenChange(false)
      return
    }

    // Otherwise, directly save to API (standalone mode)
    if (!activeChannel || emptySelection || isSaving || isFetching) return
    const isCurrent = beginRequest()
    setIsSaving(true)
    try {
      const modelsString = selectedModels.join(',')
      const response = await updateChannel(activeChannel.id, {
        models: modelsString,
      })
      if (response.success) {
        void queryClient.invalidateQueries({
          queryKey: channelsQueryKeys.lists(),
        })
        if (!isCurrent()) return
        toast.success(t('Models updated successfully'))
        onOpenChange(false)
      } else if (isCurrent()) {
        handleServerError(response, t('Failed to update models'))
      }
    } catch (error: unknown) {
      if (isCurrent()) handleServerError(error, t('Failed to update models'))
    } finally {
      if (isCurrent()) setIsSaving(false)
    }
  }

  const handleClose = () => {
    setFetchedModels([])
    setCandidateModels([])
    setSelectedModels([])
    onOpenChange(false)
  }

  const showFooterActions =
    !!(activeChannel || customFetcher) &&
    !isFetching &&
    (fetchedModels.length > 0 || hasUnlistedModels)

  let dialogDescription: ReactNode = t('Fetch available models from upstream')
  if (activeChannel) {
    dialogDescription = (
      <>
        {t('Channel:')}{' '}
        <strong className='wrap-anywhere'>{activeChannel.name}</strong>
      </>
    )
  } else if (channelName) {
    dialogDescription = (
      <>
        {t('Channel:')} <strong className='wrap-anywhere'>{channelName}</strong>
      </>
    )
  }

  let dialogBody: ReactNode
  if (!activeChannel && !customFetcher) {
    dialogBody = (
      <div className='text-muted-foreground py-8 text-center'>
        {t('No channel selected')}
      </div>
    )
  } else if (isFetching) {
    dialogBody = (
      <div className='flex items-center justify-center py-12'>
        <CircleNotchIcon className='text-muted-foreground size-8 animate-spin' />
      </div>
    )
  } else if (fetchedModels.length === 0 && !hasUnlistedModels) {
    dialogBody = (
      <div className='text-muted-foreground py-8 text-center'>
        <p>{t('No models fetched yet.')}</p>
        <Button
          className='mt-4'
          onClick={handleFetchModels}
          disabled={isFetching}
        >
          {t('Fetch Models')}
        </Button>
      </div>
    )
  } else {
    dialogBody = (
      <UpstreamModelSelection
        models={fetchedModels}
        selected={selectedModels}
        onChange={setSelectedModels}
        existingModels={existingModels}
        redirectModels={redirectModels}
        redirectSourceModels={redirectSourceModels}
      />
    )
  }

  return (
    <Dialog
      open={open}
      onOpenChange={handleClose}
      title={t('Fetch Models')}
      description={dialogDescription}
      contentClassName='max-w-3xl'
      contentHeight='auto'
      bodyClassName='space-y-4'
      footer={
        showFooterActions ? (
          <>
            <Button variant='outline' onClick={handleClose} disabled={isSaving}>
              {t('Cancel')}
            </Button>
            <Button onClick={handleSave} disabled={isSaving || emptySelection}>
              {isSaving && (
                <CircleNotchIcon className='mr-2 size-4 animate-spin' />
              )}
              {isSaving ? t('Saving...') : confirmLabel}
            </Button>
          </>
        ) : null
      }
    >
      {dialogBody}
      {showFooterActions && emptySelection && (
        <p role='status' className='text-muted-foreground text-sm'>
          {t('Pick at least one model')}
        </p>
      )}
    </Dialog>
  )
}
