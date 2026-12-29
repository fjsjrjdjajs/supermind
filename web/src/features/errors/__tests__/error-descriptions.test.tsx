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
import { render, screen } from '@testing-library/react'
import i18n from 'i18next'
import type { ComponentType } from 'react'
import { I18nextProvider } from 'react-i18next'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'

import ru from '@/i18n/locales/ru.json'

import { ForbiddenError } from '../forbidden'
import { NotFoundError } from '../not-found-error'
import { UnauthorisedError } from '../unauthorized-error'

vi.mock('@tanstack/react-router', () => ({
  Link: 'a',
  useCanGoBack: () => false,
  useRouter: () => ({ history: { back: vi.fn() } }),
}))

beforeAll(async () => {
  i18n.addResourceBundle('ru', 'translation', ru.translation)
  await i18n.changeLanguage('ru')
})

afterAll(async () => {
  i18n.removeResourceBundle('ru', 'translation')
  await i18n.changeLanguage('en')
})

// Each description is one translatable sentence. Gluing two fragments let
// a translation disagree with itself: "страница ... был удалён".
test.each([
  [NotFoundError, 'Похоже, такой страницы нет или она была удалена.'],
  [
    UnauthorisedError,
    'Войдите с подходящими учётными данными, чтобы получить доступ к этому ресурсу.',
  ],
  [ForbiddenError, 'У вас нет прав на просмотр этого ресурса.'],
] as [ComponentType, string][])(
  '%o describes the error in one sentence',
  (Page, text) => {
    render(
      <I18nextProvider i18n={i18n}>
        <Page />
      </I18nextProvider>
    )
    expect(screen.getByText(text)).toBeInTheDocument()
  }
)
