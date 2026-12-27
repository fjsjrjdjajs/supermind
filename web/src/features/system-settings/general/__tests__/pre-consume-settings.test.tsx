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
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { beforeEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import { SettingsPageProvider } from '../../components/settings-page-context'
import { CheckinSettingsSection } from '../checkin-settings-section'
import { QuotaSettingsSection } from '../quota-settings-section'

function Fixture() {
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  return (
    <>
      <div ref={setContainer} />
      <SettingsPageProvider actionsContainer={container}>
        <QuotaSettingsSection
          defaultValues={{
            QuotaForNewUser: 0,
            QuotaForInviter: 0,
            QuotaForInvitee: 0,
            general_setting: { show_wallet_referrals: true },
            TopUpLink: '',
            quota_setting: {
              enable_free_model_pre_consume: true,
              trust_quota_usd: 10,
              pre_consume_multiplier: 1,
              pre_consume_completion_tokens: 4096,
            },
          }}
        />
      </SettingsPageProvider>
    </>
  )
}

async function renderSettings() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const router = createRouter({
    routeTree: createRootRoute({ component: Fixture }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  return screen.findByRole('spinbutton', {
    name: 'Pre-consume multiplier',
  })
}

beforeEach(() => {
  vi.spyOn(api, 'put').mockResolvedValue({ data: { success: true } })
})

test('limits a starting balance in quota units and accepts the boundary', async () => {
  await renderSettings()
  const input = screen.getByLabelText('Starting Balance (quota units)')
  const save = screen.getByRole('button', { name: 'Save Changes' })
  fireEvent.change(input, { target: { value: '5000000001' } })
  fireEvent.click(save)
  await waitFor(() => expect(input).toHaveAttribute('aria-invalid', 'true'))
  expect(api.put).not.toHaveBeenCalled()
  fireEvent.change(input, { target: { value: '5000000000' } })
  fireEvent.click(save)
  await waitFor(() =>
    expect(api.put).toHaveBeenCalledWith('/api/option/', {
      key: 'QuotaForNewUser',
      value: 5_000_000_000,
    })
  )
})

test('rejects excessive check-in rewards but allows disabling a legacy reward', async () => {
  const actions = document.createElement('div')
  const client = new QueryClient()
  const view = render(
    <QueryClientProvider client={client}>
      <SettingsPageProvider actionsContainer={actions}>
        <CheckinSettingsSection
          defaultValues={{
            enabled: true,
            minQuota: 1,
            maxQuota: 6_000_000_000,
          }}
        />
      </SettingsPageProvider>
    </QueryClientProvider>
  )
  const input = screen.getByLabelText('Maximum check-in reward (quota units)')
  const save = within(actions).getByRole('button', {
    name: 'Save check-in settings',
  })
  fireEvent.change(input, { target: { value: '5000000001' } })
  fireEvent.click(save)
  await waitFor(() => expect(input).toHaveAttribute('aria-invalid', 'true'))
  expect(api.put).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('switch'))
  fireEvent.click(save)
  await waitFor(() =>
    expect(api.put).toHaveBeenCalledWith('/api/option/', {
      key: 'checkin_setting.enabled',
      value: 'false',
    })
  )
  expect(api.put).toHaveBeenCalledTimes(1)
  view.unmount()
  client.clear()
})

test('requires a complete ordered check-in range and sends only edited bounds', async () => {
  const actions = document.createElement('div')
  const client = new QueryClient()
  const view = render(
    <QueryClientProvider client={client}>
      <SettingsPageProvider actionsContainer={actions}>
        <CheckinSettingsSection
          defaultValues={{ enabled: true, minQuota: 1250, maxQuota: 2500 }}
        />
      </SettingsPageProvider>
    </QueryClientProvider>
  )
  const low = screen.getByLabelText('Minimum check-in reward (quota units)')
  const high = screen.getByLabelText('Maximum check-in reward (quota units)')
  const save = within(actions).getByRole('button', {
    name: 'Save check-in settings',
  })
  for (const value of ['3001', '']) {
    fireEvent.change(low, { target: { value } })
    fireEvent.click(save)
    await waitFor(() => expect(low).toHaveAttribute('aria-invalid', 'true'))
    expect(api.put).not.toHaveBeenCalled()
  }
  fireEvent.change(low, { target: { value: '3001' } })
  fireEvent.change(high, { target: { value: '4000' } })
  fireEvent.click(save)
  await waitFor(() =>
    expect(api.put).toHaveBeenCalledWith('/api/option/', {
      key: 'checkin_setting.rewards',
      value: { min_quota: 3001, max_quota: 4000 },
    })
  )
  expect(api.put).toHaveBeenCalledTimes(1)
  await waitFor(() => expect(save).toHaveTextContent('Save check-in settings'))
  fireEvent.change(low, { target: { value: '1500' } })
  await waitFor(() => expect(save).toBeEnabled())
  fireEvent.click(save)
  await waitFor(() =>
    expect(api.put).toHaveBeenLastCalledWith('/api/option/', {
      key: 'checkin_setting.min_quota',
      value: '1500',
    })
  )
  view.unmount()
  client.clear()
})

test('hiding wallet referrals saves only the display option', async () => {
  const user = userEvent.setup()
  await renderSettings()
  const toggle = screen.getByRole('switch', {
    name: 'Show referrals in the wallet',
  })
  expect(toggle).toBeChecked()
  await user.click(toggle)
  await user.click(screen.getByRole('button', { name: 'Save Changes' }))
  await waitFor(() =>
    expect(api.put).toHaveBeenCalledWith('/api/option/', {
      key: 'general_setting.show_wallet_referrals',
      value: false,
    })
  )
  expect(api.put).toHaveBeenCalledTimes(1)
})

test.each(['0.5', '1.5', '2.5', '0.0001'])(
  'typing multiplier %s preserves the decimal and saves its numeric value',
  async (value) => {
    const user = userEvent.setup()
    const input = await renderSettings()
    expect(input).toHaveValue(1)
    expect(
      screen.getByRole('spinbutton', {
        name: 'Wallet pre-consume bypass threshold (USD)',
      })
    ).toHaveValue(10)
    await user.clear(input)
    await user.type(input, value)
    await user.tab()
    expect(input).toHaveValue(Number(value))
    expect(input).toBeValid()
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() =>
      expect(api.put).toHaveBeenCalledWith('/api/option/', {
        key: 'quota_setting.pre_consume_multiplier',
        value: Number(value),
      })
    )
  }
)

test.each(['0', '-0.5', ''])(
  'invalid multiplier "%s" shows a field error and prevents saving',
  async (value) => {
    const input = await renderSettings()
    fireEvent.change(input, { target: { value } })
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => expect(input).toHaveAttribute('aria-invalid', 'true'))
    expect(screen.getByText('Must be greater than 0')).toBeInTheDocument()
    expect(api.put).not.toHaveBeenCalled()
  }
)

test('zero threshold disables bypass and saves as zero', async () => {
  await renderSettings()
  const input = screen.getByRole('spinbutton', {
    name: 'Wallet pre-consume bypass threshold (USD)',
  })
  fireEvent.change(input, { target: { value: '0' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
  await waitFor(() =>
    expect(api.put).toHaveBeenCalledWith('/api/option/', {
      key: 'quota_setting.trust_quota_usd',
      value: 0,
    })
  )
})

test.each(['', '-1'])(
  'invalid threshold "%s" prevents saving',
  async (value) => {
    await renderSettings()
    const input = screen.getByRole('spinbutton', {
      name: 'Wallet pre-consume bypass threshold (USD)',
    })
    fireEvent.change(input, { target: { value } })
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => expect(input).toHaveAttribute('aria-invalid', 'true'))
    expect(api.put).not.toHaveBeenCalled()
  }
)

test('reserved output tokens save as a whole number', async () => {
  await renderSettings()
  const input = screen.getByRole('spinbutton', {
    name: 'Reserved output tokens',
  })
  expect(input).toHaveValue(4096)
  fireEvent.change(input, { target: { value: '8192' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
  await waitFor(() =>
    expect(api.put).toHaveBeenCalledWith('/api/option/', {
      key: 'quota_setting.pre_consume_completion_tokens',
      value: 8192,
    })
  )
})

test.each(['-1', '1.5', '1000001'])(
  'invalid reserved output tokens "%s" prevents saving',
  async (value) => {
    await renderSettings()
    const input = screen.getByRole('spinbutton', {
      name: 'Reserved output tokens',
    })
    fireEvent.change(input, { target: { value } })
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => expect(input).toHaveAttribute('aria-invalid', 'true'))
    expect(api.put).not.toHaveBeenCalled()
  }
)
