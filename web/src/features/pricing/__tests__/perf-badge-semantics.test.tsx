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
import { expect, it } from 'vitest'

import { ModelPerfBadge } from '../components/model-perf-badge'

// A dd may only hold the definition; overriding its role breaks the list.
it('keeps the success-rate chart inside a plain definition of the metrics list', () => {
  render(
    <ModelPerfBadge
      perf={{
        avg_latency_ms: 0,
        avg_tps: 0,
        success_rate: 0,
        recent_success_series: [{ ts: 1, success_rate: 0 }],
      }}
    />
  )

  const chart = screen.getByRole('img', {
    name: 'Success rate',
  })
  const definition = chart.closest('dd')
  expect(definition).not.toBeNull()
  expect(definition).not.toHaveAttribute('role')
})
