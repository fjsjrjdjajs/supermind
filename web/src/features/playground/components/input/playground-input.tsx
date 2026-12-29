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
import { ArrowsInIcon, ArrowsOutIcon } from '@phosphor-icons/react'
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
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
import { Button } from '@/components/ui/button'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { useIsMobile } from '@/hooks/use-mobile'
import { cn } from '@/lib/utils'

import { getSubmittableInputText, isModelAvailable } from '../../lib'
import type {
  ModelOption,
  GroupOption,
  ParameterEnabled,
  PlaygroundConfig,
} from '../../types'
import {
  ConfirmCurrentText,
  MessageLengthFeedback,
} from './message-length-feedback'
import { PlaygroundInputControls } from './playground-input-controls'
import { PlaygroundInputTools } from './playground-input-tools'
import { useMessageLimit } from './use-message-limit'

const MAX_IMAGES = 4
const MAX_IMAGE_BYTES = 5 * 1024 * 1024

interface PlaygroundInputProps {
  config: PlaygroundConfig
  onSubmit: (text: string, images: string[]) => void
  onDraftChange?: (hasDraft: boolean) => void
  onExpandedChange?: (expanded: boolean) => void
  shortScreen?: boolean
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
  onExpandedChange,
  shortScreen = false,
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
  const mobile = useIsMobile()
  const field = useRef<HTMLTextAreaElement>(null)
  const limit = useMessageLimit(text, field)
  const [confirmSend, setConfirmSend] = useState(false)
  const [size, setSize] = useState<
    'auto' | 'keyboard' | 'expanded' | 'compact'
  >('auto')
  const expanded = size === 'expanded' || (size === 'keyboard' && shortScreen)
  const sizeLabel = expanded
    ? t('Collapse message field')
    : t('Expand message field')

  // Grow only once the available lines run out. An explicit collapse wins
  // until the keyboard is hidden, the text is cleared or the draft is sent.
  useLayoutEffect(() => {
    if (size === 'expanded') return
    const input = field.current
    if (!shortScreen || !text) {
      if (size !== 'auto') setSize('auto')
    } else if (
      size === 'auto' &&
      input &&
      input.scrollHeight > input.clientHeight + 1
    ) {
      setSize('keyboard')
    }
  }, [text, shortScreen, size])
  useLayoutEffect(() => {
    onExpandedChange?.(expanded)
  }, [expanded, onExpandedChange])
  // The keyboard, image strip and resize control can all change the row
  // count. A textarea keeps its old scrollTop when it shrinks, hiding an
  // end caret until the next keystroke. Never move a selection or reader.
  useLayoutEffect(() => {
    const input = field.current
    if (!input || typeof ResizeObserver === 'undefined') return
    let height = input.clientHeight
    const resize = new ResizeObserver(() => {
      const wasTaller = height > input.clientHeight
      height = input.clientHeight
      if (wasTaller && input.selectionStart === input.value.length) {
        input.scrollTop = input.scrollHeight
      }
    })
    resize.observe(input)
    return () => resize.disconnect()
  }, [])
  const [hasAttachments, setHasAttachments] = useState(false)
  const hasDraft = hasAttachments || text.trim() !== ''
  // Leave the notice and group switch in view when there is no usable
  // editor. Keep the textarea mounted for input events when a model returns.
  const hideEmptyField =
    shortScreen &&
    modelsUnavailable &&
    !temporarilyUnavailable &&
    !isGenerating &&
    !expanded &&
    !text &&
    !hasAttachments &&
    !limit.rejected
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
    setSize('auto')
  }

  return (
    <div
      className={cn(
        'grid shrink-0 grid-cols-1 px-2 pb-2 md:px-4 md:pb-4',
        expanded && 'min-h-0 flex-1 grid-rows-[minmax(0,1fr)] pt-2 md:pt-4'
      )}
    >
      <PromptInput
        accept='image/*'
        className={cn('relative', expanded && 'flex min-h-0 flex-col')}
        dropDisabled={composerDisabled}
        submitDisabled={limit.rejected}
        groupClassName={cn(
          'bg-card overflow-hidden rounded-lg has-[[data-slot=input-group-control]:disabled]:opacity-100',
          expanded && 'min-h-0 flex-1 overflow-y-auto'
        )}
        maxFileSize={MAX_IMAGE_BYTES}
        maxFiles={MAX_IMAGES}
        onAttachmentsChange={setHasAttachments}
        multiple
        onError={(error) => toast.error(error.message)}
        onSubmit={handleSubmit}
      >
        <PromptInputHeader className='shrink-0 px-2 pt-2 empty:hidden md:px-3 md:pt-3'>
          <PromptInputAttachments>
            {(file) => <PromptInputAttachment data={file} compact={mobile} />}
          </PromptInputAttachments>
        </PromptInputHeader>
        <div
          hidden={hideEmptyField}
          className={hideEmptyField ? undefined : 'contents'}
        >
          {/* A terminal prompt line: the `>` sits on the first line of text,
            and a click on it puts the cursor in the field. */}
          <div
            className={cn('flex w-full min-w-0', expanded && 'min-h-16 flex-1')}
          >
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
              aria-describedby={`${textareaId}-length`}
              autoComplete='off'
              aria-label={t('Ask anything')}
              autoCorrect='off'
              autoCapitalize='off'
              spellCheck={false}
              className={cn(
                'ps-2.5 pe-4 pt-3.5 pb-1 leading-6 break-normal wrap-anywhere disabled:opacity-50 md:text-base md:leading-6',
                expanded
                  ? 'field-sizing-fixed h-full max-h-none min-h-0'
                  : 'max-h-[min(12rem,27dvh)] min-h-[min(3.75rem,15dvh)] md:min-h-[min(4.75rem,15dvh)]'
              )}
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
            id={`${textareaId}-length`}
            text={text}
            rejected={limit.rejected}
            tooLong={limit.tooLong}
            action={
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type='button'
                      size='icon-sm'
                      variant='ghost'
                      className='text-muted-foreground size-8 md:size-7'
                      aria-label={sizeLabel}
                      aria-expanded={expanded}
                      aria-controls={textareaId}
                      disabled={composerDisabled && !expanded && !text}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => {
                        const collapsed = shortScreen ? 'compact' : 'auto'
                        setSize(expanded ? collapsed : 'expanded')
                        field.current?.focus({ preventScroll: true })
                      }}
                    >
                      {expanded ? <ArrowsInIcon /> : <ArrowsOutIcon />}
                    </Button>
                  }
                />
                <TooltipContent>{sizeLabel}</TooltipContent>
              </Tooltip>
            }
          />
        </div>
        <PromptInputFooter
          className={cn(
            'bg-muted shrink-0 px-2 py-2 md:px-3',
            !hideEmptyField && 'border-t'
          )}
        >
          <PlaygroundInputControls
            disabled={composerDisabled}
            onConfirmSend={
              limit.rejected ? () => setConfirmSend(true) : undefined
            }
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
      <ConfirmCurrentText
        open={confirmSend}
        action={t('Send')}
        disabled={composerDisabled || !hasModel || !!isGenerating}
        onCancel={() => setConfirmSend(false)}
        onConfirm={() => {
          // Re-enable this draft before the browser dispatches submit. The
          // ordinary form handler still validates the model and reads files.
          flushSync(() => {
            setConfirmSend(false)
            limit.resetRejection()
          })
          field.current?.form?.requestSubmit()
        }}
      />
    </div>
  )
}
