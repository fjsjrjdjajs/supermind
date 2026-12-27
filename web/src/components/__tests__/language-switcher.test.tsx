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
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance, type BackendModule, type i18n } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { toast } from 'sonner'
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'

import { LanguageSwitcher } from '../language-switcher'

type Translations = Record<string, string>

const LOAD_FAILED =
  'Could not load this language. Reload the page and try again.'
const TRANSLATIONS: Record<string, Translations> = {
  en: { 'Change language': 'Change language' },
  ru: { 'Change language': 'Сменить язык' },
}

beforeAll(() => {
  Object.defineProperty(Element.prototype, 'getAnimations', {
    configurable: true,
    value: () => [],
  })
})

beforeEach(() => {
  useAuthStore.getState().auth.setUser({ id: 7, username: 'root', role: 1 })
})

afterEach(() => {
  useAuthStore.getState().auth.setUser(null)
  vi.restoreAllMocks()
})

// Each language arrives on its own, as the locale chunks do in the app.
async function renderSwitcher(
  loadLanguage: (language: string) => Promise<Translations>
): Promise<i18n> {
  const backend: BackendModule = {
    type: 'backend',
    init: () => undefined,
    // Two parameters: i18next then takes the returned promise.
    read: (language: string, _namespace: string) => loadLanguage(language),
  }
  const instance = createInstance()
  await instance.use(backend).init({
    lng: 'en',
    fallbackLng: false,
    supportedLngs: ['en', 'ru'],
    initAsync: false,
    nsSeparator: false,
  })
  render(
    <I18nextProvider i18n={instance}>
      <LanguageSwitcher />
    </I18nextProvider>
  )
  return instance
}

async function chooseLanguage(label: RegExp) {
  await userEvent.click(screen.getByRole('button', { name: /language|язык/i }))
  await userEvent.click(
    await screen.findByRole('menuitemradio', { name: label })
  )
}

test('a language that loads becomes the interface language and is saved to the account', async () => {
  const save = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const instance = await renderSwitcher(
    async (language) => TRANSLATIONS[language]
  )

  await chooseLanguage(/Русский/)

  expect(
    await screen.findByRole('button', { name: 'Сменить язык' })
  ).toBeInTheDocument()
  await waitFor(() => {
    expect(save).toHaveBeenCalledWith('/api/user/self', { language: 'ru' })
  })
  expect(instance.language).toBe('ru')
})

test('a language whose file fails to load keeps the previous language, says so and is not saved', async () => {
  const save = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const error = vi.spyOn(toast, 'error')
  const instance = await renderSwitcher(async (language) => {
    if (language === 'ru') throw new Error('ChunkLoadError')
    return TRANSLATIONS[language]
  })

  await chooseLanguage(/Русский/)

  await waitFor(() => {
    expect(error).toHaveBeenCalledWith(LOAD_FAILED)
  })
  expect(instance.language).toBe('en')
  expect(
    screen.getByRole('button', { name: 'Change language' })
  ).toBeInTheDocument()
  expect(save).not.toHaveBeenCalled()
})

test('when a second choice lands while the first is still loading, only the second is saved', async () => {
  const save = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  let finishRussian: (translations: Translations) => void = () => undefined
  const instance = await renderSwitcher((language) => {
    if (language !== 'ru') return Promise.resolve(TRANSLATIONS[language])
    return new Promise((resolve) => {
      finishRussian = resolve
    })
  })
  const changeLanguage = vi.spyOn(instance, 'changeLanguage')

  await chooseLanguage(/Русский/)
  await chooseLanguage(/English/)
  await waitFor(() => {
    expect(save).toHaveBeenCalledWith('/api/user/self', { language: 'en' })
  })
  await act(async () => {
    finishRussian(TRANSLATIONS.ru)
    await changeLanguage.mock.results[0].value
  })

  expect(instance.language).toBe('en')
  expect(save).toHaveBeenCalledTimes(1)
})
