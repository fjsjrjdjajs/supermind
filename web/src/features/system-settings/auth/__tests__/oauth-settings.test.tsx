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
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance, type i18n } from 'i18next'
import { useState, type ComponentProps } from 'react'
import { I18nextProvider } from 'react-i18next'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import ru from '@/i18n/locales/ru.json'
import { api } from '@/lib/api'

import { SettingsPageProvider } from '../../components/settings-page-context'
import { OAuthSection } from '../oauth-section'

const defaults: ComponentProps<typeof OAuthSection>['defaultValues'] = {
  TelegramOAuthEnabled: false,
  'telegram.client_id': '',
  'telegram.client_secret': '',
}

let testI18n: i18n

function Fixture(props: { values?: Partial<typeof defaults> }) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { mutations: { retry: false } } })
  )

  return (
    <I18nextProvider i18n={testI18n}>
      <QueryClientProvider client={client}>
        <div ref={setContainer} />
        <SettingsPageProvider actionsContainer={container}>
          <OAuthSection
            defaultValues={{ ...defaults, ...props.values }}
            serverAddress='https://gateway.example.com'
          />
        </SettingsPageProvider>
      </QueryClientProvider>
    </I18nextProvider>
  )
}

async function renderSettings(values?: Partial<typeof defaults>) {
  const route = createRootRoute({
    component: () => <Fixture values={values} />,
  })
  const router = createRouter({
    routeTree: route,
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  render(<RouterProvider router={router} />)
}

beforeEach(async () => {
  testI18n = createInstance()
  await testI18n.init({
    lng: 'en',
    fallbackLng: 'en',
    resources: { en: { translation: {} }, ru },
    interpolation: { escapeValue: false },
  })
  vi.spyOn(api, 'put').mockResolvedValue({ data: { success: true } })
})

describe('Telegram OAuth settings saves', () => {
  it('persists an edited Telegram Client ID', async () => {
    const user = userEvent.setup()
    await renderSettings()
    await user.type(
      screen.getByRole('textbox', { name: 'Client ID' }),
      'telegram-client'
    )
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))

    await waitFor(() =>
      expect(api.put).toHaveBeenCalledWith('/api/option/', {
        key: 'telegram.client_id',
        value: 'telegram-client',
      })
    )
    expect(api.put).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Reset' })).toBeDisabled()
  })

  it('enables Telegram login independently of the credentials', async () => {
    const user = userEvent.setup()
    await renderSettings({
      'telegram.client_id': 'telegram-client',
      'telegram.client_secret': 'telegram-secret',
    })
    await user.click(
      screen.getByRole('switch', { name: 'Enable Telegram OAuth' })
    )
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))

    await waitFor(() =>
      expect(api.put).toHaveBeenCalledWith('/api/option/', {
        key: 'TelegramOAuthEnabled',
        value: true,
      })
    )
    expect(api.put).toHaveBeenCalledTimes(1)
  })

  it('keeps a rejected secret for retry and never sends it again after success', async () => {
    const put = vi.spyOn(api, 'put').mockResolvedValueOnce({
      data: { success: false, message: 'Save failed' },
    })
    const user = userEvent.setup()
    await renderSettings()
    const secret = screen.getByLabelText('Client Secret')
    await user.type(secret, 'test-secret')
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))
    expect(secret).toHaveValue('test-secret')
    await user.click(
      await screen.findByRole('button', { name: 'Save Changes' })
    )
    await waitFor(() => expect(secret).toHaveValue(''))
    expect(screen.getByRole('button', { name: 'Reset' })).toBeDisabled()
    await user.type(
      screen.getByRole('textbox', { name: 'Client ID' }),
      'client'
    )
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => expect(put).toHaveBeenCalledTimes(3))
    expect(put.mock.calls.map(([, body]) => body)).toEqual([
      { key: 'telegram.client_secret', value: 'test-secret' },
      { key: 'telegram.client_secret', value: 'test-secret' },
      { key: 'telegram.client_id', value: 'client' },
    ])
  })

  it('does not save an unchanged form', async () => {
    const infoToast = vi.spyOn(toast, 'info')
    const user = userEvent.setup()
    await renderSettings()
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))

    expect(infoToast).toHaveBeenCalledWith('No changes to save')
    expect(api.put).not.toHaveBeenCalled()
  })
})
