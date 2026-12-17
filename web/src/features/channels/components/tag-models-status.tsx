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
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'

type TagModelsStatusProps = {
  failed: boolean
  retry: () => void
  onDiscardDraft?: () => void
}

export function TagModelsStatus({
  failed,
  retry,
  onDiscardDraft,
}: TagModelsStatusProps) {
  const { t } = useTranslation()
  if (!failed) {
    return (
      <LoadingState inline size='sm' message={t('Loading current models...')} />
    )
  }
  return (
    <ErrorState
      className='min-h-0 p-3'
      title={t('Failed to load tag data')}
      onRetry={() => retry()}
      action={
        onDiscardDraft && (
          <Button
            type='button'
            size='sm'
            variant='outline'
            onClick={onDiscardDraft}
          >
            {t('No Change')}
          </Button>
        )
      }
    />
  )
}
