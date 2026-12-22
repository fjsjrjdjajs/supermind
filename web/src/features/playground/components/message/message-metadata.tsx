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
import { Fragment, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { toIntlLocale } from '@/i18n/languages'
import { formatDurationMs, formatLogQuota, formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import type { MessageAlignment } from '../../lib'
import type { Message } from '../../types'

type MessageMetadataProps = {
  alignment: MessageAlignment
  message: Message
}

function formatMessageTime(
  locale: string | undefined,
  timestamp?: number
): string | undefined {
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp)) {
    return undefined
  }

  return new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(new Date(timestamp))
}

export function MessageMetadata(props: MessageMetadataProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const messageTime = formatMessageTime(locale, props.message.createdAt)
  const durationMs = props.message.durationMs
  const duration =
    typeof durationMs === 'number' && Number.isFinite(durationMs)
      ? formatDurationMs(durationMs, locale)
      : undefined
  const { usage, quota } = props.message
  // What the relay reported and the usage log charged for this answer.
  const details: Array<{ key: string; node: ReactNode }> = []
  if (usage?.model) {
    details.push({
      key: 'model',
      node: <span className='font-mono'>{usage.model}</span>,
    })
  }
  if (usage) {
    details.push({
      key: 'tokens',
      node: t('Tokens: {{input}} in / {{output}} out', {
        input: formatNumber(usage.promptTokens, locale),
        output: formatNumber(usage.completionTokens, locale),
      }),
    })
  }
  if (quota !== undefined) {
    details.push({
      key: 'cost',
      node: t('Cost: {{amount}}', { amount: formatLogQuota(quota) }),
    })
  }
  if (duration) {
    details.push({
      key: 'duration',
      node:
        props.message.stoppedByUser || props.message.interrupted
          ? t('Elapsed: {{duration}}', { duration })
          : t('Response time: {{duration}}', { duration }),
    })
  }

  if (!messageTime && details.length === 0) {
    return null
  }

  return (
    <div
      className={cn(
        'text-muted-foreground mt-1 flex min-h-4 flex-wrap items-center gap-x-1.5 gap-y-1 text-2xs leading-none',
        props.alignment === 'right' && 'justify-end'
      )}
    >
      {messageTime && <time>{messageTime}</time>}
      {details.map((detail, index) => (
        <Fragment key={detail.key}>
          {(messageTime || index > 0) && <span aria-hidden='true'>·</span>}
          <span>{detail.node}</span>
        </Fragment>
      ))}
    </div>
  )
}
