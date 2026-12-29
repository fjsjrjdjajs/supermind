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
  PlusIcon,
  DotsThreeIcon,
  ListIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useCanEditModelPricing } from '@/features/model-pricing/api'
import { useMediaQuery } from '@/hooks/use-media-query'

import { useModels } from './models-provider'

export function ModelsPrimaryButtons() {
  const { t } = useTranslation()
  const { setOpen, setCurrentRow } = useModels()
  const canPrice = useCanEditModelPricing()
  const compact = useMediaQuery('(max-width: 1023px)')

  const handleCreateModel = () => {
    setCurrentRow(null)
    setOpen('create-model')
  }

  const handleMissingModels = () => {
    setOpen('missing-models')
  }

  const handleSync = () => {
    setOpen('sync-wizard')
  }

  const handlePrefillGroups = () => {
    setOpen('prefill-groups')
  }

  return (
    <div className='flex flex-wrap items-center gap-2 max-sm:w-full'>
      {!compact && (
        <Button onClick={handleSync} variant='outline'>
          {t('Sync metadata')}
        </Button>
      )}
      {!compact && canPrice && (
        <Button onClick={() => setOpen('price-sync')} variant='outline'>
          {t('Sync pricing')}
        </Button>
      )}
      {/* Create Model */}
      <Button
        className='max-sm:min-h-9 max-sm:grow'
        onClick={handleCreateModel}
      >
        <PlusIcon className='size-4' />
        {t('Create Model')}
      </Button>

      {/* More Actions */}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant='outline'
              size='icon'
              className='max-sm:size-9'
              aria-label={t('Open menu')}
            />
          }
        >
          <DotsThreeIcon className='size-4' />
        </DropdownMenuTrigger>
        <DropdownMenuContent align='end' className='w-60'>
          {compact && (
            <>
              <DropdownMenuItem onClick={handleSync}>
                {t('Sync metadata')}
              </DropdownMenuItem>
              {canPrice && (
                <DropdownMenuItem onClick={() => setOpen('price-sync')}>
                  {t('Sync pricing')}
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuItem onClick={handleMissingModels}>
            {t('Missing Models')}
            <DropdownMenuShortcut>
              <WarningCircleIcon className='size-4' />
            </DropdownMenuShortcut>
          </DropdownMenuItem>

          <DropdownMenuSeparator />

          <DropdownMenuItem onClick={handlePrefillGroups}>
            {t('Prefill Groups')}
            <DropdownMenuShortcut>
              <ListIcon className='size-4' />
            </DropdownMenuShortcut>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
