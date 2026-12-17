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
import { WarningIcon } from '@phosphor-icons/react'
import { useTranslation } from 'react-i18next'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { getServerErrorMessage } from '@/lib/server-error-message'

import type { SaveIssue } from '../../lib'

interface ConversationSaveAlertProps {
  issue: SaveIssue
  /** While an answer arrives, the conversation stays as it is. */
  disabled?: boolean
  /** Drops the unsaved changes and shows the saved copy. */
  onDiscard: () => void
  onSaveAsNew: () => void
  onRetry: () => void
}

/** Says why the open conversation is not saved and what can be done. */
export function ConversationSaveAlert(props: ConversationSaveAlertProps) {
  const { t } = useTranslation()
  const kind = props.issue.kind
  const action = (label: string, onClick: () => void) => (
    <Button
      size='sm'
      variant='outline'
      disabled={props.disabled}
      onClick={onClick}
    >
      {label}
    </Button>
  )

  return (
    <Alert tone='warning' className='wrap-anywhere'>
      <WarningIcon />
      <AlertTitle>{t('This conversation is not saved.')}</AlertTitle>
      <AlertDescription>
        <div className='visible-scrollbar max-h-36 overflow-y-auto'>
          {getServerErrorMessage(props.issue.error)}
        </div>
        <div className='mt-2 flex flex-wrap gap-2'>
          {kind === 'stale' && action(t('Reload'), props.onDiscard)}
          {(kind === 'stale' || kind === 'missing') &&
            action(t('Save as a new conversation'), props.onSaveAsNew)}
          {(kind === 'full' || kind === 'failed') &&
            action(t('Retry'), props.onRetry)}
          {kind !== 'stale' && action(t('Discard changes'), props.onDiscard)}
        </div>
      </AlertDescription>
    </Alert>
  )
}
