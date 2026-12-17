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
import { expect, it } from 'vitest'

import en from '@/i18n/locales/en.json'
import ru from '@/i18n/locales/ru.json'

import { getGroupOptions } from '../group-options'

it('shows a retired main group without making it an available choice', async () => {
  const i18n = createInstance()
  await i18n.init({ lng: 'en', resources: { en } })
  expect(getGroupOptions(['vip'], i18n.t, 'default')).toContainEqual({
    value: 'default',
    label: 'Main group (Unavailable)',
    disabled: true,
  })
})

it.each(['en', 'ru'])(
  'distinguishes real group names from the main and inherited labels in %s',
  async (lng) => {
    const i18n = createInstance()
    await i18n.init({ lng, resources: { en, ru } })
    const main = i18n.t('Main group')
    const inherited = i18n.t('Same as account')
    const names = ['default', main, inherited, 'default-team']
    const options = getGroupOptions(names, i18n.t)

    expect(options.map((option) => option.value)).toEqual(names)
    expect(options.map((option) => option.label)).toEqual([
      main,
      i18n.t('{{group}} (custom)', { group: main }),
      i18n.t('{{group}} (custom)', { group: inherited }),
      'default-team',
    ])
  }
)
