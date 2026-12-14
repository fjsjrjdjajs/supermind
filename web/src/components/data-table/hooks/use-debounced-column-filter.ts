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
import type { ColumnFiltersState, OnChangeFn } from '@tanstack/react-table'
import * as React from 'react'

type UseDebouncedColumnFilterOptions = {
  columnFilters: ColumnFiltersState
  columnId: string
  onColumnFiltersChange: OnChangeFn<ColumnFiltersState>
  delay?: number
}

export function useDebouncedColumnFilter({
  columnFilters,
  columnId,
  onColumnFiltersChange,
  delay = 500,
}: UseDebouncedColumnFilterOptions) {
  const value =
    (columnFilters.find((filter) => filter.id === columnId)?.value as
      | string
      | undefined) ?? ''
  const [inputValue, setInputValue] = React.useState(value)
  const [pendingValue, setPendingValue] = React.useState<string | null>(null)
  const isComposingRef = React.useRef(false)
  const onColumnFiltersChangeRef = React.useRef(onColumnFiltersChange)
  onColumnFiltersChangeRef.current = onColumnFiltersChange

  React.useEffect(() => {
    // Keep the input aligned when URL state changes outside the local field.
    if (!isComposingRef.current) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setInputValue(value)
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPendingValue(null)
  }, [columnId, value])

  // Only edits made in this field schedule a write. A URL change or a reset
  // cancels the previous timer instead of writing its stale value back.
  React.useEffect(() => {
    if (pendingValue === null || pendingValue === value) return
    const timer = setTimeout(() => {
      onColumnFiltersChangeRef.current((previous) => {
        const filters = previous.filter((filter) => filter.id !== columnId)
        return pendingValue
          ? [...filters, { id: columnId, value: pendingValue }]
          : filters
      })
    }, delay)
    return () => clearTimeout(timer)
  }, [columnId, delay, pendingValue, value])

  const updateInputValue = React.useCallback((nextValue: string) => {
    setInputValue(nextValue)

    if (!isComposingRef.current) {
      setPendingValue(nextValue)
    }
  }, [])

  const handleChange = React.useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      updateInputValue(event.target.value)
    },
    [updateInputValue]
  )

  const handleCompositionStart = React.useCallback(() => {
    isComposingRef.current = true
    setPendingValue(null)
  }, [])

  const handleCompositionEnd = React.useCallback(
    (event: React.CompositionEvent<HTMLInputElement>) => {
      isComposingRef.current = false
      const nextValue = event.currentTarget.value
      setInputValue(nextValue)
      setPendingValue(nextValue)
    },
    []
  )

  const resetInput = React.useCallback(() => {
    isComposingRef.current = false
    setInputValue('')
    setPendingValue('')
  }, [])

  return {
    value,
    inputValue,
    setInputValue: updateInputValue,
    onChange: handleChange,
    onCompositionStart: handleCompositionStart,
    onCompositionEnd: handleCompositionEnd,
    resetInput,
  }
}
