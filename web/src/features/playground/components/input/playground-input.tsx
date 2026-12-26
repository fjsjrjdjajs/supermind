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
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  PromptInput,
  PromptInputAttachment,
  PromptInputAttachments,
  PromptInputFooter,
  PromptInputHeader,
  PromptInputTextarea,
  type PromptInputMessage,
} from '@/components/ai-elements/prompt-input'

import { getSubmittableInputText, isModelAvailable } from '../../lib'
import type {
  ModelOption,
  GroupOption,
  ParameterEnabled,
  PlaygroundConfig,
} from '../../types'
import { MessageLengthFeedback } from './message-length-feedback'
import { PlaygroundInputControls } from './playground-input-controls'
import { PlaygroundInputTools } from './playground-input-tools'
import { useMessageLimit } from './use-message-limit'

const MAX_IMAGES = 4
const MAX_IMAGE_BYTES = 5 * 1024 * 1024

interface PlaygroundInputProps {
  config: PlaygroundConfig
  onSubmit: (text: string, images: string[]) => void
  onDraftChange?: (hasDraft: boolean) => void
  onStop?: () => void
  disabled?: boolean
  isGenerating?: boolean
  models: ModelOption[]
  modelValue: string
  onModelChange: (value: string) => void
  isModelLoading?: boolean
  groups: GroupOption[]
  groupValue: string
  onGroupChange: (value: string) => void
  /** Controls shown first among the input's tools. */
  leadingTools?: ReactNode
  onConfigChange: <K extends keyof PlaygroundConfig>(
    key: K,
    value: PlaygroundConfig[K]
  ) => void
  onParameterEnabledChange: (
    key: keyof ParameterEnabled,
    value: boolean
  ) => void
  parameterEnabled: ParameterEnabled
  /** A group without models can still offer a switch to another group. */
  modelsUnavailable?: boolean
  /** Keep drafts editable while waiting for the group to recover. */
  temporarilyUnavailable?: boolean
  canSwitchGroups?: boolean
}

export function PlaygroundInput({
  config,
  onSubmit,
  onDraftChange,
  onStop,
  disabled,
  isGenerating,
  models,
  modelValue,
  onModelChange,
  isModelLoading = false,
  groups,
  groupValue,
  onGroupChange,
  leadingTools,
  onConfigChange,
  onParameterEnabledChange,
  parameterEnabled,
  modelsUnavailable = false,
  temporarilyUnavailable = false,
  canSwitchGroups = false,
}: PlaygroundInputProps) {
  const { t } = useTranslation()
  const composerDisabled =
    disabled || (modelsUnavailable && !temporarilyUnavailable)
  const selectorDisabled = disabled || (modelsUnavailable && !canSwitchGroups)
  const [text, setText] = useState('')
  const field = useRef<HTMLTextAreaElement>(null)
  const limit = useMessageLimit(text, field)
  const [hasAttachments, setHasAttachments] = useState(false)
  const hasDraft = hasAttachments || text.trim() !== ''
  useLayoutEffect(() => {
    onDraftChange?.(hasDraft)
  }, [hasDraft, onDraftChange])
  const textareaId = useId()
  // Enter submits the form even while the Send button is disabled.
  const hasModel = isModelAvailable(models, modelValue, isModelLoading)

  const handleSubmit = (message: PromptInputMessage) => {
    const submittableText = getSubmittableInputText(
      message,
      composerDisabled || limit.rejected,
      hasModel
    )

    // PromptInput clears attachments unless submit throws, so keep them for a retry
    if (!submittableText) throw new Error('Nothing to submit')
    onSubmit(
      submittableText,
      (message.files ?? []).map((file) => file.url)
    )
    setText('')
  }

  return (
    <div className='grid shrink-0 grid-cols-1 px-2 pb-2 md:px-4 md:pb-4'>
      <PromptInput
        accept='image/*'
        className='relative'
        dropDisabled={composerDisabled}
        submitDisabled={limit.rejected}
        groupClassName='bg-card overflow-hidden rounded-lg has-[[data-slot=input-group-control]:disabled]:opacity-100'
        maxFileSize={MAX_IMAGE_BYTES}
        maxFiles={MAX_IMAGES}
        onAttachmentsChange={setHasAttachments}
        multiple
        onError={(error) => toast.error(error.message)}
        onSubmit={handleSubmit}
      >
        <PromptInputHeader className='px-3 pt-3 empty:hidden'>
          <PromptInputAttachments>
            {(file) => <PromptInputAttachment data={file} />}
          </PromptInputAttachments>
        </PromptInputHeader>
        {/* A terminal prompt line: the `>` sits on the first line of text,
            and a click on it puts the cursor in the field. */}
        <div className='flex w-full min-w-0'>
          <label
            htmlFor={textareaId}
            aria-hidden='true'
            className='text-signal shrink-0 cursor-text ps-3 pt-3.5 font-mono text-base leading-6 font-medium select-none md:ps-4'
          >
            &gt;
          </label>
          <PromptInputTextarea
            ref={field}
            id={textareaId}
            autoComplete='off'
            aria-label={t('Ask anything')}
            autoCorrect='off'
            autoCapitalize='off'
            spellCheck={false}
            className='max-h-[min(12rem,27dvh)] min-h-[min(5rem,15dvh)] ps-2.5 pe-4 pt-3.5 pb-3 leading-6 disabled:opacity-50 md:min-h-[min(6rem,15dvh)] md:text-base md:leading-6 [@media(max-height:28rem)]:max-h-14'
            disabled={composerDisabled}
            onPasteCapture={limit.onPasteCapture}
            onDropCapture={limit.onDropCapture}
            onChange={(event) => {
              const next = event.currentTarget.value
              if (limit.acceptChange(next)) setText(next)
            }}
            placeholder={t('Ask anything')}
            value={text}
          />
        </div>

        <MessageLengthFeedback
          text={text}
          rejected={limit.rejected}
          tooLong={limit.tooLong}
          onDismiss={() => {
            limit.dismiss()
            field.current?.focus()
          }}
        />
        <PromptInputFooter className='bg-muted border-t px-2 py-2 md:px-3'>
          <PlaygroundInputControls
            disabled={composerDisabled || limit.rejected}
            groups={groups}
            groupValue={groupValue}
            hasModel={hasModel}
            isGenerating={isGenerating}
            isModelLoading={isModelLoading}
            models={models}
            modelValue={modelValue}
            onGroupChange={onGroupChange}
            onModelChange={onModelChange}
            onStop={onStop}
            selectorDisabled={selectorDisabled}
            text={text}
            tools={
              <PlaygroundInputTools
                config={config}
                disabled={composerDisabled}
                leadingTools={leadingTools}
                onConfigChange={onConfigChange}
                onParameterEnabledChange={onParameterEnabledChange}
                parameterEnabled={parameterEnabled}
              />
            }
          />
        </PromptInputFooter>
      </PromptInput>
    </div>
  )
}
