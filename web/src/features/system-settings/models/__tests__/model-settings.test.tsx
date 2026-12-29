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
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { SettingsPageProvider } from '../../components/settings-page-context'
import { ClaudeSettingsCard } from '../claude-settings-card'
import { GeminiSettingsCard } from '../gemini-settings-card'
import { GlobalSettingsCard } from '../global-settings-card'

const globalCard = (
  <GlobalSettingsCard
    defaultValues={{
      global: {
        pass_through_request_enabled: false,
        thinking_model_blacklist: '[]',
        chat_completions_to_responses_policy: '{}',
      },
      general_setting: {
        ping_interval_enabled: false,
        ping_interval_seconds: 60,
      },
    }}
  />
)
const geminiCard = (
  <GeminiSettingsCard
    defaultValues={{
      gemini: {
        safety_settings: '{"default":"OFF"}',
        version_settings: '{"default":"v1"}',
        supported_imagine_models: '[]',
        thinking_adapter_enabled: false,
        thinking_adapter_budget_tokens_percentage: 0.6,
        function_call_thought_signature_enabled: true,
        remove_function_response_id_enabled: true,
      },
    }}
  />
)
const claudeCard = (
  <ClaudeSettingsCard
    defaultValues={{
      claude: {
        model_headers_settings: '{}',
        default_max_tokens: '{"default":8192}',
        thinking_adapter_enabled: true,
        thinking_adapter_budget_tokens_percentage: 0.8,
      },
    }}
  />
)

it.each([
  [
    'Models that skip thinking suffix processing',
    globalCard,
    'global.thinking_model_blacklist',
    '{"test":true}',
    '["test"]',
  ],
  [
    'Policy JSON',
    globalCard,
    'global.chat_completions_to_responses_policy',
    '{"model_patterns":"test"}',
    '{"enabled":true,"channel_ids":[1],"model_patterns":["test"]}',
  ],
  [
    'Version Overrides',
    geminiCard,
    'gemini.version_settings',
    '["v1"]',
    '{"default":"v1beta"}',
  ],
  [
    'Safety Settings',
    geminiCard,
    'gemini.safety_settings',
    '{"default":"not-a-threshold"}',
    '{"default":""}',
  ],
  [
    'Supported Imagine Models',
    geminiCard,
    'gemini.supported_imagine_models',
    '[null]',
    '["test"]',
  ],
  [
    'Request Header Overrides',
    claudeCard,
    'claude.model_headers_settings',
    '{"test":{"X-Test":"one"}}',
    '{"test":{"X-Test":["one"]}}',
  ],
  [
    'Default Max Tokens',
    claudeCard,
    'claude.default_max_tokens',
    '{"default":-1}',
    '{"default":0}',
  ],
] as const)(
  'rejects incorrect JSON values in %s',
  async (label, card, key, invalid, valid) => {
    const client = new QueryClient()
    const put = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true } })
    const actions = document.createElement('div')
    const view = render(
      <QueryClientProvider client={client}>
        <SettingsPageProvider actionsContainer={actions}>
          {card}
        </SettingsPageProvider>
      </QueryClientProvider>
    )
    const input = screen.getByRole('textbox', { name: label })
    const save = within(actions).getByRole('button', { name: 'Save' })
    fireEvent.input(input, { target: { value: invalid } })
    fireEvent.click(save)
    await waitFor(() => expect(input).toHaveAttribute('aria-invalid', 'true'))
    expect(put).not.toHaveBeenCalled()
    fireEvent.input(input, { target: { value: valid } })
    fireEvent.click(save)
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith('/api/option/', { key, value: valid })
    )
    expect(put).toHaveBeenCalledTimes(1)
    view.unmount()
    client.clear()
  }
)

it('retries the failed model option and a later edit to an acknowledged option', async () => {
  let release!: () => void
  const write = new Promise<void>((resolve) => {
    release = resolve
  })
  const put = vi
    .spyOn(api, 'put')
    .mockImplementationOnce(async () => {
      await write
      return { data: { success: true } }
    })
    .mockResolvedValueOnce({ data: { success: false, message: 'Save failed' } })
    .mockResolvedValue({ data: { success: true } })
  const client = new QueryClient()
  const actions = document.createElement('div')
  const page = (passthrough: boolean) => (
    <QueryClientProvider client={client}>
      <SettingsPageProvider actionsContainer={actions}>
        <GlobalSettingsCard
          defaultValues={{
            global: {
              pass_through_request_enabled: passthrough,
              thinking_model_blacklist: '[]',
              chat_completions_to_responses_policy: '{}',
            },
            general_setting: {
              ping_interval_enabled: false,
              ping_interval_seconds: 60,
            },
          }}
        />
      </SettingsPageProvider>
    </QueryClientProvider>
  )
  const { rerender } = render(page(false))
  const toggle = screen.getByRole('switch', {
    name: 'Enable Request Passthrough',
  })
  const models = screen.getByRole('textbox', {
    name: 'Models that skip thinking suffix processing',
  })
  const save = within(actions).getByRole('button', { name: 'Save' })
  fireEvent.click(toggle)
  fireEvent.input(models, { target: { value: '["test"]' } })
  fireEvent.click(save)
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/api/option/', {
      key: 'global.pass_through_request_enabled',
      value: true,
    })
  )
  fireEvent.click(toggle)
  expect(toggle).not.toBeChecked()
  release()
  await waitFor(() => expect(put).toHaveBeenCalledTimes(2))
  await waitFor(() => expect(save).toBeEnabled())
  rerender(page(true))
  expect(toggle).not.toBeChecked()
  expect(models).toHaveValue('["test"]')
  fireEvent.click(save)
  await waitFor(() =>
    expect(put.mock.calls.slice(2).map(([, body]) => body)).toEqual([
      { key: 'global.pass_through_request_enabled', value: false },
      { key: 'global.thinking_model_blacklist', value: '["test"]' },
    ])
  )
})
