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
import { expect, test } from 'vitest'

import { centeredColumnClassName } from '../centered-columns'

test('centres headers and cells of data columns', () => {
  expect(centeredColumnClassName('name', 'header')).toContain('text-center')
  expect(centeredColumnClassName('name', 'cell')).toContain('text-center')
  expect(centeredColumnClassName('actions', 'cell')).toContain('text-center')
})

test('leaves the selection checkbox column at its edge', () => {
  expect(centeredColumnClassName('select', 'header')).toBeUndefined()
  expect(centeredColumnClassName('select', 'cell')).toBeUndefined()
})
