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
import { useId } from 'react'
import { useTranslation } from 'react-i18next'

import {
  CharacterCount,
  TextLimitError,
} from '@/components/text-limit-feedback'
import { FieldError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { TextLengthState } from '@/lib/text-length'

interface ChannelTagFieldProps {
  value: string
  onChange: (value: string) => void
  length: TextLengthState
  disabled: boolean
  editing?: boolean
}

export function ChannelTagField({
  value,
  onChange,
  disabled,
  length,
  editing,
}: ChannelTagFieldProps) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className='grid gap-2'>
      <div className='flex flex-wrap items-baseline gap-2'>
        <Label htmlFor={id}>{editing ? t('Tag Name') : t('Tag')}</Label>
        <CharacterCount length={length} id={`${id}-count`} />
      </div>
      <Input
        id={id}
        aria-invalid={length.overLimit}
        aria-describedby={
          length.overLimit
            ? `${id}-error`
            : `${id}-count${editing ? ` ${id}-hint` : ''}`
        }
        placeholder={
          editing ? t('New tag name') : t('Enter tag name (optional)')
        }
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
      {length.overLimit && (
        <FieldError id={`${id}-error`}>
          <TextLimitError length={length} />
        </FieldError>
      )}
      {editing && (
        <p id={`${id}-hint`} className='text-muted-foreground text-xs'>
          {t(
            'Clearing the name removes this tag from all channels that use it.'
          )}
        </p>
      )}
    </div>
  )
}
