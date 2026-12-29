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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { createAppQueryClient } from '@/lib/query-client'

import { CCSwitchDialog } from '../cc-switch-dialog'

let queryClient: QueryClient

beforeEach(() => {
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  })
})

afterEach(() => {
  queryClient.clear()
})

function renderDialog(models = ['gpt-5.4', 'claude-sonnet-4-6']) {
  queryClient.setQueryData(['user-models-ccswitch'], {
    success: true,
    data: models,
  })
  render(
    <QueryClientProvider client={queryClient}>
      <CCSwitchDialog open onOpenChange={vi.fn()} tokenKey='test-only' />
    </QueryClientProvider>
  )
}

describe('CC Switch model selection', () => {
  it.each([403, 500])(
    'recovers in place after HTTP %i loading models',
    async (status) => {
      const redirect = vi.fn()
      const notify = vi.spyOn(toast, 'error')
      queryClient = createAppQueryClient(redirect)
      const get = vi
        .spyOn(api, 'get')
        .mockRejectedValueOnce({ response: { status } })
        .mockResolvedValueOnce({
          data: { success: true, data: ['test-model'] },
        })
      render(
        <QueryClientProvider client={queryClient}>
          <CCSwitchDialog open onOpenChange={vi.fn()} tokenKey='test-only' />
        </QueryClientProvider>
      )
      const user = userEvent.setup()
      const retry = await screen.findByRole('button', { name: 'Retry' })
      expect(get).toHaveBeenCalledTimes(1)
      expect(redirect).not.toHaveBeenCalled()
      expect(notify).not.toHaveBeenCalled()
      expect(
        screen.getByRole('button', { name: 'Open CC Switch' })
      ).toBeDisabled()
      await user.click(retry)
      await waitFor(() => expect(retry).not.toBeInTheDocument())
      await user.click(screen.getByRole('combobox', { name: 'Primary Model' }))
      expect(
        await screen.findByRole('option', { name: 'test-model' })
      ).toBeVisible()
      expect(get).toHaveBeenCalledTimes(2)
    }
  )

  it.each(['Claude', 'Codex', 'Gemini'])(
    'opens %s models outside the clipping dialog and keeps the dialog open after selection',
    async (app) => {
      renderDialog()
      const user = userEvent.setup()
      await user.click(screen.getByRole('radio', { name: app }))
      const input = screen.getByRole('combobox', { name: 'Primary Model' })

      await user.click(input)

      expect(input).toHaveAttribute('aria-expanded', 'true')
      const list = await screen.findByRole('listbox')
      const dialog = screen.getByRole('dialog', { name: 'Import to CC Switch' })
      // The dialog is translated and clips overflow. Its popup must escape
      // that containing block to remain aligned and fully visible.
      expect(dialog).not.toContainElement(list)
      await user.click(screen.getByRole('option', { name: 'gpt-5.4' }))
      await waitFor(() => expect(input).toHaveValue('gpt-5.4'))
      expect(input).toHaveAttribute('aria-expanded', 'false')
      expect(dialog).toBeVisible()
    }
  )

  it('filters model names and supports keyboard selection and Escape without closing the dialog', async () => {
    renderDialog()
    const user = userEvent.setup()
    await user.click(screen.getByRole('radio', { name: 'Codex' }))
    const input = screen.getByRole('combobox', { name: 'Primary Model' })
    await user.click(input)
    await user.type(input, 'sonnet')

    expect(
      screen.queryByRole('option', { name: 'gpt-5.4' })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('option', { name: 'claude-sonnet-4-6' })
    ).toBeVisible()
    await user.keyboard('{ArrowDown}{Enter}')
    await waitFor(() => expect(input).toHaveValue('claude-sonnet-4-6'))
    await user.click(input)
    await user.keyboard('{Escape}')

    expect(input).toHaveValue('claude-sonnet-4-6')
    expect(input).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByRole('dialog')).toBeVisible()
  })

  it('shows an empty result when no models are available and updates an open dropdown when models arrive', async () => {
    renderDialog([])
    const user = userEvent.setup()
    await user.click(screen.getByRole('radio', { name: 'Codex' }))
    const input = screen.getByRole('combobox', { name: 'Primary Model' })
    await user.click(screen.getByRole('button', { name: 'Primary Model' }))

    expect(await screen.findByText('No models found')).toBeVisible()
    await act(async () => {
      queryClient.setQueryData(['user-models-ccswitch'], {
        success: true,
        data: ['gpt-5.4'],
      })
    })
    await user.click(await screen.findByRole('option', { name: 'gpt-5.4' }))
    await waitFor(() => expect(input).toHaveValue('gpt-5.4'))
  })

  it('offers only known models and prevents importing a name past its visible limit', async () => {
    renderDialog()
    const user = userEvent.setup()
    const field = screen.getByRole('combobox', { name: 'Primary Model' })
    const open = screen.getByRole('button', { name: 'Open CC Switch' })
    expect(field).toHaveAttribute('placeholder', 'Search models')
    await user.click(field)
    await user.type(field, 'unknown-name')
    await user.keyboard('{Enter}')
    expect(open).toBeDisabled()
    await user.click(field)
    await user.click(await screen.findByRole('option', { name: 'gpt-5.4' }))
    expect(open).toBeEnabled()
    const name = screen.getByRole('textbox', { name: 'Name' })
    await user.clear(name)
    await user.paste('🚀'.repeat(65))
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Maximum 64 characters. Entered 65 (1 over).'
    )
    expect(open).toBeDisabled()
    await user.clear(name)
    await user.paste('🚀'.repeat(64))
    expect(open).toBeEnabled()
  })

  it('lets users edit the provider name without opening a model dropdown', async () => {
    renderDialog()
    const user = userEvent.setup()
    const input = screen.getByRole('textbox', { name: 'Name' })

    await user.clear(input)
    await user.type(input, 'Development')

    expect(input).toHaveValue('Development')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })
})
