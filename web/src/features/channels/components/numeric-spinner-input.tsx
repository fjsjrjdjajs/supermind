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
import { CheckCircleIcon, MinusIcon, PlusIcon } from '@phosphor-icons/react'
import { useLayoutEffect, useRef, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'

import { Label } from '@/components/ui/label'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import { useChannelFieldDraft, type ChannelField } from './channels-provider'

export function TagNumberInput({
  tag,
  field,
  value,
  min,
}: {
  tag: string
  field: ChannelField['field']
  value: number | null | undefined
  min: number
}) {
  const { change, setChange, trigger } = useChannelFieldDraft()
  const owner = change?.tag === tag && change.field === field
  return (
    <NumericSpinnerInput
      row={tag}
      field={field}
      min={min}
      disabled={!tag}
      value={owner && change.open ? change.value : value}
      onChange={(next) => setChange({ tag, field, value: next, open: true })}
      returnFocusRef={owner ? trigger : undefined}
    />
  )
}

interface NumericSpinnerInputProps extends ChannelField {
  value: number | null | undefined
  onChange: (value: number) => void
  onCommit?: () => void
  min?: number
  max?: number
  step?: number
  disabled?: boolean
  className?: string
  label?: string
  returnFocusRef?: RefObject<HTMLButtonElement | null>
}

export function NumericSpinnerInput({
  row,
  field,
  value,
  onChange,
  onCommit,
  min = 0,
  max = Number.MAX_SAFE_INTEGER,
  step = 1,
  disabled = false,
  className,
  label,
  returnFocusRef,
}: NumericSpinnerInputProps) {
  const { t, i18n } = useTranslation()
  const {
    draft: active,
    setDraft: setActive,
    inputRef,
    saved,
    setSaved,
  } = useChannelFieldDraft()
  const draft = active?.row === row && active.field === field ? active : null
  const editing = draft !== null
  const receipt =
    !editing &&
    saved?.row === row &&
    saved.field === field &&
    saved.value === value
      ? saved.message
      : null
  const mixed = typeof row === 'string' && value == null
  const confirmed = mixed ? '' : String(value ?? 0)
  const localValue = draft?.text ?? confirmed
  const localButton = useRef<HTMLButtonElement>(null)
  const buttonRef = returnFocusRef ?? localButton
  const number = Number(localValue)
  const unsafe = !Number.isSafeInteger(number)
  const invalid =
    !!draft &&
    localValue !== '' &&
    localValue !== '-' &&
    (unsafe || number > max || number < min)
  const restoreFocus = useRef(false)
  const name = field === 'priority' ? t('Priority') : t('Weight')
  const valueClassName = cn(
    'h-7 min-w-10 max-w-16 text-center font-mono text-sm tabular-nums max-md:text-base! @min-[23.75rem]/channel:min-w-16 @max-[23.75rem]/channel:max-w-none @max-[23.75rem]/channel:flex-1 @max-[21rem]/channel:h-full',
    typeof row === 'string' &&
      '@max-[29rem]/channel:max-w-none @max-[29rem]/channel:flex-1'
  )
  const valueStyle = { width: `calc(${confirmed.length}ch + 0.5rem)` }

  useLayoutEffect(() => {
    if (editing || !restoreFocus.current) return
    restoreFocus.current = false
    buttonRef.current?.focus({ preventScroll: true })
  }, [buttonRef, editing])

  // The table can scroll in either direction. A rotation may move the
  // focused cell below the footer or behind the pinned actions column.
  useLayoutEffect(() => {
    const input = inputRef.current
    if (!editing || !input) return
    let frame = 0
    const revealEditor = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (input === document.activeElement) {
          input.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
        }
      })
    }
    const panel = input.closest('[data-slot=data-table-page]')
    const observer = new ResizeObserver(revealEditor)
    if (panel) observer.observe(panel)
    window.addEventListener('resize', revealEditor)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', revealEditor)
      cancelAnimationFrame(frame)
    }
  }, [editing, inputRef])

  const submit = (next: number) => {
    if (!Number.isSafeInteger(next)) return
    // Reapplying the same number to a tag can change hidden channels.
    // The last successful request says nothing about this new attempt.
    setSaved((previous) =>
      previous?.row === row && previous.field === field ? null : previous
    )
    onChange(next)
  }

  const handleStep = (event: React.MouseEvent, delta: number) => {
    event.stopPropagation()
    if (disabled || invalid) return
    submit(Math.max(min, Math.min((number || 0) + delta, max)))
  }

  const handleStartEdit = () => {
    if (disabled) return
    setActive({
      row,
      field,
      text: confirmed,
      modified: false,
      start: 0,
      end: confirmed.length,
    })
  }

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.currentTarget
    const text = input.value
    if (!/^-?\d*$/.test(text)) return
    setActive({
      row,
      field,
      text,
      modified: true,
      start: input.selectionStart ?? text.length,
      end: input.selectionEnd ?? text.length,
    })
  }

  const commitValue = () => {
    setActive(null)
    if (
      !draft?.modified ||
      invalid ||
      localValue === '' ||
      localValue === '-'
    ) {
      return
    }
    // A filtered tag can include hidden channels with different values.
    if (typeof row === 'string' || number !== (value ?? 0)) submit(number)
  }

  const handleControlBlur = (e: React.FocusEvent<HTMLDivElement>) => {
    if (
      e.relatedTarget instanceof Node &&
      e.currentTarget.contains(e.relatedTarget)
    ) {
      return
    }
    onCommit?.()
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter' && e.key !== 'Escape') return
    e.preventDefault()
    if (e.key === 'Enter' && invalid) return
    restoreFocus.current = true
    if (e.key === 'Enter') {
      // Blurring routes Enter through the same focusout path as clicking
      // away (input onBlur -> commitValue, container onBlur -> onCommit),
      // so commit and onCommit each fire exactly once.
      inputRef.current?.blur()
    } else {
      setActive(null)
    }
  }

  const atMin = unsafe || invalid || number <= min
  const atMax = unsafe || invalid || number >= max
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)

  return (
    <div className={cn('inline-flex items-center', className)}>
      {label && (
        <Label className='text-muted-foreground mr-1.5 text-xs'>{label}</Label>
      )}
      <div
        role='group'
        aria-label={name}
        onBlur={handleControlBlur}
        className={cn(
          'border-input relative inline-flex h-7 items-center gap-0 rounded-md border transition-colors @max-[23.75rem]/channel:w-full @max-[21rem]/channel:h-9',
          typeof row === 'string' && '@max-[29rem]/channel:w-full',
          !disabled && 'hover:bg-muted/60',
          editing && 'bg-muted/60 ring-brand/30 ring-1',
          invalid && 'border-destructive ring-destructive/30',
          receipt && 'border-success'
        )}
      >
        {receipt && (
          <CheckCircleIcon
            aria-hidden
            weight='fill'
            className='bg-card text-success pointer-events-none absolute -end-1.5 -top-1.5 z-10 size-3.5 rounded-full'
          />
        )}
        <button
          type='button'
          tabIndex={-1}
          aria-label={t('Decrease')}
          onClick={(event) => handleStep(event, -step)}
          disabled={disabled || atMin}
          className={cn(
            'text-subtle-foreground flex h-7 w-6 shrink-0 items-center justify-center rounded-l-md transition-colors @max-[21rem]/channel:h-full @max-[21rem]/channel:w-8',
            !disabled && !atMin && 'hover:text-foreground hover:bg-muted',
            (disabled || atMin) && 'opacity-30'
          )}
        >
          <MinusIcon className='size-3' />
        </button>

        {draft ? (
          <Tooltip open={invalid}>
            <TooltipTrigger
              render={
                <input
                  data-slot='numeric-spinner-value'
                  ref={inputRef}
                  type='text'
                  aria-label={name}
                  aria-invalid={invalid}
                  value={draft.text}
                  onFocus={(event) => {
                    event.currentTarget.setSelectionRange(
                      draft.start,
                      draft.end,
                      draft.direction
                    )
                  }}
                  onSelect={(event) => {
                    const input = event.currentTarget
                    const start = input.selectionStart ?? 0
                    const end = input.selectionEnd ?? start
                    const direction = input.selectionDirection ?? undefined
                    if (
                      draft.start !== start ||
                      draft.end !== end ||
                      draft.direction !== direction
                    ) {
                      setActive((current) =>
                        current === draft
                          ? { ...draft, start, end, direction }
                          : current
                      )
                    }
                  }}
                  onChange={handleInputChange}
                  onBlur={commitValue}
                  onKeyDown={handleKeyDown}
                  style={valueStyle}
                  className={cn(
                    valueClassName,
                    'scroll-my-8 scroll-ms-10 scroll-me-44 bg-transparent outline-none'
                  )}
                  autoFocus
                />
              }
            />
            {invalid && (
              <TooltipContent className='max-w-[min(18rem,calc(100vw-2rem))]'>
                <span role='alert'>
                  {t('Enter a whole number from {{min}} to {{max}}.', {
                    min: formatNumber(min, locale),
                    max: formatNumber(max, locale),
                  })}
                </span>
              </TooltipContent>
            )}
          </Tooltip>
        ) : (
          <button
            data-slot='numeric-spinner-value'
            ref={buttonRef}
            type='button'
            onClick={handleStartEdit}
            disabled={disabled}
            aria-description={receipt ?? undefined}
            title={
              mixed
                ? t('The channels in this group have different values.')
                : localValue
            }
            style={valueStyle}
            className={cn(
              valueClassName,
              'focus-ring cursor-text truncate rounded-sm px-1',
              disabled && 'cursor-default opacity-50'
            )}
          >
            {mixed ? '—' : localValue}
          </button>
        )}

        <button
          type='button'
          tabIndex={-1}
          aria-label={t('Increase')}
          onClick={(event) => handleStep(event, step)}
          disabled={disabled || atMax}
          className={cn(
            'text-subtle-foreground flex h-7 w-6 shrink-0 items-center justify-center rounded-r-md transition-colors @max-[21rem]/channel:h-full @max-[21rem]/channel:w-8',
            !disabled && !atMax && 'hover:text-foreground hover:bg-muted',
            (disabled || atMax) && 'opacity-30'
          )}
        >
          <PlusIcon className='size-3' />
        </button>
      </div>
    </div>
  )
}
