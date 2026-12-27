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
import { useState, type ComponentProps } from 'react'

import { Input } from '@/components/ui/input'

type DraftNumberInputProps = Omit<
  ComponentProps<typeof Input>,
  'type' | 'value' | 'onChange'
> & {
  value?: number | string
  normalize?: (value: number) => number
  emptyValue?: number
  onEmpty?: () => void
  keepInvalidDraftOnBlur?: boolean
  onValueChange: (next: number) => void
}

export function DraftNumberInput({
  value,
  normalize,
  onValueChange,
  onEmpty,
  emptyValue = 0,
  keepInvalidDraftOnBlur = false,
  onBlur,
  ...props
}: DraftNumberInputProps) {
  const [draft, setDraft] = useState<{ text: string; source: string } | null>(
    null
  )
  const source = String(value ?? '')

  return (
    <Input
      {...props}
      type='number'
      value={draft?.source === source ? draft.text : source}
      onChange={(event) => {
        const { value: text, valueAsNumber } = event.currentTarget
        if (text === '' && onEmpty) {
          setDraft(null)
          onEmpty()
          return
        }
        const number = Number.isFinite(valueAsNumber)
          ? valueAsNumber
          : emptyValue
        const next = normalize ? normalize(number) : number
        setDraft({ text, source: String(next) })
        onValueChange(next)
      }}
      onBlur={(event) => {
        // A click blurs the field before the browser validates its form.
        // An incomplete number and an empty field both have value === ''.
        if (!keepInvalidDraftOnBlur || !event.currentTarget.validity.badInput) {
          setDraft(null)
        }
        onBlur?.(event)
      }}
    />
  )
}
