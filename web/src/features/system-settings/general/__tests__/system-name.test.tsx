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
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import { SettingsPageProvider } from '../../components/settings-page-context'
import { SystemInfoSection } from '../system-info-section'

function Fixture() {
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  return (
    <>
      <div ref={setContainer} />
      <SettingsPageProvider actionsContainer={container}>
        <SystemInfoSection
          defaultValues={{
            SystemName: 'SuperMind',
            ServerAddress: '',
            TaskPublicAddress: '',
            Logo: '',
            Footer: '',
            About: '',
            HomePageContent: '',
            general_setting: { docs_link: '' },
            legal: { user_agreement: '', privacy_policy: '' },
          }}
        />
      </SettingsPageProvider>
    </>
  )
}

function renderFixture() {
  const router = createRouter({
    routeTree: createRootRoute({ component: Fixture }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
}

afterEach(() => {
  vi.restoreAllMocks()
})

test('saves and resets only the canonical server and task URLs', async () => {
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  renderFixture()
  const server = await screen.findByRole('textbox', { name: 'Server Address' })
  const task = screen.getByRole('textbox', {
    name: 'Async Task Public Address',
  })
  const save = () =>
    userEvent.click(screen.getByRole('button', { name: 'Save' }))
  fireEvent.change(server, { target: { value: 'https://server.example///' } })
  fireEvent.change(task, { target: { value: 'https://assets.example/tasks/' } })
  await save()
  await waitFor(() => expect(put).toHaveBeenCalledTimes(2))
  expect(put).toHaveBeenCalledWith('/api/option/', {
    key: 'ServerAddress',
    value: 'https://server.example',
  })
  expect(put).toHaveBeenCalledWith('/api/option/', {
    key: 'TaskPublicAddress',
    value: 'https://assets.example/tasks',
  })
  await waitFor(() => expect(server).toHaveValue('https://server.example'))
  expect(task).toHaveValue('https://assets.example/tasks')
  fireEvent.change(server, { target: { value: 'https://server.example/' } })
  await save()
  await waitFor(() => expect(server).toHaveValue('https://server.example'))
  expect(put).toHaveBeenCalledTimes(2)
})

test('refuses a system name longer than the server limit without saving', async () => {
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  renderFixture()
  const name = await screen.findByRole('textbox', { name: 'System Name' })

  fireEvent.change(name, { target: { value: 'Ж'.repeat(65) } })
  const message = 'Maximum 64 characters. Entered 65 (1 over).'
  expect(name).toBeInvalid()
  expect(screen.getByText(message)).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  expect(screen.getByText(message)).toBeVisible()
  expect(put).not.toHaveBeenCalled()
  fireEvent.change(name, { target: { value: '🪐'.repeat(64) } })
  await waitFor(() => expect(name).toBeValid())
  expect(screen.queryByText(message)).not.toBeInTheDocument()
})

test('refuses a system name of spaces and a docs link that is not a web address', async () => {
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  renderFixture()
  const name = await screen.findByRole('textbox', { name: 'System Name' })
  const docs = screen.getByRole('textbox', { name: 'Documentation Link' })

  fireEvent.change(name, { target: { value: '   ' } })
  fireEvent.change(docs, { target: { value: 'docs.example.com' } })
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))

  expect(await screen.findByText('System name is required')).toBeVisible()
  expect(
    screen.getByText('URL must start with http:// or https://')
  ).toBeVisible()
  expect(put).not.toHaveBeenCalled()
})

test('saves a direct payment support contact and rejects group invite URLs', async () => {
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  renderFixture()
  const contact = await screen.findByRole('textbox', {
    name: 'Support contact',
  })
  fireEvent.change(contact, { target: { value: 'https://t.me/+invite' } })
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  expect(
    await screen.findByText(
      'Enter an email address or a personal Telegram @username'
    )
  ).toBeVisible()
  expect(put).not.toHaveBeenCalled()
  fireEvent.change(contact, { target: { value: ' @support_agent ' } })
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/api/option/', {
      key: 'legal.support_contact',
      value: '@support_agent',
    })
  )
  expect(put).toHaveBeenCalledTimes(1)
})
