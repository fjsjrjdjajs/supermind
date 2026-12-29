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
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { ResetPasswordConfirm } from '../index'

vi.mock('../../auth-layout', () => ({
  AuthLayout: ({ children }: { children: ReactNode }) => (
    <main>{children}</main>
  ),
}))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useNavigate: () => vi.fn(),
}))

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('allows manual selection and reports the result of each copy attempt', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: 'test-only-password' },
  })
  const writeText = vi
    .fn()
    .mockRejectedValueOnce(new Error('Denied'))
    .mockResolvedValue(undefined)
  vi.stubGlobal(
    'navigator',
    Object.create(navigator, {
      clipboard: { value: { writeText } },
    })
  )
  const fallback = vi.fn().mockReturnValue(false)
  const original = Object.getOwnPropertyDescriptor(document, 'execCommand')
  Object.defineProperty(document, 'execCommand', {
    configurable: true,
    value: fallback,
  })
  try {
    render(
      <ResetPasswordConfirm email='test@example.invalid' token='test-only' />
    )
    fireEvent.click(
      screen.getByRole('button', { name: 'auth.resetPasswordConfirm.confirm' })
    )
    const status = await screen.findByRole('status')
    await waitFor(() =>
      expect(status).toHaveTextContent('Could not copy the password')
    )
    expect(fallback).toHaveBeenCalledWith('copy')
    const password = screen.getByLabelText<HTMLInputElement>('New password')
    password.focus()
    password.select()
    expect(password).toHaveFocus()
    expect(password).toHaveValue('test-only-password')
    expect(password.selectionStart).toBe(0)
    expect(password.selectionEnd).toBe(password.value.length)
    fireEvent.click(screen.getByRole('button', { name: 'Copy to clipboard' }))
    await waitFor(() =>
      expect(status).toHaveTextContent('Password has been copied to clipboard')
    )
    expect(writeText).toHaveBeenCalledTimes(2)
    expect(post).toHaveBeenCalledTimes(1)
  } finally {
    if (original) Object.defineProperty(document, 'execCommand', original)
    else Reflect.deleteProperty(document, 'execCommand')
  }
})
