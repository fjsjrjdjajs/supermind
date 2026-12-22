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
import { MagnifyingGlassIcon, XIcon } from '@phosphor-icons/react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useMediaQuery } from '@/hooks/use-media-query'
import { cn } from '@/lib/utils'

export interface SearchBarProps {
  value: string
  onChange: (value: string) => void
  onClear: () => void
  placeholder?: string
  className?: string
}

export function SearchBar(props: SearchBarProps) {
  const { t } = useTranslation()
  const compact = useMediaQuery('(max-width: 640px)')

  return (
    <div className={cn('relative', props.className)}>
      <MagnifyingGlassIcon className='text-subtle-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2' />
      <Input
        onKeyDown={(event) => {
          if (event.key === 'Escape') event.currentTarget.blur()
        }}
        type='text'
        placeholder={
          compact || !props.placeholder ? t('Search models') : props.placeholder
        }
        aria-description={props.placeholder}
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        className='pr-9 pl-8'
        aria-label={t('Search models')}
      />
      {props.value && (
        <Button
          variant='ghost'
          size='icon'
          onClick={props.onClear}
          className='text-muted-foreground hover:text-foreground absolute top-1/2 right-1 size-6 -translate-y-1/2'
          aria-label={t('Clear search')}
        >
          <XIcon className='size-4' />
        </Button>
      )}
    </div>
  )
}
