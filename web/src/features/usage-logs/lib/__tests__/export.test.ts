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

import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import type { UsageLog } from '../../data/schema'
import { getLogCsvHeader, getLogCsvRow, toCsvLine } from '../export'

const consumeLog: UsageLog = {
  id: 1,
  user_id: 7,
  created_at: new Date(2026, 9, 12, 8, 30, 5).getTime() / 1000,
  type: 2,
  content: '',
  username: 'alice',
  token_name: 'prod',
  model_name: 'gpt-4o-mini',
  quota: 250000,
  prompt_tokens: 2008,
  completion_tokens: 16,
  use_time: 3,
  is_stream: true,
  channel: 162,
  channel_name: 'azure',
  token_id: 5,
  group: 'default',
  ip: '203.0.113.9',
  other: JSON.stringify({
    cache_tokens: 1906,
    cache_creation_tokens_5m: 10,
    cache_creation_tokens_1h: 5,
  }),
  request_id: 'req-1',
  upstream_request_id: '',
}

async function russianTranslator() {
  const i18n = createInstance()
  await i18n.init({
    lng: 'ru',
    resources: {
      ru: {
        translation: {
          Time: 'Время',
          User: 'Пользователь',
          Channel: 'Канал',
          Source: 'Источник',
          'Built-in chat': 'Встроенный чат',
          Consume: 'Расход',
          'Top-up': 'Пополнение',
          Yes: 'Да',
          'Recharged {{amount}}': 'Пополнение на {{amount}}',
        },
      },
    },
  })
  return i18n.t
}

describe('usage log CSV export', () => {
  test('names the chat source in both exports without changing the actual key with the same name', async () => {
    const t = await russianTranslator()
    const item = { ...consumeLog, token_name: 'playground-default' }
    for (const admin of [false, true]) {
      const sourceIndex = getLogCsvHeader(admin, t).indexOf('Источник')
      expect(
        getLogCsvRow({ ...item, token_id: 0 }, admin, t)[sourceIndex]
      ).toBe('Встроенный чат')
      expect(getLogCsvRow(item, admin, t)[sourceIndex]).toBe(
        'playground-default'
      )
    }
  })

  test('header in the user view has no user or channel column', async () => {
    const t = await russianTranslator()

    const header = getLogCsvHeader(false, t)

    expect(header[0]).toBe('Время')
    expect(header).not.toContain('Пользователь')
    expect(header).not.toContain('Канал')
  })

  test('administrator row shows the user and channel next to the matching header', async () => {
    const t = await russianTranslator()

    const header = getLogCsvHeader(true, t)
    const row = getLogCsvRow(consumeLog, true, t)

    expect(row).toHaveLength(header.length)
    expect(row[header.indexOf('Пользователь')]).toBe('alice')
    expect(row[header.indexOf('Канал')]).toBe('#162 azure')
  })

  test('consume log row matches the log table values', async () => {
    const t = await russianTranslator()

    expect(getLogCsvRow(consumeLog, false, t)).toEqual([
      '2026-10-12 08:30:05',
      'Расход',
      'prod',
      'default',
      'gpt-4o-mini',
      'Да',
      '2008',
      '16',
      '1906',
      '15',
      '$0.5',
      '3s',
      '203.0.113.9',
      'req-1',
      '',
    ])
  })

  test('cache write cell counts OpenAI 12-hour writes once as part of the total', async () => {
    const t = await russianTranslator()
    const header = getLogCsvHeader(false, t)

    const row = getLogCsvRow(
      {
        ...consumeLog,
        other: JSON.stringify({
          cache_tokens: 1906,
          cache_creation_tokens: 1500,
          cache_creation_tokens_12h: 1000,
        }),
      },
      false,
      t
    )

    expect(row[header.indexOf('Cache Write')]).toBe('1500')
  })

  test('top-up log row leaves usage cells empty and shows the translated content', async () => {
    const t = await russianTranslator()
    const topup: UsageLog = {
      ...consumeLog,
      type: 1,
      content: 'Recharged $5',
      other: JSON.stringify({
        content_parts: [
          { key: 'Recharged {{amount}}', params: { amount: '$5' } },
        ],
      }),
    }

    const row = getLogCsvRow(topup, false, t)

    expect(row.slice(1, 2)).toEqual(['Пополнение'])
    expect(row.slice(5, 12)).toEqual(['', '', '', '', '', '', ''])
    expect(row.at(-1)).toBe('Пополнение на $5')
  })

  test('an amount the server sent as a raw quota follows the display currency', async () => {
    const t = await russianTranslator()
    const previousConfig = useSystemConfigStore.getState().config
    useSystemConfigStore.getState().setConfig({
      currency: {
        ...DEFAULT_CURRENCY_CONFIG,
        quotaDisplayType: 'CUSTOM',
        customCurrencySymbol: '¥',
        customCurrencyExchangeRate: 7,
      },
    })
    try {
      const topup: UsageLog = {
        ...consumeLog,
        type: 1,
        content: 'Recharged ＄50.000000',
        other: JSON.stringify({
          content_parts: [
            {
              key: 'Recharged {{amount}}',
              params: { amount: '＄50.000000' },
              quotas: { amount: 25000000 },
            },
          ],
        }),
      }

      const row = getLogCsvRow(topup, false, t)

      expect(row.at(-1)).toBe('Пополнение на ¥ 350')
    } finally {
      useSystemConfigStore.getState().setConfig(previousConfig)
    }
  })

  test('cells are quoted and text that starts a formula stays text', () => {
    expect(
      toCsvLine(['=HYPERLINK("x")', '-12.5', '+cmd', 'a"b', 'two\nlines'])
    ).toBe(`"'=HYPERLINK(""x"")","-12.5","'+cmd","a""b","two\nlines"\r\n`)
  })
})
