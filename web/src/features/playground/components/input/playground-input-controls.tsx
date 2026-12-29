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
import { PaperPlaneTiltIcon, SquareIcon } from '@phosphor-icons/react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { PromptInputButton } from '@/components/ai-elements/prompt-input'
import { ModelGroupSelector } from '@/components/model-group-selector'

import { getInputControlState } from '../../lib'
import type { GroupOption, ModelOption } from '../../types'

type PlaygroundInputControlsProps = {
  disabled?: boolean
  groups: GroupOption[]
  groupValue: string
  /** The chosen model is in the loaded list of the chosen group. */
  hasModel: boolean
  isGenerating?: boolean
  isModelLoading?: boolean
  models: ModelOption[]
  modelValue: string
  onGroupChange: (value: string) => void
  onConfirmSend?: () => void
  onModelChange: (value: string) => void
  onStop?: () => void
  /** Defaults to `disabled`. */
  selectorDisabled?: boolean
  text: string
  tools: ReactNode
}

export function PlaygroundInputControls({
  disabled,
  groups,
  groupValue,
  hasModel,
  isGenerating,
  isModelLoading = false,
  models,
  modelValue,
  onConfirmSend,
  onGroupChange,
  onModelChange,
  onStop,
  selectorDisabled,
  text,
  tools,
}: PlaygroundInputControlsProps) {
  const { t } = useTranslation()
  const { canSubmit, isSelectorDisabled, shouldShowStop } =
    getInputControlState({
      disabled,
      groups,
      hasModel,
      hasStopHandler: Boolean(onStop),
      isGenerating,
      isModelLoading,
      selectorDisabled,
      text,
    })

  // Keep the open selector, its search and the focus target when rotating.
  // The model and action share a row, even when the tools need their own.
  return (
    <div className='flex w-full flex-col gap-2 min-[28rem]:flex-row min-[28rem]:flex-wrap min-[28rem]:items-center'>
      {tools}
      <div className='flex min-w-0 items-center justify-end gap-2 min-[28rem]:ms-auto min-[28rem]:max-sm:flex-1'>
        <ModelGroupSelector
          selectedModel={modelValue}
          models={models}
          onModelChange={onModelChange}
          selectedGroup={groupValue}
          groups={groups}
          onGroupChange={onGroupChange}
          disabled={isSelectorDisabled}
          className='max-sm:min-w-0 max-sm:shrink max-[28rem]:h-10 max-[28rem]:max-w-none max-[28rem]:flex-1'
        />
        {shouldShowStop ? (
          <PromptInputButton
            onClick={onStop}
            aria-label={t('Stop')}
            variant='default'
            type='button'
            className='max-sm:size-10 max-sm:p-0'
          >
            <SquareIcon weight='fill' size={16} />
            <span className='hidden sm:inline'>{t('Stop')}</span>
          </PromptInputButton>
        ) : (
          <PromptInputButton
            aria-label={t('Send')}
            disabled={!canSubmit}
            type={onConfirmSend ? 'button' : 'submit'}
            onClick={onConfirmSend}
            variant='default'
            className='max-sm:size-10 max-sm:p-0'
          >
            <PaperPlaneTiltIcon size={16} />
            <span className='hidden sm:inline'>{t('Send')}</span>
          </PromptInputButton>
        )}
      </div>
    </div>
  )
}
