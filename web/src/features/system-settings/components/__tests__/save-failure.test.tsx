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
import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'

import { handleServerError } from '@/lib/handle-server-error'

import { SettingsForm } from '../settings-form-layout'
import {
  SettingsPageFormActions,
  SettingsPageProvider,
} from '../settings-page-context'

const unhandled = vi.fn()
process.on('unhandledRejection', unhandled)

afterEach(() => {
  unhandled.mockClear()
})

// A save that fails after the error toast, like useUpdateOption.saveOptions.
function failingSave(): Promise<void> {
  const error = new Error('Telegram OAuth is not configured')
  handleServerError(error)
  return Promise.reject(error)
}

function SettingsPage() {
  const [actions, setActions] = useState<HTMLDivElement | null>(null)
  return (
    <SettingsPageProvider actionsContainer={actions}>
      <div ref={setActions} />
      <SettingsForm
        aria-label='OAuth settings'
        onSubmit={(event) => {
          event.preventDefault()
          return failingSave()
        }}
      />
      <SettingsPageFormActions onSave={failingSave} />
    </SettingsPageProvider>
  )
}

async function nextTask(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

it('does not leave an unhandled rejection when Save fails after the error was shown', async () => {
  render(<SettingsPage />)

  fireEvent.click(await screen.findByRole('button', { name: 'Save' }))
  await nextTask()

  expect(unhandled).not.toHaveBeenCalled()
})

it('does not leave an unhandled rejection when submitting the form fails after the error was shown', async () => {
  render(<SettingsPage />)

  fireEvent.submit(screen.getByRole('form', { name: 'OAuth settings' }))
  await nextTask()

  expect(unhandled).not.toHaveBeenCalled()
})
