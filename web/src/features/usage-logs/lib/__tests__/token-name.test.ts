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
import { createInstance } from 'i18next'
import { describe, expect, test } from 'vitest'

import { logTokenName } from '../format'

describe('usage log token name', () => {
  test('labels built-in chat requests in every group without renaming actual API keys', async () => {
    const i18n = createInstance()
    await i18n.init({
      lng: 'ru',
      resources: {
        ru: {
          translation: {
            'Built-in chat': 'Встроенный чат',
            Stop: 'Остановить',
          },
        },
      },
    })
    for (const name of [
      'playground-default',
      'playground-team-a',
      'playground-auto',
    ]) {
      expect(logTokenName({ token_id: 0, token_name: name }, i18n.t)).toBe(
        'Встроенный чат'
      )
      expect(logTokenName({ token_id: 5, token_name: name }, i18n.t)).toBe(name)
    }
    expect(
      logTokenName({ token_id: 0, token_name: 'my-playground-default' }, i18n.t)
    ).toBe('my-playground-default')
    expect(logTokenName({ token_id: 0, token_name: 'Stop' }, i18n.t)).toBe(
      'Stop'
    )
    expect(
      logTokenName(
        {
          token_id: 0,
          token_name: 'playground-default',
          other: JSON.stringify({ request_path: '/v1/chat/completions' }),
        },
        i18n.t
      )
    ).toBe('playground-default')
  })

  test('translates the name the gateway wrote when the log has no token', async () => {
    const i18n = createInstance()
    await i18n.init({
      lng: 'ru',
      resources: { ru: { translation: { 'Model test': 'Тест модели' } } },
    })

    expect(
      logTokenName({ token_id: 0, token_name: 'Model test' }, i18n.t)
    ).toBe('Тест модели')
  })

  test('keeps the name of a real token as written when it equals a translation key', async () => {
    const i18n = createInstance()
    await i18n.init({
      lng: 'ru',
      resources: { ru: { translation: { 'Model test': 'Тест модели' } } },
    })

    expect(
      logTokenName({ token_id: 7, token_name: 'Model test' }, i18n.t)
    ).toBe('Model test')
  })
})
