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
import { flexRender, type CellContext } from '@tanstack/react-table'
import { render, renderHook, screen } from '@testing-library/react'
import { expect, test } from 'vitest'

import { useSubscriptionsColumns } from '../components/subscriptions-columns'
import type { PlanRecord } from '../types'

test('legacy plan names and descriptions stay within one and two lines in the table', () => {
  const { result } = renderHook(() => useSubscriptionsColumns())
  const column = result.current.find((item) => item.id === 'title')
  const title = 'Тариф'.repeat(20)
  const subtitle = 'Описание'.repeat(30)
  const record = { plan: { id: 1, title, subtitle } } as PlanRecord
  const context = { row: { original: record } } as CellContext<
    PlanRecord,
    unknown
  >

  render(<>{flexRender(column?.cell, context)}</>)

  expect(screen.getByText(title)).toHaveClass('truncate')
  expect(screen.getByText(subtitle)).toHaveClass(
    'line-clamp-2',
    'wrap-anywhere'
  )
})

test('the plan price uses the success text color that is readable in both themes', () => {
  const { result } = renderHook(() => useSubscriptionsColumns())
  const price = result.current.find((column) => column.id === 'price')
  const record = { plan: { id: 1, price_amount: 9.99 } } as PlanRecord
  const context = { row: { original: record } } as CellContext<
    PlanRecord,
    unknown
  >

  render(<>{flexRender(price?.cell, context)}</>)

  // text-emerald-600 measured 3.65:1 on white; the theme tests keep --success
  // at 4.5:1 or more on cards and the page in both themes.
  expect(screen.getByText('$9.99')).toHaveClass('text-success')
})
