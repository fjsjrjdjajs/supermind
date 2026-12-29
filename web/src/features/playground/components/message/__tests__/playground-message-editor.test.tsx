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
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next from 'i18next'
import { beforeAll, describe, expect, test, vi } from 'vitest'

import type { Message } from '../../../types'
import { useMessageLimit } from '../../input/use-message-limit'
import { PlaygroundMessageEditor } from '../playground-message-editor'

const leavePrompt = 'You have unsaved changes. Are you sure you want to leave?'

const userMessage: Message = {
  key: 'msg-1',
  from: 'user',
  versions: [{ id: 'v1', content: 'original' }],
}

function renderEditor(options: {
  editText: string
  onCancelEdit?: (open: boolean) => void
}) {
  return render(
    <PlaygroundMessageEditor
      editText={options.editText}
      message={userMessage}
      onCancelEdit={options.onCancelEdit}
      onEditTextChange={() => undefined}
      originalText='original'
    />
  )
}

describe('PlaygroundMessageEditor leave warning', () => {
  beforeAll(() => {
    i18next.addResourceBundle('en', 'translation', {
      Cancel: 'Cancel',
      Leave: 'Leave',
      Stay: 'Stay',
      [leavePrompt]: leavePrompt,
    })
  })

  test('cancels immediately when the edit has no unsaved changes', async () => {
    const user = userEvent.setup()
    const onCancelEdit = vi.fn()

    renderEditor({ editText: 'original', onCancelEdit })

    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(onCancelEdit).toHaveBeenCalledWith(false)
    expect(screen.queryByText(leavePrompt)).not.toBeInTheDocument()
  })

  test('leaves the editor after confirming unsaved changes', async () => {
    const user = userEvent.setup()
    const onCancelEdit = vi.fn()

    renderEditor({ editText: 'changed', onCancelEdit })

    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await user.click(screen.getByRole('button', { name: 'Leave' }))

    expect(onCancelEdit).toHaveBeenCalledWith(false)
  })

  test('keeps the editor open after staying with unsaved changes', async () => {
    const user = userEvent.setup()
    const onCancelEdit = vi.fn()

    renderEditor({ editText: 'changed', onCancelEdit })

    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await user.click(screen.getByRole('button', { name: 'Stay' }))

    await vi.waitFor(() =>
      expect(
        within(screen.getByRole('textbox', { name: 'Edit' })).getByRole(
          'textbox'
        )
      ).toHaveFocus()
    )
    expect(onCancelEdit).not.toHaveBeenCalled()
    expect(screen.queryByText(leavePrompt)).not.toBeInTheDocument()
  })
})

describe('PlaygroundMessageEditor beforeunload guard', () => {
  test('blocks page unload while the edit has unsaved changes', () => {
    renderEditor({ editText: 'changed' })

    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
  })

  test('stops blocking page unload after the edit reverts to the original text', () => {
    const { rerender } = renderEditor({ editText: 'changed' })

    rerender(
      <PlaygroundMessageEditor
        editText='original'
        message={userMessage}
        onEditTextChange={() => undefined}
        originalText='original'
      />
    )

    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(false)
  })
})

describe('PlaygroundMessageEditor message length', () => {
  test('stops a very large paste before it reaches the rich editor', () => {
    renderEditor({ editText: 'original' })
    const editor = within(
      screen.getByRole('textbox', { name: 'Edit' })
    ).getByRole('textbox')
    const onPaste = vi.fn()
    editor.addEventListener('paste', onPaste)
    fireEvent.paste(editor, {
      clipboardData: { getData: () => 'x'.repeat(1_000_000) },
    })
    expect(onPaste).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent('20,000')
  })

  test.each(['Save', 'Save & Submit'])(
    'keeps the previous edit after an oversized paste and requires confirmation for %s',
    async (action) => {
      const user = userEvent.setup()
      const onEditTextChange = vi.fn()
      const onSaveEditAndSubmit = vi.fn()
      const onSaveEdit = vi.fn()
      render(
        <PlaygroundMessageEditor
          editText='changed'
          message={userMessage}
          onEditTextChange={onEditTextChange}
          onSaveEdit={onSaveEdit}
          onSaveEditAndSubmit={onSaveEditAndSubmit}
          originalText='original'
        />
      )
      const editor = within(
        screen.getByRole('textbox', { name: 'Edit' })
      ).getByRole('textbox')
      fireEvent.paste(editor, {
        clipboardData: { getData: () => 'x'.repeat(19_994) },
      })
      expect(onEditTextChange).not.toHaveBeenCalled()
      expect(editor).toHaveTextContent(/^changed$/)
      expect(screen.getByText('7 / 20,000 characters')).toBeVisible()
      expect(screen.queryByRole('button', { name: 'Close' })).toBeNull()
      expect(screen.getByRole('alert')).toHaveTextContent('20,000')
      fireEvent.keyDown(editor, { key: 'Enter', ctrlKey: true })
      expect(onSaveEditAndSubmit).not.toHaveBeenCalled()
      expect(screen.queryByRole('alertdialog')).toBeNull()
      await user.click(screen.getByRole('button', { name: action }))
      const confirmation = await screen.findByRole('alertdialog')
      expect(onSaveEdit).not.toHaveBeenCalled()
      expect(onSaveEditAndSubmit).not.toHaveBeenCalled()
      await user.click(
        within(confirmation).getByRole('button', { name: action })
      )
      const saved = action === 'Save' ? onSaveEdit : onSaveEditAndSubmit
      const other = action === 'Save' ? onSaveEditAndSubmit : onSaveEdit
      expect(saved).toHaveBeenCalledTimes(1)
      expect(saved).toHaveBeenCalledWith('changed')
      expect(other).not.toHaveBeenCalled()
      fireEvent.paste(editor, { clipboardData: { getData: () => 'y' } })
      expect(onEditTextChange).toHaveBeenCalledWith('ychanged')
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    }
  )

  test('an old prompt can shrink by one character even when its UTF-16 length grows', () => {
    const rest = 'я'.repeat(20_000)
    const { result } = renderHook(() => useMessageLimit(`abc${rest}`))
    act(() => {
      expect(result.current.acceptChange(`😀😀${rest}`)).toBe(true)
      expect(result.current.acceptChange(`😀😀😀😀${rest}`)).toBe(false)
    })
  })

  test('cannot submit oversized prior edits but permits saving long assistant responses', () => {
    const onSave = vi.fn()
    const props = {
      editText: 'x'.repeat(20_001),
      onEditTextChange: vi.fn(),
      onSaveEdit: onSave,
      onSaveEditAndSubmit: onSave,
      originalText: 'original',
    }
    const { rerender } = render(
      <PlaygroundMessageEditor {...props} message={userMessage} />
    )
    const editor = within(
      screen.getByRole('textbox', { name: 'Edit' })
    ).getByRole('textbox')
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    fireEvent.keyDown(editor, { key: 'Enter', ctrlKey: true })
    expect(onSave).not.toHaveBeenCalled()
    rerender(
      <PlaygroundMessageEditor
        {...props}
        message={{ ...userMessage, from: 'assistant' }}
      />
    )
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    fireEvent.keyDown(editor, { key: 'Enter', ctrlKey: true })
    expect(onSave).toHaveBeenCalledWith(props.editText)
  })
})
