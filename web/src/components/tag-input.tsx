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
import { useState, useRef, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

interface TagInputProps {
  id?: string
  'aria-describedby'?: string
  'aria-invalid'?: boolean
  value: string[]
  onDraftChange?: (draft: string) => void
  onChange: (tags: string[]) => void
  placeholder?: string
  className?: string
  disabled?: boolean
}

export function TagInput({
  value = [],
  onDraftChange,
  id,
  'aria-describedby': describedBy,
  'aria-invalid': invalid,
  onChange,
  placeholder,
  className,
  disabled = false,
}: TagInputProps) {
  const { t } = useTranslation()
  const placeholderText = placeholder ?? t('Add tags')
  const [inputValue, setInputValue] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  const addTag = (tag: string) => {
    const trimmed = tag.trim()
    if (trimmed && !value.includes(trimmed)) onChange([...value, trimmed])
    setInputValue('')
    onDraftChange?.('')
  }

  const removeTag = (tagToRemove: string) => {
    onChange(value.filter((tag) => tag !== tagToRemove))
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault()
      addTag(inputValue)
    } else if (e.key === 'Backspace' && !inputValue && value.length > 0) {
      removeTag(value.at(-1) ?? '')
    }
  }

  const handleBlur = () => addTag(inputValue)

  return (
    <div
      className={cn(
        'border-input bg-control flex min-h-8 w-full flex-wrap items-center gap-2 rounded-md border px-2.5 py-1 text-base transition-[border-color,box-shadow] duration-(--motion-feedback) has-[input:disabled]:cursor-not-allowed has-[input:disabled]:opacity-50 has-[input:focus-visible]:border-ring has-[input:focus-visible]:shadow-[inset_0_0_0_1px_var(--ring)] has-[input:aria-invalid]:border-destructive md:text-ui',
        className
      )}
      onClick={() => inputRef.current?.focus()}
    >
      {value.map((tag) => (
        <Badge key={tag} className='h-auto min-h-5 max-w-full gap-1 pr-1'>
          <span className='min-w-0 wrap-anywhere whitespace-normal'>{tag}</span>
          {!disabled && (
            <Button
              type='button'
              variant='ghost'
              size='icon-sm'
              aria-label={t('Remove tag')}
              onClick={(e) => {
                e.stopPropagation()
                removeTag(tag)
              }}
              className='hover:bg-secondary-foreground/20 size-auto rounded-sm p-0'
            >
              <XIcon className='size-3' aria-hidden='true' />
            </Button>
          )}
        </Badge>
      ))}
      <input
        ref={inputRef}
        id={id}
        aria-invalid={invalid}
        aria-describedby={describedBy}
        type='text'
        value={inputValue}
        onChange={(e) => {
          const text = e.target.value
          setInputValue(text)
          const draft = text.trim()
          onDraftChange?.(value.includes(draft) ? '' : draft)
        }}
        onKeyDown={handleKeyDown}
        onBlur={handleBlur}
        placeholder={value.length === 0 ? placeholderText : ''}
        disabled={disabled}
        className='placeholder:text-subtle-foreground min-w-[120px] flex-1 border-0 bg-transparent outline-none'
      />
    </div>
  )
}
