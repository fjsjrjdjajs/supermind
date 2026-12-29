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
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { SettingsPageProvider } from '../../components/settings-page-context'
import type { UpdateOptionRequest } from '../../types'
import { BasicAuthSection } from '../basic-auth-section'

function Fixture(props: { restricted: boolean; domains: string }) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { mutations: { retry: false } } })
  )
  return (
    <QueryClientProvider client={client}>
      <div ref={setContainer} />
      <SettingsPageProvider actionsContainer={container}>
        <BasicAuthSection
          defaultValues={{
            PasswordLoginEnabled: true,
            PasswordRegisterEnabled: true,
            EmailVerificationEnabled: false,
            RegisterEnabled: true,
            EmailDomainRestrictionEnabled: props.restricted,
            EmailAliasRestrictionEnabled: false,
            EmailDomainWhitelist: props.domains,
          }}
        />
      </SettingsPageProvider>
    </QueryClientProvider>
  )
}

async function renderSettings(restricted: boolean, domains: string) {
  vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true, data: {} } })
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => <Fixture restricted={restricted} domains={domains} />,
    }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  await router.load()
  render(<RouterProvider router={router} />)
  return screen.findByRole('textbox', { name: 'Email Domain Whitelist' })
}

function recordPuts() {
  const saved: string[] = []
  vi.spyOn(api, 'put').mockImplementation(async (_url, body) => {
    const request = body as UpdateOptionRequest
    saved.push(`${request.key}=${String(request.value)}`)
    return { data: { success: true } }
  })
  return saved
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('email domain restriction', () => {
  it('saves the domains before turning the restriction on', async () => {
    const saved = recordPuts()
    const domains = await renderSettings(false, '')

    await userEvent.click(
      screen.getByRole('switch', { name: 'Email Domain Restriction' })
    )
    await userEvent.type(domains, 'Example.com')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(saved).toEqual([
        'EmailDomainWhitelist=Example.com',
        'EmailDomainRestrictionEnabled=true',
      ])
    )
  })

  it('turns the restriction off before clearing the domains', async () => {
    const saved = recordPuts()
    const domains = await renderSettings(true, 'example.com')

    await userEvent.clear(domains)
    await userEvent.click(
      screen.getByRole('switch', { name: 'Email Domain Restriction' })
    )
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(saved).toEqual([
        'EmailDomainRestrictionEnabled=false',
        'EmailDomainWhitelist=',
      ])
    )
  })

  it('refuses the restriction without a domain', async () => {
    const saved = recordPuts()
    const domains = await renderSettings(true, 'example.com')

    await userEvent.clear(domains)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(
      await screen.findByText('Enter at least one allowed domain')
    ).toBeVisible()
    expect(saved).toEqual([])
  })
})
