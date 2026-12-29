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
import {
  CheckIcon,
  ArrowCounterClockwiseIcon,
  PaperPlaneTiltIcon,
  XIcon,
} from '@phosphor-icons/react'
import { useEffect, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'

import { CodeBlockEditor } from '@/components/ai-elements/code-block'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'

import { getMessageEditorState } from '../../lib'
import type { Message } from '../../types'
import {
  ConfirmCurrentText,
  MessageLengthFeedback,
} from '../input/message-length-feedback'
import { useMessageLimit } from '../input/use-message-limit'

type PlaygroundMessageEditorProps = {
  editText: string
  message: Message
  onDirtyChange?: (editor: RefObject<HTMLElement | null> | null) => void
  onCancelEdit?: (open: boolean) => void
  onEditTextChange: (text: string) => void
  onSaveEdit?: (newContent: string) => void
  onSaveEditAndSubmit?: (newContent: string) => void
  originalText: string
}

export function PlaygroundMessageEditor({
  editText,
  message,
  onDirtyChange,
  onCancelEdit,
  onEditTextChange,
  onSaveEdit,
  onSaveEditAndSubmit,
  originalText,
}: PlaygroundMessageEditorProps) {
  const { t } = useTranslation()
  const editorFocus = useRef<HTMLElement>(null)
  const [showLeaveDialog, setShowLeaveDialog] = useState(false)
  const [confirmAction, setConfirmAction] = useState<'save' | 'submit' | null>(
    null
  )
  const { canSave, hasChanged, showSaveAndSubmit } = getMessageEditorState(
    message,
    editText,
    originalText
  )
  const limit = useMessageLimit(showSaveAndSubmit ? editText : '')
  const save = (action: 'save' | 'submit') => {
    if (action === 'submit') onSaveEditAndSubmit?.(editText)
    else onSaveEdit?.(editText)
  }

  useEffect(() => {
    if (!hasChanged) return
    onDirtyChange?.(editorFocus)

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
      return ''
    }

    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => {
      onDirtyChange?.(null)
      window.removeEventListener('beforeunload', handleBeforeUnload)
    }
  }, [hasChanged, onDirtyChange])

  const leaveEdit = () => {
    setShowLeaveDialog(false)
    onCancelEdit?.(false)
  }

  const handleCancel = () => {
    if (hasChanged) {
      setShowLeaveDialog(true)
      return
    }

    leaveEdit()
  }

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      if (showLeaveDialog) return
      handleCancel()
      return
    }

    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault()
      if (!canSave || (showSaveAndSubmit && limit.rejected)) return
      save(showSaveAndSubmit ? 'submit' : 'save')
    }
  }

  const editorActions = (
    <>
      {showSaveAndSubmit && (
        <Button
          aria-label={t('Save & Submit')}
          disabled={!canSave || !onSaveEditAndSubmit}
          onClick={() =>
            limit.rejected ? setConfirmAction('submit') : save('submit')
          }
          size='icon-sm'
          type='button'
        >
          <PaperPlaneTiltIcon className='size-4' />
        </Button>
      )}

      <Button
        aria-label={t('Save')}
        disabled={!canSave}
        onClick={() =>
          showSaveAndSubmit && limit.rejected
            ? setConfirmAction('save')
            : save('save')
        }
        size='icon-sm'
        type='button'
        variant={showSaveAndSubmit ? 'ghost' : 'default'}
      >
        <CheckIcon className='size-4' />
      </Button>

      {hasChanged && (
        <Button
          aria-label={t('Reset')}
          onClick={() => {
            limit.resetRejection()
            onEditTextChange(originalText)
          }}
          size='icon-sm'
          type='button'
          variant='ghost'
        >
          <ArrowCounterClockwiseIcon className='size-4' />
        </Button>
      )}

      <Button
        aria-label={t('Cancel')}
        onClick={handleCancel}
        size='icon-sm'
        type='button'
        variant='ghost'
      >
        <XIcon className='size-4' />
      </Button>
    </>
  )

  return (
    <div className='@container/editor flex w-full min-w-0 flex-col gap-2 group-[.is-assistant]:max-w-[78ch] sm:group-[.is-user]:max-w-[62ch] md:group-[.is-user]:max-w-[68ch] lg:group-[.is-user]:max-w-[72ch]'>
      <CodeBlockEditor
        acceptChange={showSaveAndSubmit ? limit.acceptChange : undefined}
        actions={editorActions}
        onPasteCapture={showSaveAndSubmit ? limit.onPasteCapture : undefined}
        onDropCapture={showSaveAndSubmit ? limit.onDropCapture : undefined}
        ariaLabel={t('Edit')}
        className='[&_.cm-scroller]:visible-scrollbar my-0 [--code-editor-max-height:min(36dvh,22rem)] [&_.cm-scroller]:overscroll-contain'
        language='markdown'
        onChange={onEditTextChange}
        onFocusCapture={(event) => {
          if (event.target.getAttribute('contenteditable') === 'true') {
            editorFocus.current = event.target
          }
        }}
        onKeyDown={handleKeyDown}
        rows={8}
        title={
          <span className='inline-flex items-center gap-2'>
            <span>{t('Edit')}</span>
            <span className='text-subtle-foreground normal-case @max-md/editor:sr-only'>
              {hasChanged ? t('Unsaved changes') : t('No changes')}
            </span>
          </span>
        }
        value={editText}
      />
      {showSaveAndSubmit && (
        <MessageLengthFeedback
          text={editText}
          rejected={limit.rejected}
          tooLong={limit.tooLong}
        />
      )}
      <ConfirmCurrentText
        open={confirmAction !== null}
        action={confirmAction === 'submit' ? t('Save & Submit') : t('Save')}
        disabled={
          !canSave || (confirmAction === 'submit' && !onSaveEditAndSubmit)
        }
        onCancel={() => setConfirmAction(null)}
        onConfirm={() => {
          if (confirmAction) save(confirmAction)
          setConfirmAction(null)
        }}
      />
      <ConfirmDialog
        cancelBtnText={t('Stay')}
        confirmText={t('Leave')}
        desc={t('You have unsaved changes. Are you sure you want to leave?')}
        destructive
        finalFocus={editorFocus}
        handleConfirm={leaveEdit}
        onOpenChange={(open) => {
          if (!open) setShowLeaveDialog(false)
        }}
        open={showLeaveDialog}
        title={t('Unsaved changes')}
      />
    </div>
  )
}
