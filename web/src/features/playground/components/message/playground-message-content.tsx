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
import { InfoIcon, StopCircleIcon } from '@phosphor-icons/react'
import { useEffect, useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import {
  CodeBlock,
  CodeBlockCopyButton,
} from '@/components/ai-elements/code-block'
import { Loader } from '@/components/ai-elements/loader'
import { MessageContent } from '@/components/ai-elements/message'
import {
  Reasoning,
  ReasoningContent,
  ReasoningTrigger,
} from '@/components/ai-elements/reasoning'
import { Response } from '@/components/ai-elements/response'
import {
  Source,
  Sources,
  SourcesContent,
  SourcesTrigger,
} from '@/components/ai-elements/sources'
import { Button } from '@/components/ui/button'
import { toIntlLocale } from '@/i18n/languages'
import { formatUptime } from '@/lib/format'
import { cn } from '@/lib/utils'

import { MESSAGE_STATUS } from '../../constants'
import {
  getMessageAlignmentClass,
  getMessageContentState,
  isErrorMessage,
  type MessageAlignment,
} from '../../lib'
import { getMessageContentStyles } from '../../lib/message/message-styles'
import type { Message } from '../../types'
import { MessageError } from './message-error'
import { MessageMetadata } from './message-metadata'

function PendingResponse({ startedAt }: { startedAt?: number }) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [start] = useState(() => startedAt ?? Date.now())
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const seconds = Math.max(0, Math.floor((now - start) / 1000))
  return (
    <div className='flex flex-wrap items-center gap-2 py-2 text-sm'>
      <Loader
        aria-hidden='true'
        className='text-signal motion-reduce:animate-none'
      />
      <span role='status'>
        {seconds >= 15
          ? t('Still waiting for a response…')
          : t('Waiting for a response…')}
      </span>
      {seconds > 0 && (
        <span
          role='timer'
          className='text-muted-foreground font-mono text-xs tabular-nums'
        >
          {formatUptime(seconds, locale, 'second')}
        </span>
      )}
    </div>
  )
}

function UserPrompt({ text }: { text: string }) {
  const { t } = useTranslation()
  const id = useId()
  const [expanded, setExpanded] = useState(false)
  // Bound both long lines and tall pastes before asking Markdown to render them.
  let end = 0
  let lines = 1
  let characters = 0
  for (const character of text) {
    if (characters === 600 || (character === '\n' && lines === 8)) break
    if (character === '\n') lines++
    characters++
    end += character.length
  }
  if (end === text.length) return <Response final>{text}</Response>

  return (
    <>
      <div
        id={id}
        className={
          expanded
            ? 'visible-scrollbar max-h-[45dvh] overflow-y-auto overscroll-contain wrap-anywhere'
            : 'line-clamp-8 wrap-anywhere'
        }
      >
        {expanded ? (
          <Response final>{text}</Response>
        ) : (
          `${text.slice(0, end).trimEnd()}…`
        )}
      </div>
      <Button
        type='button'
        variant='link'
        size='xs'
        className='mt-1 px-0'
        aria-controls={id}
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        {expanded ? t('Collapse') : t('Show full message')}
      </Button>
    </>
  )
}

type PlaygroundMessageContentProps = {
  actions: ReactNode
  alignment: MessageAlignment
  errorActions?: ReactNode
  isSourceVisible?: boolean
  message: Message
  versionContent: string
}

export function PlaygroundMessageContent({
  actions,
  alignment,
  errorActions,
  isSourceVisible = false,
  message,
  versionContent,
}: PlaygroundMessageContentProps) {
  const { t } = useTranslation()
  const {
    displayContent,
    hasReasoning,
    hasSources,
    reasoningContent,
    showLoader,
    showMessageContent,
    sources,
  } = getMessageContentState(message, versionContent)
  const isError = isErrorMessage(message)
  const stopped = (message.stoppedByUser || message.interrupted) && !isError
  const hasAnswer =
    showMessageContent && (!isError || Boolean(message.errorMessage))
  const isMessageFinal =
    message.status !== MESSAGE_STATUS.LOADING &&
    message.status !== MESSAGE_STATUS.STREAMING

  return (
    <div
      className={cn(
        'flex w-full min-w-0 flex-col',
        getMessageAlignmentClass(alignment)
      )}
    >
      {hasSources && (
        <Sources>
          <SourcesTrigger count={sources.length} />
          <SourcesContent>
            {sources.map((source) => (
              <Source
                href={source.href}
                key={`${source.href}-${source.title}`}
                title={source.title}
              />
            ))}
          </SourcesContent>
        </Sources>
      )}

      {hasReasoning && (
        <Reasoning
          defaultOpen
          duration={message.reasoning?.duration}
          isStreaming={message.isReasoningStreaming}
        >
          <ReasoningTrigger />
          <ReasoningContent>{reasoningContent}</ReasoningContent>
        </Reasoning>
      )}

      {showLoader && (
        <PendingResponse startedAt={message.startedAt ?? message.createdAt} />
      )}

      {message.hadImages && !message.images?.length && (
        <p className='text-muted-foreground text-xs'>
          {t('Attached images are unavailable in saved chats.')}
        </p>
      )}

      {message.images && message.images.length > 0 && (
        <div className='mb-2 flex flex-wrap gap-2'>
          {message.images.map((url, index) => (
            <img
              alt={t('Attached image {{index}}', { index: index + 1 })}
              className='border-border max-h-40 max-w-60 rounded-md border object-cover'
              key={url}
              src={url}
            />
          ))}
        </div>
      )}

      {hasAnswer && isSourceVisible && (
        <CodeBlock
          code={versionContent}
          className='my-0 group-[.is-assistant]:w-full group-[.is-assistant]:max-w-[78ch]'
          collapsedLines={24}
          defaultCollapsed={false}
          language='markdown'
          maxExpandedLines={48}
          showLineNumbers
          showToolbar
          title={t('Raw response')}
        >
          <CodeBlockCopyButton />
        </CodeBlock>
      )}
      {hasAnswer && !isSourceVisible && (
        <MessageContent
          variant='flat'
          className={cn(getMessageContentStyles())}
        >
          {message.from === 'user' ? (
            <UserPrompt text={displayContent} />
          ) : (
            <Response final={isMessageFinal}>{displayContent}</Response>
          )}
        </MessageContent>
      )}
      {stopped && (
        <div
          role='status'
          className='text-muted-foreground text-ui flex items-center gap-1.5 py-1'
        >
          {message.interrupted ? (
            <InfoIcon aria-hidden='true' className='size-4' />
          ) : (
            <StopCircleIcon aria-hidden='true' className='size-4' />
          )}
          {message.interrupted
            ? t('Response incomplete')
            : t('Generation stopped')}
        </div>
      )}
      {isError && (
        <MessageError message={message} className='mb-2 wrap-anywhere' />
      )}
      {(isError || stopped || hasAnswer) && (
        <>
          <MessageMetadata alignment={alignment} message={message} />
          {isError ? errorActions : actions}
        </>
      )}
    </div>
  )
}
