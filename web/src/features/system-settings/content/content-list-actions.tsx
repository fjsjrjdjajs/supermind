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
import { FloppyDiskIcon, PlusIcon, TrashIcon } from '@phosphor-icons/react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

import { SettingsSwitchField } from '../components/settings-form-layout'
import type { useContentVisibility } from './use-content-visibility'

type ContentListActionsProps = {
  addLabel: string
  selectedCount: number
  canSave: boolean
  saving: boolean
  visibility: ReturnType<typeof useContentVisibility>
  onAdd: () => void
  onDelete: () => void
  onSave: () => void
}

export function ContentListActions(props: ContentListActionsProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  return (
    <div
      role='group'
      aria-label={t('Actions')}
      className='grid min-w-0 grid-cols-[minmax(0,1.55fr)_minmax(max-content,1fr)] items-stretch gap-2 @min-[38rem]/settings:flex @min-[38rem]/settings:items-center @max-[38rem]/settings:[&>button]:h-auto @max-[38rem]/settings:[&>button]:min-h-9 @max-[38rem]/settings:[&>button]:whitespace-normal'
    >
      <Button onClick={props.onAdd} size='sm'>
        <PlusIcon data-icon='inline-start' />
        {props.addLabel}
      </Button>
      <Button
        onClick={props.onDelete}
        size='sm'
        variant='destructive'
        disabled={props.selectedCount === 0}
      >
        <TrashIcon data-icon='inline-start' />
        {t('Delete ({{selected}})', {
          selected: formatNumber(props.selectedCount, locale),
        })}
      </Button>
      <Button
        onClick={props.onSave}
        size='sm'
        variant='secondary'
        disabled={!props.canSave || props.saving}
      >
        <FloppyDiskIcon data-icon='inline-start' />
        {props.saving ? t('Saving...') : t('Save')}
      </Button>
      <SettingsSwitchField
        {...props.visibility}
        label={t('Enabled')}
        className='gap-2 py-0 @min-[38rem]/settings:ms-auto'
      />
    </div>
  )
}
