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
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { useAuthStore } from '@/stores/auth-store'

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

export function Playground() {
  const userId = useAuthStore((state) => state.auth.user?.id)
  return <PlaygroundSession key={userId} />
}

function PlaygroundSession() {
  const { t } = useTranslation()
  const [hasDraft, setHasDraft] = useState(false)
  const [pendingSwitch, setPendingSwitch] = useState<{
    id: number | null
  } | null>(null)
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
  } = usePlaygroundState()

  const {
    models,
    isLoadingModels,
    areModelsUnavailable,
    hasModelsInOtherGroups,
    canSwitchGroups,
  } = usePlaygroundOptions({
    currentGroup: config.group,
    currentModel: config.model,
    setGroups,
    updateConfig,
  })
  // The gateway refuses a request without a model of the chosen group, so the
  // chat sends nothing until one is chosen.
  const canSend = isModelAvailable(models, config.model, isLoadingModels)
  const noModelsNotice = areModelsUnavailable ? (
    <NoModelsNotice hasModelsInOtherGroups={hasModelsInOtherGroups} />
  ) : null

  const { sendChat, stopGeneration, isGenerating } = useChatHandler({
    config,
    parameterEnabled,
    onMessageUpdate: updateMessages,
  })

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
    canSend,
  })

  const switchConversation = (id: number | null) => {
    handleEditOpenChange(false)
    if (id === null) void conversations.startNewConversation()
    else void conversations.openConversation(id)
  }

  const requestSwitch = (id: number | null) => {
    if (id !== null && id === conversations.activeId) return
    if (hasDraft) {
      setPendingSwitch({ id })
      return
    }
    switchConversation(id)
  }

  // Opening and deleting the same conversation must never overlap. Deleting
  // a different conversation can still run while the open one gets an answer.
  const listBusy = isLoadingMessages || conversations.isDeleting
  const conversationListProps = {
    conversations: conversations.conversationsQuery.data,
    isLoading: conversations.conversationsQuery.isPending,
    isError: conversations.conversationsQuery.isError,
    onRetry: () => void conversations.conversationsQuery.refetch(),
    activeId: conversations.activeId,
    // The chat stays on its conversation while an answer arrives or while
    // the alert waits for a decision about its unsaved changes.
    disabled: isGenerating || listBusy || conversations.issue !== null,
    deleteDisabled: listBusy,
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
      <div className='relative flex size-full min-h-0 min-w-0 flex-col overflow-hidden'>
        {/* Full-width scroll container: scrolling works even over side whitespace */}
        <div className='flex min-h-0 flex-1 flex-col overflow-hidden'>
          <PlaygroundChat
            messages={messages}
            isLoadingMessages={isLoadingMessages}
            onRegenerateMessage={handleRegenerateMessage}
            onEditMessage={handleEditMessage}
            onDeleteMessage={handleDeleteMessage}
            onSelectPrompt={handleSendMessage}
            promptsDisabled={!canSend}
            emptyNotice={noModelsNotice}
            isGenerating={isGenerating}
            editingKey={editingMessageKey}
            onCancelEdit={handleEditOpenChange}
            onSaveEdit={(newContent) => applyEdit(newContent, false)}
            onSaveEditAndSubmit={(newContent) => applyEdit(newContent, true)}
          />
        </div>

        {/* Keep part of the chat visible even with an unsaved draft and attachments. */}
        <div className='visible-scrollbar mx-auto max-h-[calc(100%-4rem)] min-h-0 w-full max-w-4xl overflow-y-auto overscroll-contain'>
          {/* An empty chat shows the notice in place of its prompts. */}
          {noModelsNotice && messages.length > 0 && !isLoadingMessages && (
            <div className='px-4 pb-2'>{noModelsNotice}</div>
          )}
          {conversations.issue && (
            <div className='px-4 pb-2'>
              <ConversationSaveAlert
                issue={conversations.issue}
                disabled={isGenerating}
                onDiscard={conversations.discardChanges}
                onSaveAsNew={conversations.saveAsNewConversation}
                onRetry={conversations.retrySave}
              />
            </div>
          )}
          <PlaygroundInput
            key={conversations.composerKey}
            config={config}
            disabled={
              isGenerating || isLoadingMessages || pendingSwitch !== null
            }
            onDraftChange={setHasDraft}
            groups={groups}
            groupValue={config.group}
            isGenerating={isGenerating}
            isModelLoading={isLoadingModels}
            modelValue={config.model}
            models={models}
            onGroupChange={(value) => updateConfig('group', value)}
            onConfigChange={updateConfig}
            onModelChange={(value) => updateConfig('model', value)}
            onParameterEnabledChange={updateParameterEnabled}
            onStop={stopGeneration}
            onSubmit={handleSendMessage}
            parameterEnabled={parameterEnabled}
            modelsUnavailable={areModelsUnavailable}
            canSwitchGroups={canSwitchGroups}
            leadingTools={<ConversationTools {...conversationListProps} />}
          />
        </div>
      </div>
      <ConfirmDialog
        open={pendingSwitch !== null}
        onOpenChange={(open) => {
          if (!open) setPendingSwitch(null)
        }}
        title={t('Unsaved changes')}
        desc={t('You have unsaved changes. Are you sure you want to leave?')}
        cancelBtnText={t('Stay')}
        confirmText={t('Leave')}
        destructive
        handleConfirm={() => {
          if (!pendingSwitch) return
          setPendingSwitch(null)
          switchConversation(pendingSwitch.id)
        }}
      />
    </div>
  )
}
