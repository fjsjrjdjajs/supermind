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
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'

import { LongText } from '../long-text'

test.each([1, 2] as const)(
  'only clipped text opens the full value (%i lines)',
  async (lines) => {
    const user = userEvent.setup()
    const long = 'Very long plan name that ends with a distinct version 1234'
    const dimension = lines === 1 ? 'scrollWidth' : 'scrollHeight'
    vi.spyOn(HTMLElement.prototype, dimension, 'get').mockImplementation(
      function (this: HTMLElement) {
        return this.textContent === long ? 300 : 0
      }
    )
    const { rerender } = render(<LongText lines={lines}>{long}</LongText>)
    const trigger = screen.getByRole('button', { name: long })
    await user.click(trigger)
    expect(
      within(await screen.findByRole('dialog')).getByText(long)
    ).toBeVisible()
    await user.keyboard('{Escape}')
    rerender(<LongText lines={lines}>Short</LongText>)
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getByText('Short')).toBeVisible()
  }
)
