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
import { CircleNotchIcon, WarningCircleIcon } from '@phosphor-icons/react'
import { useQueryClient } from '@tanstack/react-query'
import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { MultiSelect } from '@/components/multi-select'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { handleServerError } from '@/lib/handle-server-error'
import { textLengthState } from '@/lib/text-length'

import { editTagChannels } from '../../api'
import { useChannelGroupOptions } from '../../hooks/use-channel-group-options'
import { useTagModels } from '../../hooks/use-tag-models'
import {
  channelTagLimit,
  parseModelsList,
  refreshChannelsAfterTagChange,
} from '../../lib'
import type { TagOperationParams } from '../../types'
import { ChannelTagField } from '../channel-tag-field'
import { useChannels } from '../channels-provider'
import { ModelMappingEditor } from '../model-mapping-editor'
import { TagModelsStatus } from '../tag-models-status'

type TagBatchEditDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function TagBatchEditDialog({
  open,
  onOpenChange,
}: TagBatchEditDialogProps) {
  const { t } = useTranslation()
  const { currentTag } = useChannels()
  const queryClient = useQueryClient()
  const [isSaving, setIsSaving] = useState(false)

  // Form fields
  const [newTag, setNewTag] = useState('')
  const tagLength = textLengthState(channelTagLimit(newTag, currentTag))
  const [modelDraft, setModelDraft] = useState<string | null>(null)
  const [modelMapping, setModelMapping] = useState('')
  const [groups, setGroups] = useState<string[]>([])

  const groupOptions = useChannelGroupOptions(open)

  const tagModels = useTagModels(open ? currentTag : null)
  const currentModels = tagModels.models
  const models =
    modelDraft === null ? '' : parseModelsList(modelDraft).join(',')
  const modelSaveBlocked = !!models && currentModels === null

  useEffect(() => {
    if (open && currentTag) {
      setNewTag(currentTag)
      setModelDraft(null)
      setModelMapping('')
      setGroups([])
    }
  }, [open, currentTag])

  const handleSave = async () => {
    if (!currentTag || modelSaveBlocked || tagLength.overLimit) return

    // Validate model mapping JSON if provided
    if (modelMapping.trim()) {
      try {
        JSON.parse(modelMapping)
      } catch {
        toast.error(t('Model mapping must be valid JSON'))
        return
      }
    }

    setIsSaving(true)
    try {
      const params: TagOperationParams = { tag: currentTag }

      if (newTag !== currentTag) {
        params.new_tag = newTag
      }

      // Only an explicit edit may replace the different lists across this tag.
      if (
        models &&
        currentModels !== null &&
        models !== parseModelsList(currentModels).join(',')
      ) {
        params.models = models
      }

      if (modelMapping.trim()) {
        params.model_mapping = modelMapping
      }

      if (groups.length > 0) {
        params.groups = groups.join(',')
      }

      // Check if there are any changes
      if (Object.keys(params).length === 1) {
        toast.warning(t('No changes made'))
        return
      }

      const response = await editTagChannels(params)
      if (response.success) {
        toast.success(t('Tag updated successfully'))
        refreshChannelsAfterTagChange(queryClient)
        handleClose()
      } else {
        handleServerError(response, t('Failed to update tag'))
      }
    } catch (error: unknown) {
      handleServerError(error, t('Failed to update tag'))
    } finally {
      setIsSaving(false)
    }
  }

  const handleClose = () => {
    onOpenChange(false)
  }

  if (!currentTag) return null

  return (
    <Dialog
      open={open}
      onOpenChange={handleClose}
      title={t('Batch Edit by Tag')}
      description={
        <>
          {t('Edit all channels with tag:')}{' '}
          <strong className='wrap-anywhere'>{currentTag}</strong>
        </>
      }
      contentClassName='max-w-2xl'
      contentHeight='auto'
      bodyClassName='space-y-4'
      footer={
        <>
          <Button variant='outline' onClick={handleClose} disabled={isSaving}>
            {t('Cancel')}
          </Button>
          <Button
            onClick={handleSave}
            disabled={isSaving || modelSaveBlocked || tagLength.overLimit}
          >
            {isSaving ? (
              <CircleNotchIcon className='mr-2 size-4 animate-spin' />
            ) : null}
            {isSaving ? t('Saving...') : t('Save')}
          </Button>
        </>
      }
    >
      <div className='space-y-4 py-4'>
        <Alert>
          <WarningCircleIcon className='size-4' />
          <AlertDescription>
            {t(
              'Changes apply to all channels with this tag. Empty model, mapping and group fields keep their current values.'
            )}
          </AlertDescription>
        </Alert>

        <ChannelTagField
          editing
          value={newTag}
          onChange={setNewTag}
          disabled={isSaving}
          length={tagLength}
        />
        {/* Models */}
        <div className='space-y-2'>
          <Label htmlFor='models'>{t('Models')}</Label>
          {currentModels === null ? (
            <TagModelsStatus
              failed={tagModels.failed}
              retry={tagModels.retry}
              onDiscardDraft={
                modelSaveBlocked ? () => setModelDraft(null) : undefined
              }
            />
          ) : (
            <Textarea
              id='models'
              placeholder={t(
                'Comma-separated model names (leave empty to keep current)'
              )}
              value={modelDraft ?? currentModels}
              onChange={(e) =>
                setModelDraft(
                  e.target.value === currentModels ? null : e.target.value
                )
              }
              disabled={isSaving}
              rows={3}
            />
          )}
          <p className='text-muted-foreground text-xs'>
            {t(
              'Current models for the longest channel in this tag. May not include all models from all channels.'
            )}
          </p>
        </div>

        {/* Model Mapping */}
        <div className='space-y-2'>
          <Label htmlFor='model-mapping'>{t('Model Mapping')}</Label>
          <ModelMappingEditor
            value={modelMapping}
            onChange={setModelMapping}
            disabled={isSaving}
          />
        </div>

        {/* Groups */}
        <div className='space-y-2'>
          <Label htmlFor='groups'>{t('Groups')}</Label>
          <MultiSelect
            id='groups'
            options={groupOptions}
            searchByLabel
            selected={groups}
            onChange={setGroups}
            disabled={isSaving}
            placeholder={t('Select groups (leave empty to keep current)')}
          />
          <p className='text-muted-foreground text-xs'>
            {t('User groups that can access channels with this tag')}
          </p>
        </div>
      </div>
    </Dialog>
  )
}
