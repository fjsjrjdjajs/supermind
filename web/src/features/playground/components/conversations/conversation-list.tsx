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
  MagnifyingGlassIcon,
  NotePencilIcon,
  SquareIcon,
  TrashIcon,
  WarningIcon,
} from '@phosphor-icons/react'
import { useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { ErrorState } from '@/components/error-state'
import { Button } from '@/components/ui/button'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@/components/ui/input-group'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { toIntlLocale } from '@/i18n/languages'
import { formatTimestampRelative } from '@/lib/format'
import { cn } from '@/lib/utils'

import type { ConversationActivity } from '../../hooks/use-saved-conversations'
import {
  filterConversations,
  groupConversations,
  type ConversationGroupKey,
} from '../../lib'
import type { SavedConversation } from '../../types'

export interface ConversationListProps {
  conversations: SavedConversation[] | undefined
  isLoading: boolean
  isError: boolean
  onRetry: () => void
  activeId: number | null
  activity?: ReadonlyMap<number, ConversationActivity>
  isGenerating?: boolean
  /** While switching, deleting or resolving a failed save. */
  disabled?: boolean
  canResumeLocal?: (id: number) => boolean
  deleteDisabled?: boolean
  onStop?: (conversationKey: number) => void
  onSelect: (id: number) => void
  onNew: () => void
  onDelete: (id: number) => void
  className?: string
}

/** The saved conversations, newest first, with New chat and a search. */
export function ConversationList(props: ConversationListProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const groupIdPrefix = useId()
  const searchRef = useRef<HTMLInputElement>(null)
  const groupLabels: Record<ConversationGroupKey, string> = {
    today: t('Today'),
    yesterday: t('Yesterday'),
    earlier: t('Earlier'),
  }
  const [query, setQuery] = useState('')
  const [pendingDelete, setPendingDelete] = useState<SavedConversation | null>(
    null
  )

  // Regenerating an earlier reply copies the first question. Two branches
  // can also share the same timestamp, so distinguish them by a stable ID.
  const defaultTitle = t('New chat')
  const duplicateTitles = useMemo(() => {
    const seen = new Set<string>()
    const duplicates = new Set<string>()
    for (const chat of props.conversations ?? []) {
      const title = chat.title || defaultTitle
      if (seen.has(title)) duplicates.add(title)
      seen.add(title)
    }
    return duplicates
  }, [props.conversations, defaultTitle])

  const groups = useMemo(
    () =>
      groupConversations(
        filterConversations(props.conversations ?? [], query),
        new Date()
      ),
    [props.conversations, query]
  )

  function activityFor(id: number) {
    if (id === props.activeId && props.isGenerating) return 'generating'
    return props.activity?.get(id)?.status
  }

  function cannotDelete(id: number) {
    return (
      props.deleteDisabled ||
      Boolean(activityFor(id)) ||
      (props.disabled && id === props.activeId)
    )
  }

  const renderBody = () => {
    if (props.isLoading && !props.conversations?.length) {
      return (
        <div className='grid gap-2 px-2 pt-2' aria-hidden='true'>
          <Skeleton className='h-9' />
          <Skeleton className='h-9' />
          <Skeleton className='h-9' />
        </div>
      )
    }
    if (props.isError && !props.conversations?.length) return null
    if (groups.length === 0) {
      return (
        <p className='text-muted-foreground text-ui px-2 py-6 text-center text-balance'>
          {query.trim()
            ? t('No conversations match your search.')
            : t('No saved conversations yet.')}
        </p>
      )
    }
    return groups.map((group) => (
      <div
        key={group.key}
        role='group'
        aria-labelledby={`${groupIdPrefix}-${group.key}`}
        className='grid grid-cols-1 gap-1 pt-4 first:pt-3'
      >
        <p
          id={`${groupIdPrefix}-${group.key}`}
          className='text-subtle-foreground px-3 text-xs font-medium'
        >
          {groupLabels[group.key]}
        </p>
        <ul className='grid grid-cols-1 gap-0.5'>
          {group.conversations.map((conversation) => {
            const active = conversation.id === props.activeId
            const activity = activityFor(conversation.id)
            const generatingKey = props.activity?.get(
              conversation.id
            )?.generatingKey
            const title = conversation.title || defaultTitle
            const suffix = duplicateTitles.has(title)
              ? `#${conversation.id}`
              : ''
            const label = suffix ? `${title} ${suffix}` : title
            return (
              <li
                key={conversation.id}
                tabIndex={-1}
                className='group focus-ring relative rounded-md'
              >
                <button
                  type='button'
                  aria-current={active ? 'true' : undefined}
                  disabled={
                    props.disabled &&
                    !active &&
                    !props.canResumeLocal?.(conversation.id)
                  }
                  onClick={() => props.onSelect(conversation.id)}
                  className={cn(
                    'focus-ring relative grid w-full min-w-0 gap-0.5 rounded-md py-2 ps-3 pe-8 text-start transition-colors duration-(--motion-feedback) disabled:cursor-not-allowed disabled:text-muted-foreground/50',
                    generatingKey !== undefined && 'pe-10',
                    active
                      ? 'bg-brand-subtle text-foreground font-medium'
                      : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                  )}
                >
                  {active && (
                    <span
                      aria-hidden='true'
                      className='bg-brand absolute inset-y-3 start-0 w-0.5 rounded-full'
                    />
                  )}
                  <span
                    className='text-ui flex min-w-0 items-baseline gap-1.5'
                    title={label}
                  >
                    <span className='truncate'>{title}</span>{' '}
                    {suffix && (
                      <span className='text-subtle-foreground text-2xs shrink-0 font-mono'>
                        {suffix}
                      </span>
                    )}
                  </span>{' '}
                  <span
                    className={cn(
                      'text-subtle-foreground text-2xs flex min-w-0 items-center gap-1.5 font-normal',
                      !activity && 'font-mono tabular-nums',
                      activity === 'generating' && 'text-signal',
                      activity === 'unsaved' && 'text-warning-text'
                    )}
                  >
                    {activity === 'unsaved' && (
                      <WarningIcon className='size-3 shrink-0' />
                    )}
                    {(activity === 'generating' || activity === 'saving') && (
                      <Spinner className='size-3 shrink-0' aria-hidden='true' />
                    )}
                    {activity === 'generating' && t('Generating response…')}
                    {activity === 'saving' && t('Saving...')}
                    {activity === 'unsaved' && t('Unsaved changes')}
                    {!activity &&
                      formatTimestampRelative(
                        conversation.updated_at,
                        'seconds',
                        locale,
                        'short'
                      )}
                  </span>
                </button>
                {generatingKey !== undefined && props.onStop ? (
                  <Button
                    type='button'
                    variant='secondary'
                    size='icon'
                    className='text-signal absolute end-1 top-1/2 -translate-y-1/2'
                    aria-label={t('Stop response in {{title}}', {
                      title: label,
                    })}
                    title={t('Stop')}
                    onClick={(event) => {
                      // The stop button disappears. Keep keyboard focus in
                      // this row even when its conversation cannot be opened.
                      event.currentTarget
                        .closest('li')
                        ?.focus({ preventScroll: true })
                      props.onStop?.(generatingKey)
                    }}
                  >
                    <SquareIcon weight='fill' />
                  </Button>
                ) : (
                  <Button
                    variant='ghost'
                    size='icon-xs'
                    aria-label={t('Delete conversation: {{title}}', {
                      title: label,
                    })}
                    disabled={cannotDelete(conversation.id)}
                    onClick={() =>
                      setPendingDelete({ ...conversation, title: label })
                    }
                    className='text-muted-foreground hover:text-destructive absolute end-1 top-1/2 -translate-y-1/2 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100'
                  >
                    <TrashIcon />
                  </Button>
                )}
              </li>
            )
          })}
        </ul>
      </div>
    ))
  }

  return (
    <div className={cn('flex min-h-0 min-w-0 flex-col', props.className)}>
      <div className='grid gap-2 border-b p-3'>
        <Button
          variant='outline'
          className='justify-start'
          disabled={props.disabled}
          onClick={props.onNew}
        >
          <NotePencilIcon className='text-signal' />
          {t('New chat')}
        </Button>
        <InputGroup>
          <InputGroupAddon>
            <MagnifyingGlassIcon />
          </InputGroupAddon>
          <InputGroupInput
            ref={searchRef}
            type='search'
            aria-label={t('Search conversations')}
            placeholder={t('Search conversations')}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </InputGroup>
      </div>
      <div className='min-h-0 flex-1 overflow-y-auto px-2 pb-3'>
        {renderBody()}
        {props.isError && (
          <ErrorState
            className='min-h-0 py-6'
            title={t('Could not load conversations')}
            onRetry={props.onRetry}
          />
        )}
      </div>

      <ConfirmDialog
        destructive
        disabled={pendingDelete !== null && cannotDelete(pendingDelete.id)}
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null)
        }}
        title={t('Delete this conversation?')}
        desc={
          <>
            <span className='text-foreground block font-medium wrap-anywhere'>
              {pendingDelete?.title}
            </span>
            {t('It is removed from your saved conversations for good.')}
          </>
        }
        confirmText={t('Delete')}
        // The deleted row's button is gone; the search stays.
        finalFocus={searchRef}
        handleConfirm={() => {
          if (pendingDelete) props.onDelete(pendingDelete.id)
          setPendingDelete(null)
        }}
      />
    </div>
  )
}
