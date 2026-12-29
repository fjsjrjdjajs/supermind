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
  type RenderResult,
} from '@testing-library/react'
import { afterEach, describe, expect, test } from 'vitest'

import ru from '@/i18n/locales/ru.json'

import type { Redemption } from '../../types'

const i18n = (await import('i18next')).default
const { I18nextProvider, initReactI18next } = await import('react-i18next')
const { Toaster, toast } = await import('sonner')
const { api } = await import('@/lib/api')
const { useSystemConfigStore } = await import('@/stores/system-config-store')
const { RedemptionsProvider } = await import('../redemptions-provider')
const { RedemptionsMutateDrawer } = await import('../redemptions-mutate-drawer')

await i18n.use(initReactI18next).init({
  lng: 'en',
  resources: {
    en: {
      translation: {
        'Failed to load': 'Failed to load',
        'Loading...': 'Loading...',
        Save: 'Save',
        'Something went wrong!': 'Something went wrong!',
      },
    },
  },
})

type ApiMethod = (url: string, data?: unknown) => Promise<{ data: unknown }>
type MockableApi = {
  get: ApiMethod
  post: ApiMethod
  put: ApiMethod
}
type RenderedDrawer = {
  result: RenderResult
}
type CurrencyFixture = {
  quotaDisplayType: 'USD' | 'CUSTOM' | 'TOKENS'
  usdExchangeRate: number
}

const apiClient = api as unknown as MockableApi
const originalGet = apiClient.get
const originalPost = apiClient.post
const originalPut = apiClient.put
const originalConsoleLog = Reflect.get(console, 'log')
let renderedDrawer: RenderedDrawer | null = null

function redemption(id: number, quota = 500001): Redemption {
  return {
    id,
    user_id: 1,
    name: `code-${id}`,
    key: `key-${id}`,
    status: 1,
    quota,
    created_time: 1,
    redeemed_time: 0,
    expired_time: 0,
    used_user_id: 0,
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve
    reject = promiseReject
  })
  return { promise, reject, resolve }
}

function drawerTree(currentRow?: Redemption, open = true) {
  return (
    <I18nextProvider i18n={i18n}>
      <RedemptionsProvider>
        <RedemptionsMutateDrawer
          open={open}
          currentRow={currentRow}
          onOpenChange={() => undefined}
        />
      </RedemptionsProvider>
      <Toaster duration={60_000} />
    </I18nextProvider>
  )
}

async function renderDrawer(
  currentRow: Redemption | undefined,
  currency: CurrencyFixture = {
    quotaDisplayType: 'USD',
    usdExchangeRate: 1,
  }
): Promise<void> {
  useSystemConfigStore.getState().setConfig({
    currency: {
      displayInCurrency: true,
      quotaDisplayType: currency.quotaDisplayType,
      quotaPerUnit: 500000,
      usdExchangeRate: currency.usdExchangeRate,
      customCurrencySymbol: currency.quotaDisplayType === 'CUSTOM' ? '¥' : '¤',
      customCurrencyExchangeRate:
        currency.quotaDisplayType === 'CUSTOM' ? currency.usdExchangeRate : 1,
    },
  })

  renderedDrawer = { result: render(drawerTree(currentRow)) }
}

async function rerenderDrawer(
  currentRow: Redemption,
  open = true
): Promise<void> {
  if (!renderedDrawer) {
    throw new Error('Expected a rendered redemption drawer')
  }
  renderedDrawer.result.rerender(drawerTree(currentRow, open))
}

function getSaveButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: 'Save' })
}

function getControlByLabel(labelText: 'Name'): HTMLInputElement
function getControlByLabel(labelText: 'Quantity'): HTMLInputElement
function getControlByLabel(labelText: 'Amount (¥)'): HTMLInputElement
function getControlByLabel(labelText: 'Amount (USD)'): HTMLInputElement
function getControlByLabel(labelText: 'Amount (tokens)'): HTMLInputElement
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
      ?.querySelector<HTMLElement>('[data-slot="form-control"], input')
  if (!control) {
    throw new Error(`Expected control for label "${labelText}"`)
  }
  return control
}

function changeInput(input: HTMLInputElement, value: string): void {
  fireEvent.input(input, { target: { value } })
}

function submitForm(): void {
  const form = document.querySelector<HTMLFormElement>('#redemption-form')
  if (!form) {
    throw new Error('Expected redemption form')
  }
  fireEvent.submit(form)
}

async function waitForLoadedForm(): Promise<void> {
  await waitFor(() => expect(getSaveButton()).toBeEnabled())
}

afterEach(() => {
  apiClient.get = originalGet
  apiClient.post = originalPost
  apiClient.put = originalPut
  Reflect.set(console, 'log', originalConsoleLog)
  toast.dismiss()
  localStorage.clear()
  renderedDrawer = null
})

describe('redemption drawer', () => {
  test('rejects an oversized amount inline before creating a code or naming it', async () => {
    const sent: unknown[] = []
    apiClient.post = async (_url, data) => {
      sent.push(data)
      return { data: { success: true } }
    }
    await renderDrawer(undefined)
    const amount = getControlByLabel('Amount (USD)')
    changeInput(amount, '100000000000')
    await waitFor(() => expect(amount).toHaveAttribute('aria-invalid', 'true'))
    const create = document.querySelector('button[form="redemption-form"]')
    expect(create).toBeDisabled()
    expect(
      screen.getByText(/10,000/, { selector: '[data-slot=form-message]' })
    ).toBeVisible()
    await act(async () => submitForm())
    expect(sent).toEqual([])
    const name = getControlByLabel('Name')
    expect(name).toHaveValue('')
    changeInput(name, 'x'.repeat(21))
    expect(name).toHaveAccessibleDescription(
      /Maximum 20 characters. Entered 21 .1 over./
    )
    await waitFor(() => expect(name).toHaveAttribute('aria-invalid', 'true'))
    changeInput(name, '')
    await waitFor(() => expect(name).toHaveAttribute('aria-invalid', 'false'))
    changeInput(amount, '10000')
    await waitFor(() => expect(amount).toHaveAttribute('aria-invalid', 'false'))
    expect(create).toBeEnabled()
    submitForm()
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toMatchObject({
      name: expect.stringMatching(/\S/),
      quota: 5_000_000_000,
    })
  })

  test('checks the batch total again after changing either the amount or the quantity', async () => {
    const sent: unknown[] = []
    apiClient.post = async (_url, data) => {
      sent.push(data)
      return { data: { success: true } }
    }
    await renderDrawer(undefined, {
      quotaDisplayType: 'CUSTOM',
      usdExchangeRate: 3,
    })
    changeInput(getControlByLabel('Name'), 'Local currency')
    const amount = getControlByLabel('Amount (¥)')
    const quantity = getControlByLabel('Quantity')
    changeInput(amount, '30000')
    changeInput(quantity, '2')
    await waitFor(() =>
      expect(quantity).toHaveAttribute('aria-invalid', 'true')
    )
    await act(async () => submitForm())
    expect(sent).toEqual([])
    changeInput(amount, '15000')
    await waitFor(() =>
      expect(quantity).toHaveAttribute('aria-invalid', 'false')
    )
    submitForm()
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toMatchObject({ quota: 2_500_000_000, count: 2 })
  })

  test('keeps an amount one unit below the limit distinct from the limit', async () => {
    const original = redemption(1, 4_999_999_999)
    const updates: unknown[] = []
    apiClient.get = async () => ({ data: { success: true, data: original } })
    apiClient.put = async (_url, data) => {
      updates.push(data)
      return { data: { success: true, data: original } }
    }
    await renderDrawer(original, {
      quotaDisplayType: 'CUSTOM',
      usdExchangeRate: 3,
    })
    await waitForLoadedForm()
    const amount = getControlByLabel('Amount (¥)')
    expect(amount).toHaveValue(29999.999994)
    expect(amount.checkValidity()).toBe(true)
    changeInput(amount, '30000.0001')
    await act(async () => submitForm())
    expect(amount).toHaveAttribute('aria-invalid', 'true')
    expect(getSaveButton()).toBeDisabled()
    expect(updates).toEqual([])
    changeInput(amount, '29999.999994')
    changeInput(getControlByLabel('Name'), 'renamed')
    submitForm()
    await waitFor(() => expect(updates).toHaveLength(1))
    expect(updates[0]).toMatchObject({ quota: original.quota, name: 'renamed' })
  })

  test('token mode accepts the operation limit but not one unit more', async () => {
    const sent: unknown[] = []
    apiClient.post = async (_url, data) => {
      sent.push(data)
      return { data: { success: true } }
    }
    await renderDrawer(undefined, {
      quotaDisplayType: 'TOKENS',
      usdExchangeRate: 1,
    })
    const amount = getControlByLabel('Amount (tokens)')
    changeInput(amount, '5000000001')
    await waitFor(() => expect(amount).toHaveAttribute('aria-invalid', 'true'))
    changeInput(amount, '5000000000')
    await waitFor(() => expect(amount).toHaveAttribute('aria-invalid', 'false'))
    submitForm()
    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toMatchObject({
      name: '5,000,000,000',
      quota: 5_000_000_000,
    })
  })

  test('shows the reported site-currency quota without floating-point noise', async () => {
    const original = redemption(1, 13888889)
    apiClient.get = async () => ({ data: { success: true, data: original } })

    await renderDrawer(original, {
      quotaDisplayType: 'CUSTOM',
      usdExchangeRate: 7.2,
    })
    await waitForLoadedForm()

    expect(getControlByLabel('Amount (¥)').value).toBe('200')
  })

  test('allows reducing the face value by one wallet unit in the site currency', async () => {
    const original = redemption(1, 138_888_890)
    const updates: unknown[] = []
    apiClient.get = async () => ({ data: { success: true, data: original } })
    apiClient.put = async (_url, data) => {
      updates.push(data)
      return { data: { success: true, data: original } }
    }
    await renderDrawer(original, {
      quotaDisplayType: 'CUSTOM',
      usdExchangeRate: 7.2,
    })
    await waitForLoadedForm()
    const amount = getControlByLabel('Amount (¥)')
    expect(amount).toHaveValue(2000.000016)
    expect(amount.checkValidity()).toBe(true)
    changeInput(amount, '2000')
    submitForm()
    await waitFor(() => expect(updates).toHaveLength(1))
    expect(updates[0]).toMatchObject({ quota: 138_888_889 })
  })

  test('blocks updates and reports an error when loading rejects', async () => {
    const updates: unknown[] = []
    Reflect.set(console, 'log', () => undefined)
    apiClient.get = async () => {
      throw new Error('network failure')
    }
    apiClient.put = async (_url, data) => {
      updates.push(data)
      return { data: { success: true } }
    }

    await renderDrawer(redemption(1))
    await waitFor(() =>
      expect(document.body).toHaveTextContent('network failure')
    )

    expect(getSaveButton()).toBeDisabled()
    submitForm()
    expect(updates).toEqual([])
  })

  test.each([
    {
      message: 'Redemption code is no longer available',
      expected: 'Redemption code is no longer available',
    },
    { message: undefined, expected: 'Failed to load' },
  ])(
    'blocks updates and reports the server reason or localized fallback: $expected',
    async ({ message, expected }) => {
      apiClient.get = async () => ({
        data: { success: false, message },
      })
      await renderDrawer(redemption(1))
      await waitFor(() => expect(document.body).toHaveTextContent(expected))
      expect(getSaveButton()).toBeDisabled()
    }
  )

  test('keeps the original credit on rename even if display settings refresh', async () => {
    const original = redemption(1)
    const updates: Array<Record<string, unknown>> = []
    apiClient.get = async () => ({ data: { success: true, data: original } })
    apiClient.put = async (_url, data) => {
      expect(data && typeof data === 'object').toBeTruthy()
      updates.push(data as Record<string, unknown>)
      return { data: { success: true, data: original } }
    }

    await renderDrawer(original)
    await waitForLoadedForm()
    expect(getControlByLabel('Amount (USD)').value).toBe('1.000002')

    const config = useSystemConfigStore.getState()
    config.setConfig({
      currency: {
        ...config.config.currency,
        quotaDisplayType: 'CUSTOM',
        customCurrencyExchangeRate: 3,
      },
    })
    changeInput(getControlByLabel('Name'), 'renamed')
    submitForm()
    await waitFor(() => expect(updates).toHaveLength(1))

    expect(updates[0]?.name).toBe('renamed')
    expect(updates[0]?.quota).toBe(500001)
  })

  test('recalculates quota when the quota field changes', async () => {
    const original = redemption(1)
    const updates: Array<Record<string, unknown>> = []
    apiClient.get = async () => ({ data: { success: true, data: original } })
    apiClient.put = async (_url, data) => {
      expect(data && typeof data === 'object').toBeTruthy()
      updates.push(data as Record<string, unknown>)
      return { data: { success: true, data: original } }
    }

    await renderDrawer(original)
    await waitForLoadedForm()
    changeInput(getControlByLabel('Amount (USD)'), '2')
    submitForm()
    await waitFor(() => expect(updates).toHaveLength(1))

    expect(updates[0]?.quota).toBe(1000000)
  })

  test('keeps a non-expiring code unchanged after closing an expiring code', async () => {
    const first = { ...redemption(1), expired_time: 2000000000 }
    const second = redemption(2)
    const detail = deferred<{ data: unknown }>()
    const updates: unknown[] = []
    apiClient.get = (url) =>
      url === '/api/redemption/1'
        ? Promise.resolve({ data: { success: true, data: first } })
        : detail.promise
    apiClient.put = async (_url, data) => {
      updates.push(data)
      return { data: { success: true } }
    }
    await renderDrawer(first)
    await waitForLoadedForm()
    await waitFor(() => expect(screen.getByLabelText('Time')).toBeEnabled())
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' })[0])
    await rerenderDrawer(first, false)
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )
    await rerenderDrawer(second)
    expect(screen.getByRole('button', { name: 'Loading...' })).toBeDisabled()
    detail.resolve({ data: { success: true, data: second } })
    await waitForLoadedForm()
    expect(screen.getByRole('button', { name: 'Never expires' })).toBeVisible()
    expect(screen.getByLabelText('Time')).toBeDisabled()
    fireEvent.click(getSaveButton())
    await waitFor(() =>
      expect(updates).toEqual([
        expect.objectContaining({ id: 2, expired_time: 0 }),
      ])
    )
  })

  test.each(['Never', 'Clear'])(
    'submits a non-expiring code when its date is cleared with %s',
    async (action) => {
      const original = { ...redemption(1), expired_time: 2000000000 }
      const updates: unknown[] = []
      apiClient.get = async () => ({ data: { success: true, data: original } })
      apiClient.put = async (_url, data) => {
        updates.push(data)
        return { data: { success: true } }
      }
      await renderDrawer(original)
      await waitForLoadedForm()
      await waitFor(() => expect(screen.getByLabelText('Time')).toBeEnabled())
      fireEvent.click(screen.getByRole('button', { name: action }))
      expect(
        screen.getByRole('button', { name: 'Never expires' })
      ).toBeVisible()
      expect(screen.getByLabelText('Time')).toBeDisabled()
      fireEvent.click(getSaveButton())
      await waitFor(() =>
        expect(updates).toEqual([
          expect.objectContaining({ id: 1, expired_time: 0 }),
        ])
      )
    }
  )

  test('ignores an older response after switching records', async () => {
    const first = redemption(1, 500001)
    const second = redemption(2, 1000001)
    const firstRequest = deferred<{ data: unknown }>()
    const secondRequest = deferred<{ data: unknown }>()
    const requestedUrls: string[] = []
    const updates: Array<Record<string, unknown>> = []
    apiClient.get = (url) => {
      requestedUrls.push(url)
      if (url === '/api/redemption/1') return firstRequest.promise
      if (url === '/api/redemption/2') return secondRequest.promise
      throw new Error(`Unexpected GET ${url}`)
    }
    apiClient.put = async (_url, data) => {
      expect(data && typeof data === 'object').toBeTruthy()
      updates.push(data as Record<string, unknown>)
      return { data: { success: true, data: second } }
    }

    await renderDrawer(first)
    await rerenderDrawer(second)
    await waitFor(() => expect(requestedUrls).toContain('/api/redemption/2'))
    secondRequest.resolve({ data: { success: true, data: second } })
    await waitForLoadedForm()

    firstRequest.resolve({ data: { success: true, data: first } })
    expect(getControlByLabel('Name').value).toBe('code-2')

    changeInput(getControlByLabel('Name'), 'second')
    submitForm()
    await waitFor(() => expect(updates).toHaveLength(1))

    expect(updates[0]?.id).toBe(2)
    expect(updates[0]?.quota).toBe(1000001)
  })
})

describe('redemption drawer expiry presets', () => {
  // The month preset used the key "1M", which Russian translates as
  // «1 млн» (one million tokens) for the catalog's price unit.
  test('spells the presets out in Russian instead of borrowing the token unit', async () => {
    const original = redemption(1)
    apiClient.get = async () => ({ data: { success: true, data: original } })
    await renderDrawer(original)
    await waitForLoadedForm()

    i18n.addResourceBundle('ru', 'translation', ru.translation)
    try {
      await act(() => i18n.changeLanguage('ru'))
      for (const name of ['Никогда', '1 месяц', '1 неделя', '1 день']) {
        expect(screen.getByRole('button', { name })).toBeVisible()
      }
      expect(screen.queryByRole('button', { name: '1 млн' })).toBeNull()
    } finally {
      i18n.removeResourceBundle('ru', 'translation')
      await act(() => i18n.changeLanguage('en'))
    }
  })
})
