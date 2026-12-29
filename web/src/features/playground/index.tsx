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
import { useQueryClient } from '@tanstack/react-query'
import { useBlocker } from '@tanstack/react-router'
import {
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { getGroupLabel } from '@/lib/group-options'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import { chatModelsKey, type ChatModelList } from './api'
import { NoModelsNotice } from './components/chat/no-models-notice'
import { PlaygroundChat } from './components/chat/playground-chat'
import { ConversationList } from './components/conversations/conversation-list'
import { ConversationSaveAlert } from './components/conversations/conversation-save-alert'
import { ConversationTools } from './components/conversations/conversation-tools'
import { PlaygroundInput } from './components/input/playground-input'
import {
  useChatHandler,
  usePlaygroundConversation,
  usePlaygroundOptions,
  usePlaygroundState,
} from './hooks'
import { isModelAvailable } from './lib'
import {
  ChatRuntimeContext,
  ChatRuntimeDispatch,
  type ChatRuntime,
} from './runtime-context'
import type { Message } from './types'

export function Playground() {
  const dispatch = useContext(ChatRuntimeDispatch)
  const runtime = useContext(ChatRuntimeContext)
  useLayoutEffect(() => {
    dispatch({ type: 'visit', owner: <RuntimeOwner /> })
    return () => dispatch({ type: 'leave' })
  }, [dispatch])
  return runtime && <PlaygroundSession runtime={runtime} />
}

function RuntimeOwner() {
  const state = usePlaygroundState()
  const queryClient = useQueryClient()
  const userId = useAuthStore((s) => s.auth.user?.id)
  const chat = useChatHandler({
    conversationKey: state.conversations.composerKey,
    trackAnswerCharge: state.conversations.trackAnswerCharge,
    config: state.config,
    parameterEnabled: state.parameterEnabled,
    onMessageUpdate(updater) {
      if (!state.conversations.updateBackgroundAnswer(updater)) {
        state.updateMessages(updater)
      }
    },
    onModelUnavailable(group, model) {
      state.markModelUnavailable(group, model)
      // The request can finish after the user has left the chat. Keep its
      // exact selection pending until the server checks alternate channels.
      const queryKey = chatModelsKey(userId, group)
      queryClient.setQueryData<ChatModelList>(queryKey, (list) => {
        if (!list?.models.some((item) => item.value === model)) return list
        return {
          models: list.models.filter((item) => item.value !== model),
          unavailableModels: [...list.unavailableModels, model],
        }
      })
      void queryClient.invalidateQueries({
        queryKey: chatModelsKey(userId, null),
      })
      void queryClient.invalidateQueries({
        queryKey: ['playground-groups', userId],
      })
      void queryClient.invalidateQueries({ queryKey })
    },
  })
  const dispatch = useContext(ChatRuntimeDispatch)
  const pendingBranchAnswer = useRef<Message | null>(null)
  useLayoutEffect(() => {
    // Only the newly activated conversation's handlers may save its answer.
    if (
      pendingBranchAnswer.current &&
      state.messages.at(-1) === pendingBranchAnswer.current
    ) {
      pendingBranchAnswer.current = null
      state.conversations.scheduleSave(state.messages)
      chat.sendChat(state.messages)
    }
    const forkAndRegenerate = async (messages: Message[]) => {
      if (pendingBranchAnswer.current) return false
      pendingBranchAnswer.current = messages.at(-1) ?? null
      const opened = await state.conversations.forkConversation(messages)
      if (!opened) pendingBranchAnswer.current = null
      return opened
    }
    dispatch({
      type: 'update',
      runtime: { ...state, ...chat, forkAndRegenerate },
    })
  }, [dispatch, state, chat])
  return null
}

function PlaygroundSession({ runtime }: { runtime: ChatRuntime }) {
  const { t } = useTranslation()
  const [hasDraft, setHasDraft] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [shortScreen, setShortScreen] = useState(false)
  const chatPane = useRef<HTMLDivElement>(null)

  // Some phone browsers shrink the visual viewport, others resize the page.
  // Leave the browser in charge when the user has zoomed in.
  useLayoutEffect(() => {
    const pane = chatPane.current
    if (!pane) return
    const viewport = window.visualViewport
    const fit = () => {
      const narrow = window.innerWidth < 960
      const overlay =
        narrow &&
        viewport &&
        viewport.scale === 1 &&
        viewport.height < window.innerHeight
      const height = overlay ? viewport.height : window.innerHeight
      const top = pane.getBoundingClientRect().top
      pane.style.maxHeight = overlay
        ? `${Math.max(0, height - top + viewport.offsetTop)}px`
        : ''
      setShortScreen(narrow && height <= 540)
    }
    fit()
    window.addEventListener('resize', fit)
    viewport?.addEventListener('resize', fit)
    viewport?.addEventListener('scroll', fit)
    return () => {
      window.removeEventListener('resize', fit)
      viewport?.removeEventListener('resize', fit)
      viewport?.removeEventListener('scroll', fit)
    }
  }, [])
  const [dirtyEditor, setDirtyEditor] =
    useState<RefObject<HTMLElement | null> | null>(null)
  const [savingEdit, setSavingEdit] = useState(false)
  const [pendingAction, setPendingAction] = useState<
    | { kind: 'switch'; conversationId: number | null }
    | { kind: 'edit'; message: Message }
    | {
        kind: 'regenerate'
        message: Message
        fork: boolean
        missingImages: boolean
      }
    | {
        kind: 'submit-edit'
        content: string
        fork: boolean
        missingImages: boolean
      }
    | { kind: 'discard' }
    | null
  >(null)
  const blocker = useBlocker({
    disabled: !dirtyEditor && !hasDraft && !savingEdit,
    shouldBlockFn: ({ current, next }) => current.routeId !== next.routeId,
    withResolver: true,
    enableBeforeUnload: hasDraft || savingEdit,
  })
  const awaitingDecision =
    pendingAction !== null || blocker.status === 'blocked'
  const submittingEdit = pendingAction?.kind === 'submit-edit'
  const confirmingAnswer =
    submittingEdit || pendingAction?.kind === 'regenerate'
  const {
    config,
    parameterEnabled,
    messages,
    isLoadingMessages,
    groups,
    updateMessages,
    setGroups,
    updateConfig,
    updateParameterEnabled,
    conversations,
    sendChat,
    stopGeneration,
    isGenerating,
  } = runtime

  const {
    models,
    pickerGroup,
    pickerModel,
    onGroupChange,
    onModelChange,
    isLoadingModels,
    areModelsUnavailable,
    hasUnavailableModels,
    hasModelsInOtherGroups,
    canSwitchGroups,
  } = usePlaygroundOptions({
    currentGroup: config.group,
    currentModel: config.model,
    keepRejectedModel: config.keepRejectedModel,
    // Keep the destination stable through confirmation and the asynchronous
    // reservation of a new conversation, before its request is in flight.
    selectionInUse:
      runtime.selectionInUse || confirmingAnswer || isLoadingMessages,
    setGroups,
    updateConfig,
  })
  // Only a choice made for this rejected answer authorizes a replacement.
  // Even identical model IDs can have different prices in different groups.
  const [replacement, setReplacement] = useState<{
    answer: Message
    group: string
    model: string
  }>()
  const latest = messages.at(-1)
  const needsReplacement =
    latest?.errorCode === 'model_not_found' &&
    (latest.requestedModel !== pickerModel ||
      latest.requestedGroup !== pickerGroup) &&
    (replacement?.answer !== latest ||
      replacement.group !== pickerGroup ||
      replacement.model !== pickerModel)
  const selectedModel = needsReplacement ? '' : pickerModel
  const canSend = isModelAvailable(models, selectedModel, isLoadingModels)
  const noModelsNotice = areModelsUnavailable ? (
    <NoModelsNotice
      hasModelsInOtherGroups={hasModelsInOtherGroups}
      temporarilyUnavailable={hasUnavailableModels}
    />
  ) : null

  const {
    editingMessageKey,
    handleSendMessage,
    handleRegenerateMessage,
    handleEditMessage,
    handleEditOpenChange,
    applyEdit,
    handleDeleteMessage,
  } = usePlaygroundConversation({
    messages,
    updateMessages,
    sendChat,
    forkAndRegenerate: (messages) => {
      if (!dirtyEditor) return runtime.forkAndRegenerate(messages)
      // The loading indicator unmounts the editor. Its text is still a
      // draft until the server has actually created the new conversation.
      setSavingEdit(true)
      return runtime
        .forkAndRegenerate(messages)
        .finally(() => setSavingEdit(false))
    },
    canSend,
  })

  const requestRegeneration = (message: Message) =>
    handleRegenerateMessage(message, (fork, missingImages) => {
      if (!missingImages && !fork && !dirtyEditor) return false
      setPendingAction({ kind: 'regenerate', message, fork, missingImages })
      return true
    })

  const requestEditedAnswer = (content: string) =>
    applyEdit(content, true, (fork, missingImages) =>
      setPendingAction({ kind: 'submit-edit', content, fork, missingImages })
    )

  const confirmingFork = confirmingAnswer && pendingAction.fork
  // The group list can refresh before its previously cached models do.
  const destinationUnavailable =
    confirmingAnswer &&
    (!canSend || !groups.some((group) => group.value === pickerGroup))
  const missingImages = confirmingAnswer && pendingAction.missingImages
  const discardsDraft = hasDraft || (!submittingEdit && Boolean(dirtyEditor))
  const canRetry =
    !isLoadingMessages && !conversations.issue && !conversations.isDeleting
  const canStartAnswer = canRetry && !isGenerating

  const listBusy = isLoadingMessages || conversations.isDeleting
  const canResumeLocal = (id: number) =>
    !listBusy &&
    conversations.activeId !== null &&
    conversations.activity.get(id)?.hasLocalChanges === true

  const canSwitch = (id: number | null) =>
    !listBusy && (!conversations.issue || (id !== null && canResumeLocal(id)))

  const switchConversation = (id: number | null) => {
    if (!canSwitch(id)) return
    handleEditOpenChange(false)
    if (id === null) void conversations.startNewConversation()
    else void conversations.openConversation(id)
  }

  const requestSwitch = (id: number | null) => {
    if (id !== null && id === conversations.activeId) return
    if (hasDraft || dirtyEditor) {
      setPendingAction({ kind: 'switch', conversationId: id })
      return
    }
    switchConversation(id)
  }

  const discardChanges = () => {
    handleEditOpenChange(false)
    conversations.discardChanges()
  }

  const confirmAction = () => {
    if (!pendingAction) {
      blocker.proceed?.()
      return
    }

    // Back can be pressed over an existing dialog. Confirm only the action
    // named in that dialog, never the navigation behind it.
    blocker.reset?.()
    setPendingAction(null)
    switch (pendingAction.kind) {
      case 'edit':
        handleEditMessage(pendingAction.message)
        break
      case 'regenerate':
        if (canStartAnswer) handleRegenerateMessage(pendingAction.message)
        break
      case 'submit-edit':
        if (canStartAnswer) applyEdit(pendingAction.content, true)
        break
      case 'discard':
        if (conversations.issue) discardChanges()
        break
      case 'switch':
        switchConversation(pendingAction.conversationId)
        break
    }
  }

  let title = t('Unsaved changes')
  let confirmText = t('Leave')
  let warning = t('You have unsaved changes. Are you sure you want to leave?')
  const leavingChat = !pendingAction || pendingAction.kind === 'switch'
  if (leavingChat && hasDraft && !dirtyEditor && !savingEdit) {
    title = t('Unsent message')
    warning = t('Your draft and any attachments will be lost.')
    confirmText = t('Discard draft')
  } else if (leavingChat && hasDraft && dirtyEditor) {
    warning = t('Unsaved edits and drafts in this chat will be lost.')
  } else if (submittingEdit && confirmingFork) {
    title = t('Send the edited question in a new chat?')
    confirmText = t('Send')
    warning = t('The unsent draft in the message field will be lost.')
  } else if (confirmingFork) {
    title = t('Regenerate in a new chat?')
    confirmText = t('Regenerate')
  } else if (pendingAction?.kind === 'discard') {
    confirmText = t('Discard changes')
    warning = t('Unsaved edits and drafts in this chat will be lost.')
  }

  if (missingImages) {
    if (!confirmingFork) title = t('Send without images?')
    confirmText = t('Send without images')
  }

  // Opening and deleting the same conversation must never overlap. Deleting
  // a different conversation can still run while the open one gets an answer.
  const conversationListProps = {
    conversations: conversations.conversationList,
    isLoading: conversations.conversationsQuery.isPending,
    isError: conversations.conversationsQuery.isError,
    onRetry: () => void conversations.conversationsQuery.refetch(),
    activeId: conversations.activeId,
    activity: conversations.activity,
    isGenerating,
    disabled: listBusy || conversations.issue !== null,
    canResumeLocal: conversations.issue ? canResumeLocal : undefined,
    deleteDisabled: listBusy,
    onStop: runtime.stopConversation,
    onSelect: requestSwitch,
    onNew: () => requestSwitch(null),
    onDelete: (id: number) => void conversations.deleteConversation(id),
  }

  return (
    <div className='@container/playground flex size-full min-h-0 overflow-hidden'>
      <aside
        aria-label={t('Conversations')}
        className='bg-card hidden w-64 shrink-0 border-r @4xl/playground:flex'
      >
        <ConversationList {...conversationListProps} className='flex-1' />
      </aside>
      <div
        ref={chatPane}
        className='relative flex size-full min-h-0 min-w-0 flex-col overflow-hidden'
      >
        {/* Keep the conversation mounted when the editor fills the pane. */}
        <div
          className={cn(
            'flex min-h-0 flex-1 flex-col overflow-hidden',
            expanded && 'invisible'
          )}
          inert={expanded}
        >
          <PlaygroundChat
            messages={messages}
            isLoadingMessages={isLoadingMessages}
            onRegenerateMessage={
              canSend && canRetry ? requestRegeneration : undefined
            }
            onEditDirtyChange={setDirtyEditor}
            onEditMessage={(message) => {
              if (dirtyEditor && message.key !== editingMessageKey) {
                setPendingAction({ kind: 'edit', message })
              } else {
                handleEditMessage(message)
              }
            }}
            onDeleteMessage={handleDeleteMessage}
            onSelectPrompt={handleSendMessage}
            promptsDisabled={!canSend}
            emptyNotice={noModelsNotice}
            isGenerating={isGenerating}
            editingKey={editingMessageKey}
            onCancelEdit={handleEditOpenChange}
            onSaveEdit={(newContent) => applyEdit(newContent, false)}
            onSaveEditAndSubmit={
              canStartAnswer ? requestEditedAnswer : undefined
            }
          />
        </div>

        <div
          className={cn(
            'visible-scrollbar mx-auto min-h-0 w-full max-w-4xl overflow-y-auto overscroll-contain',
            expanded
              ? 'flex h-full shrink-0 flex-col'
              : 'max-h-[calc(100%-4rem)]'
          )}
        >
          {/* An empty chat shows the notice in place of its prompts. */}
          {noModelsNotice && messages.length > 0 && !isLoadingMessages && (
            <div className='px-4 pb-2'>{noModelsNotice}</div>
          )}
          {conversations.issue && (
            <div className='px-4 pb-2'>
              <ConversationSaveAlert
                issue={conversations.issue}
                disabled={isGenerating || isLoadingMessages}
                onDiscard={() => {
                  if (hasDraft || dirtyEditor) {
                    setPendingAction({ kind: 'discard' })
                  } else {
                    discardChanges()
                  }
                }}
                onSaveAsNew={conversations.saveAsNewConversation}
                onRetry={conversations.retrySave}
              />
            </div>
          )}
          <PlaygroundInput
            key={conversations.composerKey}
            config={config}
            disabled={isGenerating || isLoadingMessages || awaitingDecision}
            onDraftChange={setHasDraft}
            shortScreen={shortScreen}
            onExpandedChange={setExpanded}
            groups={groups}
            groupValue={pickerGroup}
            isGenerating={isGenerating}
            isModelLoading={isLoadingModels}
            modelValue={selectedModel}
            models={models}
            onGroupChange={onGroupChange}
            onConfigChange={updateConfig}
            onModelChange={(model) => {
              if (latest?.errorCode === 'model_not_found') {
                setReplacement({ answer: latest, group: pickerGroup, model })
              }
              onModelChange(model)
            }}
            onParameterEnabledChange={updateParameterEnabled}
            onStop={stopGeneration}
            onSubmit={handleSendMessage}
            parameterEnabled={parameterEnabled}
            modelsUnavailable={areModelsUnavailable}
            temporarilyUnavailable={hasUnavailableModels}
            canSwitchGroups={canSwitchGroups}
            leadingTools={<ConversationTools {...conversationListProps} />}
          />
        </div>
      </div>
      <ConfirmDialog
        open={awaitingDecision}
        disabled={
          pendingAction !== null &&
          (isLoadingMessages ||
            destinationUnavailable ||
            (pendingAction.kind === 'switch'
              ? !canSwitch(pendingAction.conversationId)
              : isGenerating))
        }
        finalFocus={dirtyEditor ?? undefined}
        onOpenChange={(open) => {
          if (!open) {
            setPendingAction(null)
            blocker.reset?.()
          }
        }}
        title={title}
        desc={
          confirmingFork || missingImages || destinationUnavailable ? (
            <>
              {(confirmingFork || destinationUnavailable) && (
                <p
                  aria-live='polite'
                  className='text-foreground font-medium wrap-anywhere'
                >
                  {destinationUnavailable
                    ? t('Choose another model or try again later.')
                    : t(
                        'This request will use model “{{model}}” in group “{{group}}”.',
                        {
                          model: selectedModel,
                          group: getGroupLabel(pickerGroup, t),
                        }
                      )}
                </p>
              )}
              {missingImages && (
                <p>
                  {t(
                    'Some images in this conversation are unavailable. To include them, attach them to a new message.'
                  )}
                </p>
              )}
              {confirmingFork &&
                t(
                  'The new chat will start from this question. You can reopen the full conversation from the chat list.'
                )}
              {((confirmingFork && discardsDraft) ||
                (!confirmingFork && dirtyEditor && !submittingEdit)) && (
                <p>{warning}</p>
              )}
            </>
          ) : (
            warning
          )
        }
        cancelBtnText={t('Stay')}
        confirmText={confirmText}
        destructive={!confirmingFork || discardsDraft}
        handleConfirm={confirmAction}
      />
    </div>
  )
}
