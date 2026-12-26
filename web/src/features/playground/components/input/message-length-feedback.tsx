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
import { XIcon } from '@phosphor-icons/react'
import { useTranslation } from 'react-i18next'

import { Alert, AlertAction, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

import {
  countMessageCharacters,
  MAX_USER_MESSAGE_CHARACTERS,
} from '../../lib/input/message-length'

interface MessageLengthFeedbackProps {
  text: string
  rejected: boolean
  tooLong: boolean
  onDismiss: () => void
}

export function MessageLengthFeedback({
  text,
  rejected,
  tooLong,
  onDismiss,
}: MessageLengthFeedbackProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  if (rejected || tooLong) {
    const max = formatNumber(MAX_USER_MESSAGE_CHARACTERS, locale)
    return (
      <Alert tone='warning'>
        <AlertTitle>
          {tooLong
            ? t('Shorten your message from {{used}} to {{max}} characters.', {
                used: formatNumber(countMessageCharacters(text), locale),
                max,
              })
            : t('Text not added. The message limit is {{max}} characters.', {
                max,
              })}
        </AlertTitle>
        {!tooLong && (
          <AlertAction>
            <Button
              type='button'
              aria-label={t('Close')}
              variant='ghost'
              size='icon-xs'
              onClick={onDismiss}
            >
              <XIcon className='size-4' />
            </Button>
          </AlertAction>
        )}
      </Alert>
    )
  }

  const threshold = MAX_USER_MESSAGE_CHARACTERS * 0.9
  if (text.length < threshold) return null
  const used = countMessageCharacters(text)
  if (used < threshold) return null

  return (
    <div className='text-subtle-foreground w-full px-3 pb-1 text-end text-xs tabular-nums'>
      {t('{{used}} / {{max}} characters', {
        used: formatNumber(used, locale),
        max: formatNumber(MAX_USER_MESSAGE_CHARACTERS, locale),
      })}
    </div>
  )
}
