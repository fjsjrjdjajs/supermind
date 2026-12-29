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
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react'
import { useTranslation } from 'react-i18next'

import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from '@/components/ai-elements/conversation'
import { Loader } from '@/components/ai-elements/loader'
import { Message } from '@/components/ai-elements/message'
import { Button } from '@/components/ui/button'

import {
  getChatMessageRenderState,
  getEditingMessageContent,
  getMessageAlignment,
  getPreviousUserMessage,
  isErrorMessage,
} from '../../lib'
import type {
  Message as MessageType,
  PlaygroundMessageLayoutMode,
} from '../../types'
import { MessageActions } from '../message/message-actions'
import { MessageErrorActions } from '../message/message-error-actions'
import { PlaygroundMessageContent } from '../message/playground-message-content'
import { PlaygroundMessageEditor } from '../message/playground-message-editor'
import { PlaygroundEmptyState } from './playground-empty-state'

const MAX_RENDERED_HISTORY_MESSAGES = 24

interface PlaygroundChatProps {
  messages: MessageType[]
  onCopyMessage?: (message: MessageType) => void
  onRegenerateMessage?: (message: MessageType) => void
  onEditMessage?: (message: MessageType) => void
  onDeleteMessage?: (message: MessageType) => void
  onSelectPrompt?: (prompt: string) => void
  /** The starter prompts wait until a model is chosen. */
  promptsDisabled?: boolean
  /** Why the chat cannot start, shown in the empty chat instead of the prompts. */
  emptyNotice?: ReactNode
  isGenerating?: boolean
  isLoadingMessages?: boolean
  editingKey?: string | null
  onEditDirtyChange?: (editor: RefObject<HTMLElement | null> | null) => void
  onSaveEdit?: (newContent: string) => void
  onCancelEdit?: (open: boolean) => void
  onSaveEditAndSubmit?: (newContent: string) => void
  messageLayoutMode?: PlaygroundMessageLayoutMode
}

export function PlaygroundChat({
  messages,
  onCopyMessage,
  onRegenerateMessage,
  onEditMessage,
  onDeleteMessage,
  onSelectPrompt,
  promptsDisabled,
  emptyNotice,
  isGenerating = false,
  isLoadingMessages = false,
  editingKey,
  onEditDirtyChange,
  onSaveEdit,
  onCancelEdit,
  onSaveEditAndSubmit,
  messageLayoutMode = 'alternating',
}: PlaygroundChatProps) {
  const { t } = useTranslation()
  const [editText, setEditText] = useState('')
  const editorRow = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    editorRow.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [editingKey])
  const [originalText, setOriginalText] = useState('')
  const [sourceMessageKeys, setSourceMessageKeys] = useState<
    ReadonlySet<string>
  >(() => new Set())
  const [renderLimit, setRenderLimit] = useState(MAX_RENDERED_HISTORY_MESSAGES)
  const historyStart = Math.max(0, messages.length - renderLimit)
  const editingIndex = editingKey
    ? messages.findIndex((message) => message.key === editingKey)
    : -1
  const visibleMessageOffset =
    editingIndex < 0 ? historyStart : Math.min(historyStart, editingIndex)
  const visibleMessages = messages.slice(visibleMessageOffset)

  function handleToggleMessageSource(message: MessageType): void {
    setSourceMessageKeys((currentKeys) => {
      const nextKeys = new Set(currentKeys)

      if (nextKeys.has(message.key)) {
        nextKeys.delete(message.key)
      } else {
        nextKeys.add(message.key)
      }

      return nextKeys
    })
  }

  // Load the draft only when editing starts so later history updates keep it
  const [draftKey, setDraftKey] = useState<string | null>()
  if (draftKey !== editingKey) {
    setDraftKey(editingKey)
    const content = getEditingMessageContent(messages, editingKey)
    setEditText(content)
    setOriginalText(content)
  }

  let chatContent = visibleMessages.map((message, visibleMessageIndex) => {
    const messageIndex = visibleMessageOffset + visibleMessageIndex
    const { alwaysShowActions, content, isEditing } = getChatMessageRenderState(
      messages,
      message,
      messageIndex,
      editingKey
    )
    const isError = isErrorMessage(message)
    const previousUserMessage = isError
      ? getPreviousUserMessage(messages, messageIndex)
      : null
    const alignment = getMessageAlignment(message, messageLayoutMode)
    const isSourceVisible = sourceMessageKeys.has(message.key)

    return (
      <Message
        className='group flex-row-reverse py-2.5'
        from={message.from}
        key={message.key}
      >
        <div
          ref={isEditing ? editorRow : undefined}
          className='w-full min-w-0 flex-1 basis-full'
        >
          {isEditing ? (
            <PlaygroundMessageEditor
              editText={editText}
              message={message}
              onCancelEdit={onCancelEdit}
              onDirtyChange={onEditDirtyChange}
              onEditTextChange={setEditText}
              onSaveEdit={onSaveEdit}
              onSaveEditAndSubmit={onSaveEditAndSubmit}
              originalText={originalText}
            />
          ) : (
            <PlaygroundMessageContent
              alignment={alignment}
              actions={
                <MessageActions
                  message={message}
                  onCopy={onCopyMessage}
                  onRegenerate={onRegenerateMessage}
                  onToggleSource={handleToggleMessageSource}
                  onEdit={onEditMessage}
                  onDelete={onDeleteMessage}
                  isSourceVisible={isSourceVisible}
                  isGenerating={isGenerating}
                  alwaysVisible={alwaysShowActions}
                  className='mt-1.5'
                />
              }
              isSourceVisible={isSourceVisible}
              message={message}
              errorActions={
                isError ? (
                  <MessageErrorActions
                    disabled={isGenerating}
                    onRetry={
                      onRegenerateMessage
                        ? () => onRegenerateMessage(message)
                        : undefined
                    }
                    onEditPrompt={
                      onEditMessage && previousUserMessage
                        ? () => onEditMessage(previousUserMessage)
                        : undefined
                    }
                    onDelete={
                      onDeleteMessage
                        ? () => onDeleteMessage(message)
                        : undefined
                    }
                  />
                ) : undefined
              }
              versionContent={content}
            />
          )}
        </div>
      </Message>
    )
  })

  if (visibleMessages.length === 0 && onSelectPrompt) {
    chatContent = [
      <PlaygroundEmptyState
        key='empty'
        notice={emptyNotice}
        onSelectPrompt={onSelectPrompt}
        promptsDisabled={promptsDisabled}
      />,
    ]
  }

  if (isLoadingMessages) {
    chatContent = [
      <div
        className='text-muted-foreground flex min-h-[min(520px,calc(100svh-18rem))] items-center justify-center gap-2 text-sm'
        key='loading'
      >
        <Loader />
        <span>{t('Loading conversation...')}</span>
      </div>,
    ]
  }

  return (
    <Conversation
      targetScrollTop={(bottom, { scrollElement }) => {
        if (visibleMessages.length === 0) return 0
        // Keep the focused editor's actions visible when the keyboard opens
        // or a validation message makes the conversation taller.
        const editor = editorRow.current
        if (!editor?.contains(document.activeElement)) return bottom
        const offset =
          editor.getBoundingClientRect().top -
          scrollElement.getBoundingClientRect().top
        return Math.min(bottom, scrollElement.scrollTop + offset)
      }}
    >
      {/* Remove outer padding; apply padding to inner centered container to align with input */}
      <ConversationContent
        className={
          visibleMessages.length === 0
            ? 'flex min-h-full flex-col justify-center p-0'
            : 'p-0'
        }
      >
        <div className='short-viewport:py-2 mx-auto w-full max-w-4xl px-4 py-4'>
          {!isLoadingMessages && visibleMessageOffset > 0 && (
            <div className='flex justify-center pb-2'>
              <Button
                onClick={() =>
                  setRenderLimit(
                    (limit) => limit + MAX_RENDERED_HISTORY_MESSAGES
                  )
                }
                size='sm'
                variant='ghost'
              >
                {t('Show earlier messages ({{count}})', {
                  count: visibleMessageOffset,
                })}
              </Button>
            </div>
          )}
          {chatContent}
        </div>
      </ConversationContent>
      {visibleMessages.length > 0 && <ConversationScrollButton />}
    </Conversation>
  )
}
