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
/* eslint-disable react-refresh/only-export-components */
import { useQueryClient } from '@tanstack/react-query'
import type { OnChangeFn, SortingState } from '@tanstack/react-table'
import React, {
  createContext,
  useContext,
  useState,
  useCallback,
  useMemo,
  useEffect,
  useLayoutEffect,
  useRef,
  type Dispatch,
  type ReactNode,
  type RefObject,
  type SetStateAction,
} from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'

import { useChannelUpstreamUpdates } from '../hooks/use-channel-upstream-updates'
import { channelsQueryKeys, handleUpdateTagField } from '../lib'
import type { Channel } from '../types'

// ============================================================================
// Types
// ============================================================================

type DialogType =
  | 'create-channel'
  | 'update-channel'
  | 'test-channel'
  | 'balance-query'
  | 'fetch-models'
  | 'ollama-models'
  | 'inference-status'
  | 'multi-key-manage'
  | 'tag-batch-edit'
  | 'edit-tag'
  | 'copy-channel'
  | null

type UpstreamUpdateState = ReturnType<typeof useChannelUpstreamUpdates>

type ChannelsContextType = {
  open: DialogType
  setOpen: (open: DialogType) => void
  currentRow: Channel | null
  setCurrentRow: (row: Channel | null) => void
  currentTag: string | null
  setCurrentTag: (tag: string | null) => void
  enableTagMode: boolean
  setEnableTagMode: (enabled: boolean) => void
  sorting: SortingState
  setSorting: OnChangeFn<SortingState>
  batchMode: boolean
  setBatchMode: (enabled: boolean) => void
  sensitiveVisible: boolean
  setSensitiveVisible: (visible: boolean) => void
  priorityActionContainer: HTMLDivElement | null
  setPriorityActionContainer: (container: HTMLDivElement | null) => void
  upstream: UpstreamUpdateState
}

// ============================================================================
// Context
// ============================================================================

const ChannelsContext = createContext<ChannelsContextType | undefined>(
  undefined
)

// ============================================================================
// Provider
// ============================================================================

export function ChannelsProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState<DialogType>(null)
  const [currentRow, setCurrentRow] = useState<Channel | null>(null)
  const [currentTag, setCurrentTag] = useState<string | null>(null)
  const [enableTagMode, setEnableTagMode] = useState(() => {
    return localStorage.getItem('enable-tag-mode') === 'true'
  })
  const [sorting, setSorting] = useState<SortingState>(() => [
    {
      id:
        localStorage.getItem('channels-id-sort') === 'true' ? 'id' : 'priority',
      desc: true,
    },
  ])
  const idSort = sorting[0]?.id === 'id'
  useEffect(() => {
    // Retain the existing ID-sort preference for returning users.
    localStorage.setItem('channels-id-sort', String(idSort))
  }, [idSort])
  const [batchMode, setBatchMode] = useState(false)
  const [sensitiveVisible, setSensitiveVisible] = useState(true)
  const [priorityActionContainer, setPriorityActionContainer] =
    useState<HTMLDivElement | null>(null)

  const queryClient = useQueryClient()
  const refreshChannels = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: channelsQueryKeys.all })
  }, [queryClient])
  const upstream = useChannelUpstreamUpdates(refreshChannels)

  // useState setters are stable, so the context value only needs to change when
  // an actual state value changes. Memoizing avoids handing every consumer
  // (including all channel cards/cells) a brand-new object on each render.
  const value = useMemo<ChannelsContextType>(
    () => ({
      open,
      setOpen,
      currentRow,
      setCurrentRow,
      currentTag,
      setCurrentTag,
      enableTagMode,
      setEnableTagMode,
      sorting,
      setSorting,
      batchMode,
      setBatchMode,
      sensitiveVisible,
      setSensitiveVisible,
      priorityActionContainer,
      setPriorityActionContainer,
      upstream,
    }),
    [
      open,
      currentRow,
      currentTag,
      enableTagMode,
      sorting,
      batchMode,
      sensitiveVisible,
      priorityActionContainer,
      upstream,
    ]
  )

  return (
    <ChannelsContext.Provider value={value}>
      {children}
    </ChannelsContext.Provider>
  )
}

// ============================================================================
// Hook
// ============================================================================

export function useChannels() {
  const context = useContext(ChannelsContext)
  if (!context) {
    throw new Error('useChannels must be used within ChannelsProvider')
  }
  return context
}

export type ChannelField = {
  // IDs are numeric. An aggregate row is identified by its tag string.
  row: number | string
  field: 'priority' | 'weight'
}

type FieldDraft = ChannelField & {
  modified: boolean
  text: string
  start: number
  end: number
  direction?: 'forward' | 'backward' | 'none'
}

type TagChange = {
  tag: string
  field: ChannelField['field']
  value: number
  open: boolean
}

type SavedField = ChannelField & {
  value: number
  message: string
}

type EditState = {
  saved: SavedField | null
  setSaved: Dispatch<SetStateAction<SavedField | null>>
  draft: FieldDraft | null
  setDraft: Dispatch<SetStateAction<FieldDraft | null>>
  inputRef: RefObject<HTMLInputElement | null>
  change: TagChange | null
  setChange: Dispatch<SetStateAction<TagChange | null>>
  trigger: RefObject<HTMLButtonElement | null>
}

const EditContext = createContext<EditState | null>(null)

export function useChannelFieldDraft() {
  const state = useContext(EditContext)
  if (!state) throw new Error('Missing ChannelNumberEditProvider')
  return state
}

// Keep one active field and one confirmation above the mobile and desktop
// layouts. A replacement for the same field reattaches the ref before layout.
export function ChannelNumberEditProvider({
  children,
}: {
  children: ReactNode
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState<FieldDraft | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const [saved, setSaved] = useState<SavedField | null>(null)
  const [change, setChange] = useState<TagChange | null>(null)
  const [saving, setSaving] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)

  useLayoutEffect(() => {
    // When the row actually disappeared, a later refetch must not revive it.
    if (draft && !inputRef.current) setDraft(null)
  }, [children, draft])

  // Mark the value that was actually saved. A floating success toast
  // would cover either the next editable field or the list controls.
  useEffect(() => {
    if (!saved) return
    const timeout = window.setTimeout(() => setSaved(null), 3000)
    return () => window.clearTimeout(timeout)
  }, [saved])

  const state = useMemo(
    () => ({
      draft,
      setDraft,
      inputRef,
      change,
      setChange,
      trigger,
      saved,
      setSaved,
    }),
    [draft, change, saved]
  )
  const close = () =>
    setChange((current) => current && { ...current, open: false })
  return (
    <EditContext.Provider value={state}>
      {children}
      <span aria-live='polite' aria-atomic='true' className='sr-only'>
        {saved?.message}
      </span>
      {change && (
        <ConfirmDialog
          open={change.open}
          onOpenChange={(open) => {
            if (!open && !saving) close()
          }}
          title={t('Confirm Batch Update')}
          desc={
            change.field === 'priority'
              ? t(
                  'Set the priority to {{value}} for every channel tagged “{{tag}}”, including channels hidden by filters?',
                  { value: change.value, tag: change.tag }
                )
              : t(
                  'Set the weight to {{value}} for every channel tagged “{{tag}}”, including channels hidden by filters?',
                  { value: change.value, tag: change.tag }
                )
          }
          confirmText={t('Update')}
          isLoading={saving}
          finalFocus={trigger}
          handleConfirm={async () => {
            if (saving) return
            setSaving(true)
            try {
              await handleUpdateTagField(
                change.tag,
                change.field,
                change.value,
                queryClient,
                (message) => {
                  setSaved({
                    row: change.tag,
                    field: change.field,
                    value: change.value,
                    message,
                  })
                  close()
                }
              )
            } finally {
              setSaving(false)
            }
          }}
        />
      )}
    </EditContext.Provider>
  )
}
