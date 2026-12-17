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

import { formatGroupDetail } from '../group-detail'

describe('model group selector group detail', () => {
  test('translates the backend description key and the auto ratio when the language is Russian', async () => {
    const i18n = createInstance()
    await i18n.init({
      lng: 'ru',
      resources: {
        ru: {
          translation: {
            'User group': 'Группа пользователей',
            Auto: 'Авто',
            'Ratio: {{value}}': 'Коэффициент: {{value}}',
          },
        },
      },
    })

    expect(
      formatGroupDetail({ desc: 'User group', ratio: 'auto' }, i18n.t)
    ).toBe('Группа пользователей · Коэффициент: Авто')
  })

  test('keeps an administrator description and a numeric ratio as written', async () => {
    const i18n = createInstance()
    await i18n.init({ lng: 'en', resources: { en: { translation: {} } } })

    expect(
      formatGroupDetail({ desc: 'Dedicated VIP line', ratio: 1.5 }, i18n.t)
    ).toBe('Dedicated VIP line · Ratio: 1.5')
    expect(formatGroupDetail({ description: 'No ratio' }, i18n.t)).toBe(
      'No ratio'
    )
    expect(formatGroupDetail({ desc: 'Trial', ratio: 0 }, i18n.t)).toBe(
      'Trial · Ratio: 0'
    )
    expect(formatGroupDetail({ ratio: 0 }, i18n.t)).toBe('Ratio: 0')
    expect(
      formatGroupDetail({ value: 'default', desc: 'default', ratio: 0 }, i18n.t)
    ).toBe('Ratio: 0')
    expect(formatGroupDetail({ ratio: 'auto' }, i18n.t)).toBe('Ratio: Auto')
    expect(formatGroupDetail({ desc: 'Private', ratio: '' }, i18n.t)).toBe(
      'Private'
    )
  })
})
