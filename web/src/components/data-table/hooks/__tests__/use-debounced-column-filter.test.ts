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
import { act, renderHook } from '@testing-library/react'
import type { CompositionEvent } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { useDebouncedColumnFilter } from '../use-debounced-column-filter'

function setup() {
  const change = vi.fn<OnChangeFn<ColumnFiltersState>>()
  const hook = renderHook(
    (model: string) =>
      useDebouncedColumnFilter({
        columnFilters: model ? [{ id: 'model', value: model }] : [],
        columnId: 'model',
        onColumnFiltersChange: change,
      }),
    { initialProps: 'previous' }
  )
  return { ...hook, change }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

it.each(['', 'another'])(
  'accepts an external filter change to "%s" without restoring stale input',
  (next) => {
    const { result, rerender, change } = setup()
    act(() => result.current.setInputValue('pending'))
    rerender(next)
    expect(result.current.inputValue).toBe(next)
    act(() => vi.advanceTimersByTime(1000))
    expect(change).not.toHaveBeenCalled()
  }
)

it('cancels the queued search when composition starts and submits the completed text once', () => {
  const { result, change } = setup()
  act(() => result.current.setInputValue('partial'))
  act(() => result.current.onCompositionStart())
  act(() => vi.advanceTimersByTime(500))
  expect(change).not.toHaveBeenCalled()
  const input = document.createElement('input')
  input.value = 'complete'
  act(() =>
    result.current.onCompositionEnd({
      currentTarget: input,
    } as CompositionEvent<HTMLInputElement>)
  )
  act(() => vi.advanceTimersByTime(500))
  expect(change).toHaveBeenCalledTimes(1)
  const update = change.mock.calls[0][0]
  const other = { id: 'group', value: 'team' }
  const filters = typeof update === 'function' ? update([other]) : update
  expect(filters).toEqual([other, { id: 'model', value: 'complete' }])
})

it('commits only the last edit after the delay and cancels work on unmount', () => {
  const { result, change, unmount } = setup()
  act(() => result.current.setInputValue('first'))
  act(() => vi.advanceTimersByTime(400))
  act(() => result.current.setInputValue('last'))
  act(() => vi.advanceTimersByTime(499))
  expect(change).not.toHaveBeenCalled()
  act(() => vi.advanceTimersByTime(1))
  expect(change).toHaveBeenCalledTimes(1)
  const update = change.mock.calls[0][0]
  expect(typeof update === 'function' ? update([]) : update).toEqual([
    { id: 'model', value: 'last' },
  ])
  act(() => result.current.resetInput())
  unmount()
  act(() => vi.advanceTimersByTime(500))
  expect(change).toHaveBeenCalledTimes(1)
})
