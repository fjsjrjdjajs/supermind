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
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, describe, expect, test, vi } from 'vitest'

import en from '@/i18n/locales/en.json'
import ru from '@/i18n/locales/ru.json'
import { createAppQueryClient } from '@/lib/query-client'

import type { ApiKey } from '../../types'

const { createInstance } = await import('i18next')
const { I18nextProvider, initReactI18next } = await import('react-i18next')
const { QueryClient, QueryClientProvider } =
  await import('@tanstack/react-query')
const { api } = await import('@/lib/api')
const { ApiKeysProvider } = await import('../api-keys-provider')
const { ApiKeysMutateDrawer } = await import('../api-keys-mutate-drawer')

const i18n = createInstance()
await i18n.use(initReactI18next).init({
  lng: 'en',
  resources: { en: { translation: {} } },
})

type ApiMethod = (url: string, data?: unknown) => Promise<{ data: unknown }>
type MockableApi = {
  get: ApiMethod
  post: ApiMethod
}
type RenderedDrawer = {
  queryClient: InstanceType<typeof QueryClient>
}

const apiClient = api as unknown as MockableApi
const originalGet = apiClient.get
const originalPost = apiClient.post
let renderedDrawer: RenderedDrawer | null = null

function installApiFixtures(createdPayloads: Array<Record<string, unknown>>) {
  apiClient.get = async (url) => {
    switch (url) {
      case '/api/status':
        return { data: { data: { default_use_auto_group: true } } }
      case '/api/user/models':
        return { data: { success: true, data: [] } }
      case '/api/user/self/groups':
        return {
          data: {
            success: true,
            data: {
              auto: { desc: 'Automatic routing', ratio: 'auto' },
              default: { desc: 'Standard access', ratio: 1 },
              vip: { desc: 'Priority access', ratio: 2 },
            },
          },
        }
      case '/api/token/auto-groups':
        return {
          data: {
            success: true,
            data: { groups: ['vip', 'default'], max_count: 3 },
          },
        }
      default:
        throw new Error(`Unexpected GET ${url}`)
    }
  }
  apiClient.post = async (url, data) => {
    expect(url).toBe('/api/token/')
    expect(data && typeof data === 'object').toBeTruthy()
    createdPayloads.push(data as Record<string, unknown>)
    return { data: { success: true, data: {} } }
  }
}

async function renderCreateDrawer(
  groupCase: 'all' | 'noRatio' | 'mainOnly' = 'all'
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const freshAt = Date.now() + 60_000
  queryClient.setQueryData(
    ['status'],
    { default_use_auto_group: true },
    { updatedAt: freshAt }
  )
  queryClient.setQueryData(
    ['user-models'],
    { success: true, data: [] },
    { updatedAt: freshAt }
  )
  queryClient.setQueryData(
    ['user-groups'],
    {
      success: true,
      data:
        groupCase === 'mainOnly'
          ? {
              default: { desc: 'User group', ratio: 1, auto_selectable: false },
            }
          : {
              auto: { desc: 'Automatic routing', ratio: 'auto' },
              default: {
                desc: 'Standard access',
                ratio: 1,
                auto_selectable: groupCase === 'noRatio' ? false : undefined,
              },
              vip: { desc: 'Priority access', ratio: 2 },
            },
    },
    { updatedAt: freshAt }
  )
  queryClient.setQueryData(
    ['token-auto-groups'],
    {
      success: true,
      data: { groups: ['vip', 'default'], max_count: 3 },
    },
    { updatedAt: freshAt }
  )
  renderedDrawer = { queryClient }

  const onOpenChange = vi.fn()
  const tree = (open: boolean) => (
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <ApiKeysProvider>
          <ApiKeysMutateDrawer open={open} onOpenChange={onOpenChange} />
        </ApiKeysProvider>
      </I18nextProvider>
    </QueryClientProvider>
  )
  const view = render(tree(true))
  await waitFor(
    () => {
      const saveButton = findButton('Create', false)
      expect(saveButton).toBeEnabled()
    },
    { timeout: 1500 }
  )
  return { onOpenChange, setOpen: (open: boolean) => view.rerender(tree(open)) }
}

function findButton(name: string | RegExp, required: true): HTMLButtonElement
function findButton(
  name: string | RegExp,
  required: false
): HTMLButtonElement | null
function findButton(
  name: string | RegExp,
  required = true
): HTMLButtonElement | null {
  return required
    ? screen.getByRole<HTMLButtonElement>('button', { name })
    : screen.queryByRole<HTMLButtonElement>('button', { name })
}

function getControlByLabel(labelText: 'Name' | 'Quantity'): HTMLInputElement
function getControlByLabel(labelText: 'Group'): HTMLButtonElement
function getControlByLabel(labelText: 'Auto group order'): HTMLElement
function getControlByLabel(labelText: string): HTMLElement {
  const label = [...document.querySelectorAll<HTMLLabelElement>('label')].find(
    (candidate) => candidate.textContent?.trim() === labelText
  )
  if (!label) {
    throw new Error(`Expected label "${labelText}"`)
  }

  const control =
    label.control ??
    label
      .closest('[data-slot="form-item"]')
      ?.querySelector<HTMLElement>(
        '[data-slot="form-control"], input, textarea, button[role="combobox"], [role="group"]'
      )
  if (!control) {
    throw new Error(`Expected control for label "${labelText}"`)
  }
  return control
}

function changeInput(input: HTMLInputElement, value: string): void {
  fireEvent.input(input, { target: { value } })
}

function selectComboboxOption(
  trigger: HTMLButtonElement,
  optionDescription: string
): void {
  fireEvent.click(trigger)
  const option = [
    ...document.querySelectorAll<HTMLElement>('[data-slot="command-item"]'),
  ].find((candidate) => candidate.textContent?.includes(optionDescription))
  if (!option) {
    throw new Error(`Expected option containing "${optionDescription}"`)
  }
  fireEvent.click(option)
}

afterEach(() => {
  apiClient.get = originalGet
  apiClient.post = originalPost
  localStorage.clear()
  if (renderedDrawer) {
    renderedDrawer.queryClient.clear()
    renderedDrawer = null
  }
})

describe('API keys mutate drawer Auto group integration', () => {
  test('omits a redundant selector and inherits when only the main group exists', async () => {
    const payloads: Array<Record<string, unknown>> = []
    installApiFixtures(payloads)
    await renderCreateDrawer('mainOnly')
    expect(screen.queryByText('Group')).not.toBeInTheDocument()
    changeInput(getControlByLabel('Name'), 'personal')
    fireEvent.click(findButton('Create', true))
    await waitFor(() => expect(payloads).toHaveLength(1))
    expect(payloads[0]).toMatchObject({
      group: '',
      auto_groups: [],
      cross_group_retry: false,
    })
  })

  test('allows pinning the account group without offering it as an invalid Auto step', async () => {
    installApiFixtures([])
    await renderCreateDrawer('noRatio')
    const add = within(getControlByLabel('Auto group order')).getByRole(
      'combobox'
    )
    fireEvent.click(add)
    expect(
      screen.queryByRole('option', { name: /Standard access/ })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('option', { name: /Same as account/ })
    ).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('option', { name: /Priority access/ }))
    const trigger = getControlByLabel('Group')
    selectComboboxOption(trigger, 'Standard access')
    expect(trigger).toHaveTextContent('Main group')
  })

  test('can return from default to the account group by keyboard before creating a key', async () => {
    const payloads: Array<Record<string, unknown>> = []
    installApiFixtures(payloads)
    await renderCreateDrawer()

    const trigger = getControlByLabel('Group')
    selectComboboxOption(trigger, 'Standard access')
    expect(trigger).toHaveTextContent('Main group')
    fireEvent.click(trigger)
    const search = screen.getByPlaceholderText('Search')
    fireEvent.input(search, { target: { value: 'account' } })
    expect(
      await screen.findByRole('option', {
        name: /Same as account/,
        selected: true,
      })
    ).toBeVisible()
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(trigger).toHaveTextContent('Same as account')
    expect(trigger).toHaveAccessibleName('Group')
    expect(trigger).toHaveAccessibleDescription(
      'This key follows changes to your account group.'
    )

    changeInput(getControlByLabel('Name'), 'unassigned')
    fireEvent.click(findButton('Create', true))
    await waitFor(() => expect(payloads).toHaveLength(1))
    expect(payloads[0]).toMatchObject({
      group: '',
      auto_groups: [],
      cross_group_retry: false,
    })
  })

  test('inherits the root Auto order and sends an empty override for every batch-created key', async () => {
    const createdPayloads: Array<Record<string, unknown>> = []
    installApiFixtures(createdPayloads)
    await renderCreateDrawer()

    const groupTrigger = getControlByLabel('Group')
    expect(groupTrigger.textContent?.includes('auto')).toBe(true)
    expect(
      document.body.textContent?.includes(
        'Using the complete global Auto order (2 groups)'
      )
    ).toBe(true)
    expect(
      [
        ...document.querySelectorAll('[data-slot="global-auto-order-name"]'),
      ].map((item) => item.textContent)
    ).toEqual(['vip', 'Main group'])
    expect(findButton('Restore global Auto', true).disabled).toBe(true)

    changeInput(getControlByLabel('Name'), 'batch')
    fireEvent.click(findButton(/^Advanced Settings\b/, true))
    changeInput(getControlByLabel('Quantity'), '2')
    fireEvent.click(findButton('Create', true))
    await waitFor(() => expect(createdPayloads).toHaveLength(2))

    expect(createdPayloads.length).toBe(2)
    expect(createdPayloads[0]?.name).toBe('batch')
    for (const payload of createdPayloads) {
      expect(payload.group).toBe('auto')
      expect(payload.auto_groups).toEqual([])
      expect(payload.cross_group_retry).toBe(true)
    }
  })

  test('preserves an unsaved custom order and mode after Auto to ordinary to Auto changes', async () => {
    const createdPayloads: Array<Record<string, unknown>> = []
    installApiFixtures(createdPayloads)
    await renderCreateDrawer()

    const autoOrderControl = getControlByLabel('Auto group order')
    const addGroupTrigger = autoOrderControl.querySelector<HTMLButtonElement>(
      'button[role="combobox"]'
    )
    if (!addGroupTrigger) {
      throw new Error('Expected Auto group order combobox')
    }
    selectComboboxOption(addGroupTrigger, 'Priority access')

    expect(
      document.querySelector('button[aria-label="Remove vip"]')
    ).toBeTruthy()
    expect(document.body.textContent?.includes('1 / 3 groups selected')).toBe(
      true
    )
    expect(findButton('Restore global Auto', true).disabled).toBe(false)

    const groupTrigger = getControlByLabel('Group')
    selectComboboxOption(groupTrigger, 'Standard access')
    expect(document.querySelector('button[aria-label="Remove vip"]')).toBe(null)
    selectComboboxOption(groupTrigger, 'Automatic routing')

    expect(
      document.querySelector('button[aria-label="Remove vip"]')
    ).toBeTruthy()
    expect(document.body.textContent?.includes('1 / 3 groups selected')).toBe(
      true
    )
    expect(findButton('Restore global Auto', true).disabled).toBe(false)

    changeInput(getControlByLabel('Name'), 'custom')
    fireEvent.click(findButton('Create', true))
    await waitFor(() => expect(createdPayloads).toHaveLength(1))
    expect(createdPayloads[0]?.auto_groups).toEqual(['vip'])
  })
})

async function renderEditDrawer(
  group: string,
  autoGroups: string[] = [],
  failure?: { url: string; status?: number; redirect: () => void }
) {
  installApiFixtures([])
  const row: ApiKey = {
    id: 1,
    name: 'expiring',
    key: '',
    status: 1,
    remain_quota: 3000000,
    used_quota: 0,
    unlimited_quota: group === 'auto',
    expired_time: 2000000000,
    created_time: 1,
    accessed_time: 0,
    group,
    auto_groups: autoGroups,
    cross_group_retry: false,
    model_limits_enabled: false,
    model_limits: '',
    allow_ips: '',
    allow_user_quota_query: true,
  }

  const get = apiClient.get
  let failed = false
  apiClient.get = vi.fn(async (url: string) => {
    if (!failed && url === failure?.url) {
      failed = true
      if (failure.status) {
        throw Object.assign(new Error(), { status: failure.status })
      }
      return { data: { success: false, message: 'Unavailable' } }
    }
    if (url === '/api/token/1') return { data: { success: true, data: row } }
    if (url === '/api/user/self/groups') {
      return {
        data: {
          success: true,
          data: {
            vip: { desc: 'Priority access', ratio: 2 },
            ...(autoGroups.length
              ? {
                  auto: { desc: 'Automatic routing', ratio: 'auto' },
                  default: {
                    desc: 'User group',
                    ratio: 1,
                    auto_selectable: false,
                  },
                  team: { desc: 'Team', ratio: 1 },
                }
              : {}),
          },
        },
      }
    }
    return get(url)
  })
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const queryClient = createAppQueryClient(failure?.redirect)
  renderedDrawer = { queryClient }
  render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <ApiKeysProvider>
          <ApiKeysMutateDrawer open currentRow={row} onOpenChange={vi.fn()} />
        </ApiKeysProvider>
      </I18nextProvider>
    </QueryClientProvider>
  )
  if (!failure) {
    await waitFor(() => expect(findButton('Save', true)).toBeEnabled())
  }
  return put
}

test.each([
  { url: '/api/token/1', status: 500 },
  { url: '/api/user/self/groups', status: 500 },
  { url: '/api/token/auto-groups', status: 500 },
  { url: '/api/token/1', status: undefined },
])(
  'blocks saving incomplete API key settings after $url fails ($status) and retries in place',
  async ({ url, status }) => {
    const redirect = vi.fn()
    const notify = vi.spyOn(toast, 'error')
    const put = await renderEditDrawer('vip', [], { url, status, redirect })
    const retry = await screen.findByRole('button', { name: 'Retry' })
    expect(redirect).not.toHaveBeenCalled()
    expect(notify).not.toHaveBeenCalled()
    expect(findButton('Save', true)).toBeDisabled()
    expect(put).not.toHaveBeenCalled()
    fireEvent.click(retry)
    await waitFor(() => expect(findButton('Save', true)).toBeEnabled())
    expect(getControlByLabel('Name')).toHaveValue('expiring')
    expect(
      screen.queryByRole('button', { name: 'Retry' })
    ).not.toBeInTheDocument()
    fireEvent.click(findButton('Save', true))
    await waitFor(() => expect(put).toHaveBeenCalledTimes(1))
    expect(put.mock.calls[0][1]).toMatchObject({
      id: 1,
      name: 'expiring',
      group: 'vip',
      preserve_quota: true,
    })
  }
)

test('loads optional models on demand and keeps the key draft across a model retry', async () => {
  const redirect = vi.fn()
  const notify = vi.spyOn(toast, 'error')
  await renderEditDrawer('vip', [], {
    url: '/api/user/models',
    status: 500,
    redirect,
  })
  await waitFor(() => expect(findButton('Save', true)).toBeEnabled())
  expect(apiClient.get).not.toHaveBeenCalledWith('/api/user/models')
  changeInput(getControlByLabel('Name'), 'updated')
  fireEvent.click(findButton(/^Advanced Settings\b/, true))
  const retry = await screen.findByRole('button', { name: 'Retry' })
  expect(findButton('Save', true)).toBeEnabled()
  expect(redirect).not.toHaveBeenCalled()
  expect(notify).not.toHaveBeenCalled()
  fireEvent.click(retry)
  await waitFor(() => expect(retry).not.toBeInTheDocument())
  expect(getControlByLabel('Name')).toHaveValue('updated')
})

test('requires a decision if no custom Auto steps remain and saves an explicit reset', async () => {
  const put = await renderEditDrawer('auto', ['default'])
  const save = findButton('Save', true)
  fireEvent.click(save)
  expect(
    await screen.findByText(
      'Select at least one Auto group or restore global Auto.'
    )
  ).toBeVisible()
  expect(put).not.toHaveBeenCalled()
  fireEvent.click(findButton('Restore global Auto', true))
  fireEvent.click(save)
  await waitFor(() => expect(put).toHaveBeenCalledTimes(1))
  expect(put.mock.calls[0][1]).toMatchObject({ group: 'auto', auto_groups: [] })
})

test.each(['rename', 'reorder', 'reset', 'leave'] as const)(
  'preserves unavailable Auto steps unless the order is explicitly changed (%s)',
  async (action) => {
    const put = await renderEditDrawer('auto', ['default', 'team', 'vip'])
    expect(screen.getByText('2 / 3 groups selected')).toBeVisible()
    changeInput(getControlByLabel('Name'), 'renamed')
    if (action === 'reorder') {
      fireEvent.click(screen.getByRole('button', { name: 'Move team down' }))
    }
    if (action === 'reset') {
      fireEvent.click(findButton('Restore global Auto', true))
    }
    if (action === 'leave') {
      selectComboboxOption(getControlByLabel('Group'), 'Same as account')
    }
    fireEvent.click(findButton('Save', true))
    await waitFor(() => expect(put).toHaveBeenCalledTimes(1))
    const payload = put.mock.calls[0][1]
    expect(payload).toMatchObject({
      name: 'renamed',
      group: action === 'leave' ? '' : 'auto',
    })
    if (action === 'rename') {
      expect(payload).not.toHaveProperty('auto_groups')
    } else {
      expect(payload).toHaveProperty(
        'auto_groups',
        action === 'reorder' ? ['vip', 'team'] : []
      )
    }
  }
)

test.each([
  ['retired', 'retired', 'rename'],
  ['retired', 'retired', 'amount'],
  ['retired', 'retired', 'mode'],
  ['auto', 'auto', 'rename'],
  ['retired', 'vip', 'rename'],
  ['auto', '', 'rename'],
])(
  'editing a key with unavailable group %s submits %s after changing %s',
  async (group, expected, edit) => {
    const put = await renderEditDrawer(group)
    const trigger = getControlByLabel('Group')
    expect(trigger).toHaveTextContent(group)
    expect(trigger).toHaveTextContent('Unavailable')
    changeInput(getControlByLabel('Name'), 'renamed')
    if (edit === 'amount') {
      changeInput(
        screen.getByLabelText<HTMLInputElement>(/Remaining limit/),
        '12'
      )
    } else if (edit === 'mode') {
      fireEvent.click(screen.getByRole('switch', { name: /No limit/ }))
    }
    if (expected === 'vip') {
      fireEvent.click(trigger)
      expect(
        screen.queryByRole('option', { name: /retired/ })
      ).not.toBeInTheDocument()
      fireEvent.click(await screen.findByText('Priority access'))
    }
    if (expected === '') {
      selectComboboxOption(trigger, 'Same as account')
    }
    fireEvent.click(findButton('Save', true))
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith(
        '/api/token/',
        expect.objectContaining({
          group: expected,
          name: 'renamed',
          preserve_quota: edit === 'rename',
        })
      )
    )
  }
)

describe('API key expiry across editing sessions', () => {
  test.each(['close', 'save'] as const)(
    'keeps an uncached key non-expiring after %s of a key with an expiry',
    async (finish) => {
      installApiFixtures([])
      const first: ApiKey = {
        id: 1,
        name: 'expiring',
        key: '',
        status: 1,
        remain_quota: 0,
        used_quota: 0,
        unlimited_quota: true,
        expired_time: 2000000000,
        created_time: 1,
        accessed_time: 0,
        group: 'default',
        auto_groups: [],
        cross_group_retry: false,
        model_limits_enabled: false,
        model_limits: '',
        allow_ips: '',
        allow_user_quota_query: true,
      }
      const second = { ...first, id: 2, name: 'non-expiring', expired_time: -1 }
      let resolveDetail!: (value: { data: unknown }) => void
      const detail = new Promise<{ data: unknown }>((resolve) => {
        resolveDetail = resolve
      })
      const getFixture = apiClient.get
      const get = vi.spyOn(apiClient, 'get').mockImplementation((url) => {
        if (url === '/api/token/1') {
          return Promise.resolve({ data: { success: true, data: first } })
        }
        if (url === '/api/token/2') return detail
        return getFixture(url)
      })
      const put = vi
        .spyOn(api, 'put')
        .mockResolvedValue({ data: { success: true } })
      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      })
      renderedDrawer = { queryClient }
      const close = vi.fn()
      const tree = (currentRow: ApiKey, open: boolean) => (
        <QueryClientProvider client={queryClient}>
          <I18nextProvider i18n={i18n}>
            <ApiKeysProvider>
              <ApiKeysMutateDrawer
                open={open}
                currentRow={currentRow}
                onOpenChange={close}
              />
            </ApiKeysProvider>
          </I18nextProvider>
        </QueryClientProvider>
      )
      const view = render(tree(first, true))
      await waitFor(() => expect(findButton('Save', true)).toBeEnabled())
      await waitFor(() => expect(screen.getByLabelText('Time')).toBeEnabled())

      if (finish === 'save') {
        fireEvent.click(findButton('Save', true))
        await waitFor(() => expect(put).toHaveBeenCalled())
        expect(put.mock.calls[0][1]).toMatchObject({
          id: 1,
          expired_time: 2000000000,
        })
      } else {
        fireEvent.click(screen.getAllByRole('button', { name: 'Close' })[0])
      }
      await waitFor(() => expect(close.mock.calls[0]?.[0]).toBe(false))
      view.rerender(tree(first, false))
      await waitFor(() =>
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      )
      view.rerender(tree(second, true))
      await waitFor(() => expect(get).toHaveBeenCalledWith('/api/token/2'))
      expect(findButton('Save', true)).toBeDisabled()
      await act(async () =>
        resolveDetail({ data: { success: true, data: second } })
      )
      await waitFor(() => expect(findButton('Save', true)).toBeEnabled())
      expect(
        screen.getByRole('button', { name: 'Never expires' })
      ).toBeVisible()
      expect(screen.getByLabelText('Time')).toBeDisabled()
      fireEvent.click(findButton('Save', true))
      await waitFor(() =>
        expect(put).toHaveBeenLastCalledWith(
          '/api/token/',
          expect.objectContaining({ id: 2, expired_time: -1 })
        )
      )
    }
  )

  test.each(['Never', 'Clear'])(
    'submits a non-expiring key when its date is cleared with %s',
    async (action) => {
      const payloads: Array<Record<string, unknown>> = []
      installApiFixtures(payloads)
      await renderCreateDrawer()
      changeInput(getControlByLabel('Name'), 'no-expiry')
      fireEvent.click(screen.getByRole('button', { name: '1 Month' }))
      expect(screen.getByLabelText('Time')).toBeEnabled()
      fireEvent.click(screen.getByRole('button', { name: action }))
      expect(
        screen.getByRole('button', { name: 'Never expires' })
      ).toBeVisible()
      expect(screen.getByLabelText('Time')).toBeDisabled()
      fireEvent.click(findButton('Create', true))
      await waitFor(() => expect(payloads).toHaveLength(1))
      expect(payloads[0]?.expired_time).toBe(-1)
    }
  )
})

describe('API keys mutate drawer user quota query switch', () => {
  test('sends false for a new key after the switch, which starts on, is turned off', async () => {
    const createdPayloads: Array<Record<string, unknown>> = []
    installApiFixtures(createdPayloads)
    await renderCreateDrawer()

    fireEvent.click(findButton(/^Advanced Settings\b/, true))
    const quotaQuerySwitch = await screen.findByRole('switch', {
      name: 'Show account balance through this key',
    })
    expect(quotaQuerySwitch).toBeChecked()
    fireEvent.click(quotaQuerySwitch)
    expect(quotaQuerySwitch).not.toBeChecked()

    changeInput(getControlByLabel('Name'), 'no-user-quota')
    fireEvent.click(findButton('Create', true))
    await waitFor(() => expect(createdPayloads).toHaveLength(1))
    expect(createdPayloads[0]?.allow_user_quota_query).toBe(false)
  })
})

describe('API keys mutate drawer limit wording', () => {
  // "Quota" is the gateway's internal billing unit (docs/translation-glossary.md):
  // the key form names its cap a key limit in both languages.
  test('names the key limit without the billing word in English and Russian', async () => {
    installApiFixtures([])
    await renderCreateDrawer()
    fireEvent.click(screen.getByRole('switch', { name: 'No limit' }))
    fireEvent.click(findButton(/^Advanced Settings\b/, true))
    const drawer = screen.getByRole('dialog')

    expect(await screen.findByLabelText(/^Remaining limit \(/)).toBeVisible()
    expect(screen.getByPlaceholderText(/^Enter an amount in /)).toBeVisible()
    expect(
      screen.getByRole('switch', {
        name: 'Show account balance through this key',
      })
    ).toBeVisible()
    expect(drawer.textContent).not.toMatch(/quota/i)

    i18n.addResourceBundle('ru', 'translation', ru.translation)
    try {
      await act(() => i18n.changeLanguage('ru'))
      expect(screen.getByLabelText(/^Остаток лимита \(/)).toBeVisible()
      expect(screen.getByPlaceholderText(/^Введите сумму в /)).toBeVisible()
      expect(
        screen.getByRole('switch', { name: 'Без лимита' })
      ).not.toBeChecked()
      expect(
        screen.getByRole('switch', {
          name: 'Показывать баланс аккаунта через этот ключ',
        })
      ).toBeVisible()
      expect(drawer.textContent).not.toMatch(/квот/i)
    } finally {
      await act(() => i18n.changeLanguage('en'))
    }
  })
})

describe('API keys mutate drawer batch names', () => {
  test('reports the exact excess before submit, including non-BMP characters, and clears it on correction', async () => {
    const created: Array<Record<string, unknown>> = []
    installApiFixtures(created)
    await renderCreateDrawer()
    const name = getControlByLabel('Name')
    const valid = `${'я'.repeat(49)}🚀`
    changeInput(name, valid)
    expect(name).toHaveAttribute('aria-invalid', 'false')
    expect(screen.getByText('50 / 50')).toBeVisible()
    changeInput(name, `${valid}abc`)
    expect(name).toHaveValue(`${valid}abc`)
    expect(name).toHaveAttribute('aria-invalid', 'true')
    expect(name).toHaveAccessibleDescription(
      /Maximum 50 characters. Entered 53 .3 over./
    )
    expect(created).toHaveLength(0)
    changeInput(name, valid)
    expect(name).toHaveAttribute('aria-invalid', 'false')
    expect(screen.queryByText(/3 over/)).not.toBeInTheDocument()
    fireEvent.click(findButton('Create', true))
    await waitFor(() => expect(created).toHaveLength(1))
    expect(created[0].name).toBe(valid)
  })

  test('rejects a batch whose suffixed names would exceed the server limit before sending any request', async () => {
    const createdPayloads: Array<Record<string, unknown>> = []
    installApiFixtures(createdPayloads)
    await renderCreateDrawer()

    const name = getControlByLabel('Name')
    changeInput(name, 'n'.repeat(46))
    fireEvent.click(findButton(/^Advanced Settings\b/, true))
    const quantity = getControlByLabel('Quantity')
    changeInput(quantity, '3')
    expect(name).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText('46 / 43')).toBeVisible()
    changeInput(quantity, '1')
    expect(name).toHaveAttribute('aria-invalid', 'false')
    expect(screen.getByText('46 / 50')).toBeVisible()
    changeInput(quantity, '3')
    fireEvent.click(findButton('Create', true))

    await waitFor(() => expect(name).toHaveAttribute('aria-invalid', 'true'))
    expect(name).toHaveAccessibleDescription(
      /Maximum 43 characters. Entered 46 .3 over./
    )
    expect(createdPayloads).toHaveLength(0)

    changeInput(name, 'corrected')
    fireEvent.click(findButton('Create', true))
    await waitFor(() => expect(createdPayloads).toHaveLength(3))
  })

  test('creates the whole batch when every suffixed name fits the server limit', async () => {
    const createdPayloads: Array<Record<string, unknown>> = []
    installApiFixtures(createdPayloads)
    await renderCreateDrawer()

    changeInput(getControlByLabel('Name'), 'n'.repeat(43))
    fireEvent.click(findButton(/^Advanced Settings\b/, true))
    changeInput(getControlByLabel('Quantity'), '3')
    fireEvent.click(findButton('Create', true))

    await waitFor(() => expect(createdPayloads).toHaveLength(3))
    for (const payload of createdPayloads) {
      expect(
        new TextEncoder().encode(String(payload.name)).length
      ).toBeLessThanOrEqual(50)
    }
  })
})

describe('API keys mutate drawer initial focus', () => {
  // The form is inert until the groups load. Without a target, the drawer used
  // to focus the footer's Close button, so Tab reached the submit button before the
  // fields.
  async function openWhileGroupsLoad(): Promise<() => void> {
    installApiFixtures([])
    const loadedGet = apiClient.get
    let releaseGroups = () => undefined as void
    const groupsLoaded = new Promise<void>((resolve) => {
      releaseGroups = resolve
    })
    apiClient.get = async (url) => {
      if (url === '/api/user/self/groups') await groupsLoaded
      return loadedGet(url)
    }
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    renderedDrawer = { queryClient }
    render(
      <QueryClientProvider client={queryClient}>
        <I18nextProvider i18n={i18n}>
          <ApiKeysProvider>
            <ApiKeysMutateDrawer open onOpenChange={() => undefined} />
          </ApiKeysProvider>
        </I18nextProvider>
      </QueryClientProvider>
    )
    const drawer = screen.getByRole('dialog')
    await waitFor(() => expect(drawer).toHaveFocus())
    expect(findButton('Create', true)).toBeDisabled()
    return releaseGroups
  }

  test('focuses the Name field when its data is already loaded', async () => {
    installApiFixtures([])
    await renderCreateDrawer()

    await waitFor(() => expect(getControlByLabel('Name')).toHaveFocus())
  })

  test('focuses the Name field once the form has loaded', async () => {
    const releaseGroups = await openWhileGroupsLoad()

    releaseGroups()

    await waitFor(() => expect(getControlByLabel('Name')).toHaveFocus())
    expect(findButton('Create', true)).toBeEnabled()
  })

  test('leaves focus where the user moved it while the form was loading', async () => {
    const releaseGroups = await openWhileGroupsLoad()
    const close = findButton('Close', true)
    act(() => close.focus())

    releaseGroups()

    await waitFor(() => expect(findButton('Create', true)).toBeEnabled())
    expect(close).toHaveFocus()
  })
})

describe('API keys mutate drawer create form', () => {
  function hasLabel(text: string): boolean {
    return [...document.querySelectorAll('label')].some(
      (label) => label.textContent?.trim() === text
    )
  }

  test('submits once across repeated form submits and clicks, then allows a retry after failure', async () => {
    installApiFixtures([])
    let release = () => undefined as void
    const pending = new Promise<void>((resolve) => {
      release = resolve
    })
    const post = vi
      .fn<ApiMethod>()
      .mockImplementationOnce(async () => {
        await pending
        return { data: { success: false, message: 'Temporary failure' } }
      })
      .mockResolvedValue({ data: { success: true } })
    apiClient.post = post
    await renderCreateDrawer()

    const name = getControlByLabel('Name')
    changeInput(name, 'single')
    const form = name.form
    if (!form) throw new Error('Expected the Name field inside a form')
    const create = findButton('Create', true)
    await act(async () => {
      fireEvent.submit(form)
      fireEvent.submit(form)
      fireEvent.click(create)
    })
    expect(post).toHaveBeenCalledTimes(1)
    expect(create).toBeDisabled()
    await act(async () => {
      expect(fireEvent.submit(form)).toBe(false)
      release()
    })
    expect(post).toHaveBeenCalledTimes(1)
    expect(name).toHaveValue('single')
    expect(create).toBeEnabled()

    await act(async () => {
      fireEvent.click(create)
      fireEvent.submit(form)
    })
    expect(post).toHaveBeenCalledTimes(2)
    expect(post).toHaveBeenLastCalledWith(
      '/api/token/',
      expect.objectContaining({ name: 'single' })
    )
  })

  test('blocks repeated submits after fast success until the drawer closes and reopens', async () => {
    const created: Array<Record<string, unknown>> = []
    installApiFixtures(created)
    const { onOpenChange, setOpen } = await renderCreateDrawer()
    const name = getControlByLabel('Name')
    changeInput(name, 'first')
    const form = name.form
    if (!form) throw new Error('Expected the Name field inside a form')
    const create = findButton('Create', true)
    await act(async () => {
      fireEvent.submit(form)
    })
    expect(onOpenChange).toHaveBeenCalledWith(false)
    await act(async () => {
      fireEvent.submit(form)
      fireEvent.click(create)
    })
    expect(created.map((item) => item.name)).toEqual(['first'])
    expect(create).toBeDisabled()

    setOpen(false)
    setOpen(true)
    await waitFor(() => expect(findButton('Create', true)).toBeEnabled())
    changeInput(getControlByLabel('Name'), 'second')
    fireEvent.click(findButton('Create', true))
    await waitFor(() => expect(created).toHaveLength(2))
    expect(created.map((item) => item.name)).toEqual(['first', 'second'])
  })

  test('names the submit button after creating, not saving', async () => {
    let releaseCreate = () => undefined as void
    installApiFixtures([])
    const createdPost = apiClient.post
    apiClient.post = async (url, data) => {
      await new Promise<void>((resolve) => {
        releaseCreate = resolve
      })
      return createdPost(url, data)
    }
    await renderCreateDrawer()

    expect(findButton('Create', true)).toBeEnabled()
    expect(findButton('Save', false)).toBeNull()

    changeInput(getControlByLabel('Name'), 'busy')
    fireEvent.click(findButton('Create', true))
    await waitFor(() => expect(findButton('Creating...', true)).toBeDisabled())
    releaseCreate()
  })

  test('unfolds Advanced Settings when the batch is what makes the name too long', async () => {
    const createdPayloads: Array<Record<string, unknown>> = []
    installApiFixtures(createdPayloads)
    await renderCreateDrawer()

    const advanced = findButton(/^Advanced Settings\b/, true)
    fireEvent.click(advanced)
    changeInput(getControlByLabel('Quantity'), '3')
    fireEvent.click(advanced)
    await waitFor(() => expect(hasLabel('Quantity')).toBe(false))

    changeInput(getControlByLabel('Name'), 'n'.repeat(46))
    fireEvent.click(findButton('Create', true))

    await waitFor(() => expect(hasLabel('Quantity')).toBe(true))
    expect(getControlByLabel('Name')).toHaveAccessibleDescription(
      /Maximum 43 characters. Entered 46 .3 over./
    )
    expect(createdPayloads).toHaveLength(0)
  })

  test('keeps Quantity under Advanced Settings and unfolds them when it is invalid', async () => {
    const createdPayloads: Array<Record<string, unknown>> = []
    installApiFixtures(createdPayloads)
    await renderCreateDrawer()
    expect(hasLabel('Quantity')).toBe(false)

    const advanced = findButton(/^Advanced Settings\b/, true)
    fireEvent.click(advanced)
    changeInput(getControlByLabel('Quantity'), '0')
    fireEvent.click(advanced)
    await waitFor(() => expect(hasLabel('Quantity')).toBe(false))

    changeInput(getControlByLabel('Name'), 'zero')
    fireEvent.click(findButton('Create', true))

    await waitFor(() =>
      expect(getControlByLabel('Quantity')).toHaveAttribute(
        'aria-invalid',
        'true'
      )
    )
    expect(createdPayloads).toHaveLength(0)
    expect(document.body.textContent).toContain(
      'Enter a whole number of keys, 1 or more'
    )
  })

  test('spells the expiry presets out in English and Russian', async () => {
    installApiFixtures([])
    await renderCreateDrawer()
    i18n.addResourceBundle('en', 'translation', en.translation)
    i18n.addResourceBundle('ru', 'translation', ru.translation)
    const presets = () =>
      ['Never', '1 Month', '1 Day', '1 Hour'].map((key) =>
        screen.getByRole('button', { name: i18n.t(key) })
      )
    try {
      await act(() => i18n.changeLanguage('en'))
      expect(presets().map((button) => button.textContent)).toEqual([
        'Never',
        '1 Month',
        '1 Day',
        '1 Hour',
      ])
      await act(() => i18n.changeLanguage('ru'))
      expect(presets().map((button) => button.textContent)).toEqual([
        'Никогда',
        '1 месяц',
        '1 день',
        '1 час',
      ])
      expect(findButton('Создать', true)).toBeEnabled()
    } finally {
      i18n.removeResourceBundle('en', 'translation')
      i18n.removeResourceBundle('ru', 'translation')
      i18n.addResourceBundle('en', 'translation', {})
      await act(() => i18n.changeLanguage('en'))
    }
  })
})
