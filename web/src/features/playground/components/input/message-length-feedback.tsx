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
import { useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import {
  countMessageCharacters,
  MAX_USER_MESSAGE_CHARACTERS,
} from '../../lib/input/message-length'

interface MessageLengthFeedbackProps {
  id?: string
  action?: ReactNode
  text: string
  rejected: boolean
  tooLong: boolean
}

export function MessageLengthFeedback({
  id,
  action,
  text,
  rejected,
  tooLong,
}: MessageLengthFeedbackProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const count = useMemo(() => countMessageCharacters(text), [text])
  const used = formatNumber(count, locale)
  const max = formatNumber(MAX_USER_MESSAGE_CHARACTERS, locale)
  const warning = rejected || tooLong

  return (
    <div className='w-full shrink-0'>
      <div
        className={cn(
          'flex items-center justify-end gap-1.5 px-2 pb-1 md:px-3',
          !action && 'pe-3'
        )}
      >
        <span
          id={id}
          className={cn(
            'text-end text-xs tabular-nums',
            warning || count >= MAX_USER_MESSAGE_CHARACTERS * 0.9
              ? 'text-warning-text'
              : 'text-muted-foreground'
          )}
        >
          {t('{{used}} / {{max}} characters', { used, max })}
        </span>
        {action}
      </div>
      {warning && (
        <Alert tone='warning' className='rounded-none border-x-0 py-1.5'>
          <AlertTitle>
            {tooLong
              ? t('Shorten your message from {{used}} to {{max}} characters.', {
                  used,
                  max,
                })
              : t('Text not added. The message limit is {{max}} characters.', {
                  max,
                })}
          </AlertTitle>
        </Alert>
      )}
    </div>
  )
}

export function ConfirmCurrentText({
  open,
  action,
  disabled,
  onCancel,
  onConfirm,
}: {
  open: boolean
  action: string
  disabled: boolean
  onCancel: () => void
  onConfirm: () => void
}) {
  const { t } = useTranslation()

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(isOpen) => {
        if (!isOpen) onCancel()
      }}
      title={t('Use the current message?')}
      desc={t(
        'Your last edit exceeded the character limit and was not applied.'
      )}
      confirmText={action}
      disabled={disabled}
      handleConfirm={onConfirm}
    />
  )
}
