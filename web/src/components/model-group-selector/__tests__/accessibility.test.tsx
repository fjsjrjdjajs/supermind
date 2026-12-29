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
import { render, screen, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'

import { ModelGroupSelector } from '../../model-group-selector'

// The real drawer uses pointer capture for touch gestures. JSDOM lacks that API.
const pointerCapture = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  'setPointerCapture'
)
beforeAll(() => {
  if (!pointerCapture) {
    Object.defineProperty(HTMLElement.prototype, 'setPointerCapture', {
      configurable: true,
      value: () => undefined,
    })
  }
})
afterAll(() => {
  if (!pointerCapture) {
    Reflect.deleteProperty(HTMLElement.prototype, 'setPointerCapture')
  }
})

// A combobox takes its accessible name from a label, not from its content.
it('names the model and group combobox for screen readers while it is disabled', () => {
  render(
    <ModelGroupSelector
      selectedModel=''
      models={[]}
      onModelChange={() => undefined}
      selectedGroup=''
      groups={[]}
      onGroupChange={() => undefined}
      disabled
    />
  )

  expect(screen.getByRole('combobox', { name: 'Select model' })).toBeDisabled()
})

it('starts with an empty model search each time the selector reopens', async () => {
  const user = userEvent.setup()
  render(
    <ModelGroupSelector
      selectedModel='gpt-4o'
      models={[
        { label: 'gpt-4o', value: 'gpt-4o' },
        { label: 'claude', value: 'claude' },
      ]}
      onModelChange={() => undefined}
      selectedGroup='default'
      groups={[{ label: 'default', value: 'default' }]}
      onGroupChange={() => undefined}
    />
  )

  const trigger = screen.getByRole('combobox', { name: 'Select model' })
  await user.click(trigger)
  await user.type(screen.getByPlaceholderText('Search models'), 'claude')
  await user.keyboard('{Escape}')
  await user.click(trigger)

  expect(screen.getByPlaceholderText('Search models')).toHaveValue('')
  expect(screen.getAllByRole('option')).toHaveLength(2)
})

it('shows full model names before choosing between matching revisions on a phone', async () => {
  const width = vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(320)
  const ids = ['1220', '1204', '1021'].map(
    (id) =>
      `northern-research/translation-assistant-structured-response-extended-v2.1-2026-${id}`
  )
  const change = vi.fn()
  const user = userEvent.setup()
  try {
    render(
      <ModelGroupSelector
        selectedModel={ids[0]}
        models={ids.map((value) => ({ value, label: value }))}
        onModelChange={change}
        selectedGroup='default'
        groups={[{ label: 'default', value: 'default' }]}
        onGroupChange={vi.fn()}
      />
    )
    await user.click(screen.getByRole('combobox', { name: 'Select model' }))
    for (const id of ids) {
      const row = screen.getByRole('option', { name: id })
      expect(within(row).getByText(id)).toHaveClass('wrap-anywhere')
    }
    await user.click(screen.getByRole('option', { name: ids[1] }))
    expect(change).toHaveBeenCalledExactlyOnceWith(ids[1])
  } finally {
    width.mockRestore()
  }
})

it('centers the selected model only inside the phone list and keeps groups available with the search', async () => {
  const width = vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(320)
  const scroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView')
  const top = vi
    .spyOn(HTMLElement.prototype, 'offsetTop', 'get')
    .mockImplementation(function (this: HTMLElement) {
      return this.dataset.checked === 'true' ? 200 : 0
    })
  const height = vi
    .spyOn(HTMLElement.prototype, 'offsetHeight', 'get')
    .mockReturnValue(44)
  const viewport = vi
    .spyOn(Element.prototype, 'clientHeight', 'get')
    .mockReturnValue(100)
  const changeGroup = vi.fn()
  const user = userEvent.setup()
  try {
    render(
      <ModelGroupSelector
        models={['a', 'b', 'last'].map((value) => ({ value, label: value }))}
        selectedModel='last'
        onModelChange={vi.fn()}
        selectedGroup='default'
        groups={[
          { value: 'default', label: 'default' },
          { value: 'premium', label: 'Premium', ratio: 2 },
        ]}
        onGroupChange={changeGroup}
      />
    )
    const opener = screen.getByRole('combobox', { name: 'Select model' })
    await user.click(opener)
    const dialog = await screen.findByRole('dialog', { name: 'Select Model' })
    expect(
      within(dialog).getByRole('heading', { name: 'Select Model' })
    ).toHaveFocus()
    const selected = within(dialog).getByRole('option', { name: 'last' })
    const list = within(dialog).getByRole('listbox')
    await waitFor(() => expect(list.scrollTop).toBe(172))
    expect(scroll).not.toHaveBeenCalledWith({
      block: 'center',
      inline: 'nearest',
    })
    const search = within(dialog).getByPlaceholderText('Search models')
    await user.type(search, 'las')
    const group = within(dialog).getByRole('combobox', { name: 'Model Group' })
    await user.click(group)
    await user.click(await screen.findByRole('option', { name: /Premium/ }))
    expect(changeGroup).toHaveBeenCalledWith('premium')
    expect(search).toHaveValue('las')
    await user.click(selected)
    await waitFor(() => expect(opener).toHaveFocus())

    await user.click(opener)
    const reopened = await screen.findByRole('dialog', { name: 'Select Model' })
    await user.click(
      within(reopened).getByRole('combobox', { name: 'Model Group' })
    )
    await screen.findByRole('option', { name: /Premium/ })
    await user.keyboard('{Escape}')
    await waitFor(() =>
      expect(
        within(reopened).getByRole('combobox', { name: 'Model Group' })
      ).toHaveFocus()
    )
    await user.click(within(reopened).getByPlaceholderText('Search models'))
    await user.keyboard('{Escape}')
    await waitFor(() => expect(opener).toHaveFocus())
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(changeGroup).toHaveBeenCalledTimes(1)
  } finally {
    top.mockRestore()
    height.mockRestore()
    viewport.mockRestore()
    scroll.mockRestore()
    width.mockRestore()
  }
})

it('preserves trigger focus, outside focus and the selected search text across phone and desktop layouts', async () => {
  const width = vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(390)
  const user = userEvent.setup()
  const view = () => (
    <>
      <textarea aria-label='Draft' />
      <ModelGroupSelector
        selectedModel='gpt-4o'
        models={[{ label: 'gpt-4o', value: 'gpt-4o' }]}
        onModelChange={vi.fn()}
        selectedGroup='default'
        groups={[{ label: 'default', value: 'default' }]}
        onGroupChange={vi.fn()}
      />
    </>
  )
  const trigger = () => screen.getByRole('combobox', { name: 'Select model' })
  const search = () =>
    screen.getByPlaceholderText<HTMLInputElement>('Search models')
  try {
    const { rerender } = render(view())
    const resize = (next: number) => {
      width.mockReturnValue(next)
      rerender(view())
    }
    trigger().focus()
    for (const w of [960, 390]) {
      resize(w)
      expect(trigger()).toHaveFocus()
    }

    const draft = screen.getByRole('textbox', { name: 'Draft' })
    draft.focus()
    for (const w of [960, 390]) {
      resize(w)
      expect(draft).toHaveFocus()
    }

    await user.click(trigger())
    await user.type(search(), 'gpt')
    search().setSelectionRange(1, 3, 'backward')
    for (const w of [960, 390]) {
      resize(w)
      await waitFor(() => expect(search()).toHaveFocus())
      expect(search()).toHaveValue('gpt')
      expect([
        search().selectionStart,
        search().selectionEnd,
        search().selectionDirection,
      ]).toEqual([1, 3, 'backward'])
    }
    await user.keyboard('{Escape}')
    await waitFor(() => expect(trigger()).toHaveFocus())
  } finally {
    width.mockRestore()
  }
})
