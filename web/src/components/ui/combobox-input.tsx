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
import { Popover } from '@base-ui/react/popover'
import { CheckIcon, CaretUpDownIcon } from '@phosphor-icons/react'
import * as React from 'react'
import { useTranslation } from 'react-i18next'

import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

export type ComboboxInputOption = {
  value: string
  label: string
  icon?: React.ReactNode
  disabled?: boolean
  description?: string
}

interface ComboboxInputProps {
  options: readonly ComboboxInputOption[]
  value?: string
  customValueLabel?: string
  onValueChange: (value: string) => void
  placeholder?: string
  emptyText?: string
  className?: string
  popupClassName?: string
  id?: string
  clearOnReselect?: boolean
  allowCustomValue?: boolean
  openOnFocus?: boolean
  disabled?: boolean
  onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>
  'aria-label'?: string
  'aria-labelledby'?: string
  'aria-describedby'?: string
  'aria-invalid'?: React.AriaAttributes['aria-invalid']
}

export function ComboboxInput({
  options,
  value = '',
  customValueLabel,
  onValueChange,
  placeholder = 'Select or type...',
  emptyText = 'No option found.',
  className,
  popupClassName,
  id,
  clearOnReselect = false,
  allowCustomValue = false,
  openOnFocus = true,
  disabled = false,
  onKeyDown,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  'aria-describedby': ariaDescribedBy,
  'aria-invalid': ariaInvalid,
}: ComboboxInputProps) {
  const { t } = useTranslation()
  const listId = React.useId()
  const [open, setOpen] = React.useState(false)
  const [searchValue, setSearchValue] = React.useState<string | null>(null)
  const [highlightedIndex, setHighlightedIndex] = React.useState(-1)
  const containerRef = React.useRef<HTMLDivElement>(null)
  const inputRef = React.useRef<HTMLInputElement>(null)
  const listRef = React.useRef<HTMLUListElement>(null)
  const dropdownRef = React.useRef<HTMLDivElement>(null)
  const portalContainer = React.useRef<HTMLElement | null>(null)
  const attachInput = React.useCallback((input: HTMLInputElement | null) => {
    inputRef.current = input
    portalContainer.current =
      input?.closest<HTMLElement>('[role="dialog"]') ?? document.body
  }, [])
  const pointerFocusRef = React.useRef(false)
  const selectedOption = React.useMemo(
    () => options.find((option) => option.value === value),
    [options, value]
  )
  const selectedLabel = selectedOption?.label ?? customValueLabel ?? value
  const displayValue = open
    ? (searchValue ?? (allowCustomValue ? selectedLabel : ''))
    : selectedLabel
  const customValue = searchValue?.trim() ?? value
  const freeTextOnly = allowCustomValue && options.length === 0

  const filteredOptions = React.useMemo(() => {
    if (!searchValue?.trim()) return options
    const search = searchValue.toLowerCase().trim()
    return options.filter(
      (option) =>
        option.label.toLowerCase().includes(search) ||
        option.value.toLowerCase().includes(search)
    )
  }, [options, searchValue])

  React.useEffect(() => {
    setHighlightedIndex(-1)
  }, [filteredOptions])

  const closeDropdown = React.useCallback(() => {
    setOpen(false)
    setSearchValue(null)
    setHighlightedIndex(-1)
  }, [])

  // Handle click outside to close
  React.useEffect(() => {
    if (!open) return

    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        !dropdownRef.current?.contains(target)
      ) {
        closeDropdown()
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [open, closeDropdown])

  const handleSelect = (selectedValue: string) => {
    onValueChange(
      clearOnReselect && searchValue === null && selectedValue === value
        ? ''
        : selectedValue
    )
    closeDropdown()
    inputRef.current?.focus()
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // With no suggestions to confirm, Enter belongs to the field's own action.
    if (freeTextOnly && (onKeyDown || e.key !== 'Enter')) return
    if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault()
      setOpen(true)
      return
    }

    if (!open) return

    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault()
        setHighlightedIndex((prev) =>
          prev < filteredOptions.length - 1 ? prev + 1 : 0
        )
        break
      case 'ArrowUp':
        e.preventDefault()
        setHighlightedIndex((prev) =>
          prev > 0 ? prev - 1 : filteredOptions.length - 1
        )
        break
      case 'Enter':
        if (highlightedIndex >= 0 && filteredOptions[highlightedIndex]) {
          e.preventDefault()
          handleSelect(filteredOptions[highlightedIndex].value)
        } else if (allowCustomValue && customValue) {
          e.preventDefault()
          onValueChange(customValue)
          closeDropdown()
        } else {
          if (!onKeyDown) e.preventDefault()
          // No highlighted option, just close the dropdown and keep current value
          closeDropdown()
        }
        break
      case 'Escape':
        e.preventDefault()
        e.stopPropagation()
        closeDropdown()
        break
    }
  }

  // Scroll highlighted item into view
  React.useEffect(() => {
    if (highlightedIndex < 0 || !listRef.current) return
    const item = listRef.current.children[highlightedIndex] as HTMLElement
    item?.scrollIntoView({ block: 'nearest' })
  }, [highlightedIndex])

  const showDropdown =
    open &&
    !disabled &&
    !freeTextOnly &&
    (filteredOptions.length > 0 || (allowCustomValue && customValue))

  return (
    <div ref={containerRef} className='relative min-w-0 flex-1'>
      <Input
        ref={attachInput}
        id={id}
        type='text'
        role='combobox'
        disabled={disabled}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-describedby={ariaDescribedBy}
        aria-invalid={ariaInvalid}
        aria-expanded={!!showDropdown}
        aria-controls={
          showDropdown && filteredOptions.length > 0 ? listId : undefined
        }
        aria-activedescendant={
          showDropdown && highlightedIndex >= 0
            ? `${listId}-${highlightedIndex}`
            : undefined
        }
        aria-haspopup='listbox'
        aria-autocomplete={freeTextOnly ? 'none' : 'list'}
        autoComplete='off'
        placeholder={placeholder}
        value={displayValue}
        onChange={(e) => {
          const nextValue = e.target.value
          setSearchValue(nextValue)
          if (allowCustomValue) {
            onValueChange(nextValue)
          }
          if (!open) setOpen(true)
        }}
        onPointerDown={() => {
          pointerFocusRef.current = true
          if (document.activeElement === inputRef.current && !open) {
            setOpen(true)
          }
        }}
        onFocus={() => {
          if (openOnFocus || pointerFocusRef.current) {
            setOpen(true)
          }
          pointerFocusRef.current = false
        }}
        onBlur={closeDropdown}
        onKeyDown={(event) => {
          if (
            event.nativeEvent.isComposing ||
            event.nativeEvent.keyCode === 229
          ) {
            return
          }
          handleKeyDown(event)
          if (!event.defaultPrevented) onKeyDown?.(event)
        }}
        // The caret shows only while the list is open, so a chosen value
        // does not look like text still being typed.
        className={cn(
          !freeTextOnly && 'pr-9',
          !freeTextOnly && !open && 'caret-transparent',
          className
        )}
      />
      {!freeTextOnly && (
        <CaretUpDownIcon className='pointer-events-none absolute top-1/2 right-3 size-4 shrink-0 -translate-y-1/2 opacity-50' />
      )}

      {showDropdown && (
        <Popover.Root open modal={false}>
          <Popover.Portal container={portalContainer}>
            <Popover.Positioner
              ref={dropdownRef}
              anchor={inputRef}
              align='start'
              sideOffset={4}
              collisionPadding={4}
              className={cn(
                'bg-popover text-popover-foreground z-100 w-(--anchor-width) max-w-(--available-width) overflow-hidden rounded-md border shadow-md',
                popupClassName
              )}
            >
              {filteredOptions.length > 0 ? (
                <ul
                  ref={listRef}
                  id={listId}
                  role='listbox'
                  className='max-h-[min(200px,var(--available-height))] overflow-y-auto p-1'
                >
                  {filteredOptions.map((option, index) => (
                    <li
                      key={option.value}
                      id={`${listId}-${index}`}
                      role='option'
                      aria-selected={value === option.value}
                      data-highlighted={index === highlightedIndex}
                      className={cn(
                        'relative flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-ui select-none',
                        index === highlightedIndex &&
                          'bg-accent text-accent-foreground',
                        value === option.value && 'font-medium'
                      )}
                      onMouseEnter={() => setHighlightedIndex(index)}
                      onMouseDown={(e) => {
                        e.preventDefault() // Prevent blur
                        handleSelect(option.value)
                      }}
                    >
                      <CheckIcon
                        className={cn(
                          'size-4 shrink-0',
                          value === option.value ? 'opacity-100' : 'opacity-0'
                        )}
                      />
                      {option.icon && <span aria-hidden>{option.icon}</span>}
                      <span className='truncate'>{option.label}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className='max-h-(--available-height) overflow-y-auto px-2 py-6 text-center text-sm'>
                  {t(emptyText)}
                  {allowCustomValue && customValue && (
                    <div className='text-muted-foreground mt-1 text-xs'>
                      {t('Press Enter to use "{{value}}"', {
                        value: displayValue.trim(),
                      })}
                    </div>
                  )}
                </div>
              )}
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>
      )}
    </div>
  )
}
