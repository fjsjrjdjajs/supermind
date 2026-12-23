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
import { afterEach, expect, it } from 'vitest'

import { DASHBOARD_CHART_PREFERENCES_STORAGE_KEY } from '../../constants'
import { getSavedChartPreferences, saveChartPreferences } from '../filters'

afterEach(() => localStorage.clear())

function savePreferences(defaultTimeRangeDays: number): void {
  localStorage.setItem(
    DASHBOARD_CHART_PREFERENCES_STORAGE_KEY,
    JSON.stringify({
      consumptionDistributionChart: 'area',
      modelAnalyticsChart: 'top',
      defaultTimeRangeDays,
      defaultTimeGranularity: 'week',
    })
  )
}

it('opens a default range saved as 29 days on the 30-day period', () => {
  savePreferences(29)

  expect(getSavedChartPreferences().defaultTimeRangeDays).toBe(30)
})

it('keeps a saved default range that the analytics still offer', () => {
  savePreferences(14)

  expect(getSavedChartPreferences().defaultTimeRangeDays).toBe(14)
})

it('opens an unknown saved range on the default period', () => {
  savePreferences(45)

  expect(getSavedChartPreferences().defaultTimeRangeDays).toBe(1)
})

it.each([true, false])(
  'ignores the removed autoCompareModels flag (%s) while preserving chart preferences',
  (autoCompareModels) => {
    const preferences = {
      consumptionDistributionChart: 'area',
      modelAnalyticsChart: 'top',
      defaultTimeRangeDays: 14,
      defaultTimeGranularity: 'week',
    }
    localStorage.setItem(
      DASHBOARD_CHART_PREFERENCES_STORAGE_KEY,
      JSON.stringify({ ...preferences, autoCompareModels })
    )
    const saved = getSavedChartPreferences()
    expect(saved).toEqual(preferences)
    saveChartPreferences(saved)
    expect(
      JSON.parse(
        localStorage.getItem(DASHBOARD_CHART_PREFERENCES_STORAGE_KEY) ?? '{}'
      )
    ).toEqual(preferences)
  }
)
