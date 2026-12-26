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
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../select'

test('a select opens a scrollable list below its trigger when there is room', async () => {
  const user = userEvent.setup()
  render(
    <Select defaultValue='priority'>
      <SelectTrigger aria-label='Sort by'>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value='id'>ID</SelectItem>
        <SelectItem value='priority'>Priority</SelectItem>
      </SelectContent>
    </Select>
  )

  const trigger = screen.getByRole('combobox', { name: 'Sort by' })
  // A zero-size jsdom viewport forces edge placement even for overlapping menus.
  vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(800)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(100, 100, 112, 32)
  )
  trigger.focus()
  await user.keyboard('{Enter}')
  const current = await screen.findByRole('option', { selected: true })
  expect(current).toHaveTextContent('Priority')
  expect(current.closest('[data-slot="select-content"]')).toHaveAttribute(
    'data-side',
    'bottom'
  )
  expect(screen.getByRole('listbox')).toHaveClass('overflow-y-auto')
  await user.keyboard('{Escape}')
  expect(trigger).toHaveFocus()
})

test('long model IDs wrap in open options without widening the closed trigger', () => {
  const model = 'organization/production-model-with-a-long-version-identifier'
  render(
    <Select defaultValue={model} defaultOpen>
      <SelectTrigger aria-label='Model'>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={model}>{model}</SelectItem>
      </SelectContent>
    </Select>
  )
  expect(
    screen.getByText(model, { selector: '[data-slot="select-item-text"]' })
  ).toHaveClass('wrap-anywhere')
  expect(
    screen.getByRole('combobox', { name: 'Model', hidden: true })
  ).toHaveClass('max-w-full')
})
