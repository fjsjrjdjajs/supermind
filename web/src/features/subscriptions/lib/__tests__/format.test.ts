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
import i18next from 'i18next'
import { expect, test } from 'vitest'

import { formatDuration, formatResetPeriod } from '../format'

test('custom plan validity includes remaining minutes', () => {
  expect(
    formatDuration({ duration_unit: 'custom', custom_seconds: 5400 }, 'en')
  ).toBe('1 hour 30 minutes')
})

test('custom quota reset retains seconds even with empty intermediate units', () => {
  expect(
    formatResetPeriod(
      { quota_reset_period: 'custom', quota_reset_custom_seconds: 86402 },
      i18next.t,
      'ru'
    )
  ).toBe('1 день 2 секунды')
})
