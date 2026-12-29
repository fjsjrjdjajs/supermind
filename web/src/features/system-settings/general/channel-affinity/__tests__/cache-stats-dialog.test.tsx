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
import { act, cleanup, render, screen } from '@testing-library/react'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { afterEach, expect, it, vi } from 'vitest'

import en from '@/i18n/locales/en.json'
import ru from '@/i18n/locales/ru.json'

import { getAffinityUsageCache } from '../api'
import { CacheStatsDialog } from '../cache-stats-dialog'

vi.mock('../api', () => ({ getAffinityUsageCache: vi.fn() }))

afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})

async function showCacheStats(data: Record<string, number>) {
  const i18n = createInstance()
  await i18n.init({
    lng: 'ru',
    fallbackLng: false,
    resources: { en, ru, invalid_locale: en },
  })
  vi.mocked(getAffinityUsageCache).mockResolvedValue({ success: true, data })
  render(
    <I18nextProvider i18n={i18n}>
      <CacheStatsDialog
        open
        target={{
          rule_name: 'chat ',
          using_group: 'default',
          key_fp: 'abcd1234',
          key_hint: '',
        }}
        onOpenChange={vi.fn()}
      />
    </I18nextProvider>
  )
  return i18n
}

it('keeps the time intact when wrapping the last observation on a narrow screen', async () => {
  await showCacheStats({
    last_seen_at: new Date(2026, 1, 4, 13, 15, 45).getTime() / 1000,
  })
  expect(await screen.findByText('2026-02-04 13:15:45')).toHaveClass(
    'wrap-anywhere'
  )
})

it('translates cache figures and retains their precision when the language changes', async () => {
  const i18n = await showCacheStats({
    hit: 1,
    total: 4,
    prompt_tokens: 12345,
    cached_tokens: 2000,
    completion_tokens: 655,
    total_tokens: 13000,
  })
  expect(await screen.findByText('Входные токены')).toBeVisible()
  expect(screen.getByText('Кэшированные токены')).toBeVisible()
  expect(screen.getByText('Выходные токены')).toBeVisible()
  expect(screen.getByText('Всего токенов')).toBeVisible()
  expect(screen.getByText('12 345')).toBeVisible()
  expect(screen.getByText('1/4 (25,00 %)')).toBeVisible()
  for (const language of ['en', 'invalid_locale']) {
    await act(() => i18n.changeLanguage(language))
    expect(i18n.resolvedLanguage).toBe(language)
    expect(await screen.findByText('Input tokens')).toBeVisible()
    expect(screen.getByText('12,345')).toBeVisible()
    expect(screen.getByText('1/4 (25.00%)')).toBeVisible()
  }
})
