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
import { describe, expect, test } from 'vitest'

import { Response } from '../response'

describe('Response links', () => {
  test.each([
    ['a markdown link to another site', '[site](https://other.example/page)'],
    [
      'a protocol-relative HTML link',
      '<a href="//other.example/page">site</a>',
    ],
    [
      'an HTML link with a backslash after the slash',
      '<a href="/\\other.example/page">site</a>',
    ],
  ])('opens %s in a new tab without an opener', (_label, source) => {
    render(<Response>{source}</Response>)

    const link = screen.getByRole('link', { name: 'site' })
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'))
  })

  test.each([
    ['a console path', '[usage](/console/usage)'],
    ['a fragment', '[usage](#usage)'],
  ])('keeps %s in the same tab', (_label, source) => {
    render(<Response>{source}</Response>)

    expect(screen.getByRole('link', { name: 'usage' })).not.toHaveAttribute(
      'target'
    )
  })
})
