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
import { describe, expect, test, vi } from 'vitest'

import type { SaveIssueKind } from '../../../lib'
import { ConversationSaveAlert } from '../conversation-save-alert'

function renderAlert(kind: SaveIssueKind, disabled = false) {
  const handlers = {
    onDiscard: vi.fn(),
    onSaveAsNew: vi.fn(),
    onRetry: vi.fn(),
  }
  render(
    <ConversationSaveAlert
      issue={{ kind, error: new Error('Why it failed') }}
      disabled={disabled}
      {...handlers}
    />
  )
  const buttons = screen
    .getAllByRole('button')
    .map((button) => button.textContent)
  return { ...handlers, buttons }
}

describe('ConversationSaveAlert', () => {
  test.each([
    ['stale', ['Reload', 'Save as a new conversation']],
    ['missing', ['Save as a new conversation', 'Discard changes']],
    ['full', ['Retry', 'Discard changes']],
    ['failed', ['Retry', 'Discard changes']],
  ] as const)('offers what fits a %s save', (kind, expected) => {
    expect(renderAlert(kind).buttons).toEqual(expected)
    expect(screen.getByText('Why it failed')).toHaveClass(
      'overflow-y-auto',
      'max-h-36'
    )
    expect(screen.getByRole('alert')).toHaveClass('wrap-anywhere')
  })

  test('reload and discard both drop the unsaved changes', async () => {
    const user = userEvent.setup()
    const stale = renderAlert('stale')
    await user.click(screen.getByRole('button', { name: 'Reload' }))
    expect(stale.onDiscard).toHaveBeenCalledTimes(1)
    document.body.innerHTML = ''

    const failed = renderAlert('failed')
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    await user.click(screen.getByRole('button', { name: 'Discard changes' }))
    expect(failed.onRetry).toHaveBeenCalledTimes(1)
    expect(failed.onDiscard).toHaveBeenCalledTimes(1)
  })

  test('waits while an answer arrives', () => {
    renderAlert('stale', true)
    for (const button of screen.getAllByRole('button')) {
      expect(button).toBeDisabled()
    }
  })
})
