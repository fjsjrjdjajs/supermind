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

import { ErrorPage } from '../error-page'

it('sits on the canvas with a mono status code and no panel around it', () => {
  render(
    <ErrorPage status={404} title='Page not found' description='Gone.'>
      <button type='button'>Back</button>
    </ErrorPage>
  )
  const main = screen.getByRole('main')
  expect(main.querySelector('[data-slot="card"]')).toBeNull()
  expect(main.className).not.toMatch(/\bbg-/)
  const code = screen.getByRole('heading', { level: 1, name: '404' })
  expect(code).toHaveClass('font-mono', 'tabular-nums')
  expect(code.parentElement).toHaveClass('text-center')
  // The code ends in a prompt caret that assistive technology skips.
  expect(code).toHaveTextContent('404_')
  expect(
    screen.getByRole('heading', { level: 2, name: 'Page not found' })
  ).toBeVisible()
  const back = screen.getByRole('button', { name: 'Back' })
  expect(back).toBeVisible()
  expect(back.parentElement).toHaveClass('justify-center')
})

it('uses the available, scrollable workspace inside the console', () => {
  render(
    <main>
      <ErrorPage
        embedded
        status={403}
        title='Forbidden'
        description='Denied.'
      />
    </main>
  )
  expect(screen.getAllByRole('main')).toHaveLength(1)
  const page = screen.getByRole('heading', { name: '403' }).closest('section')
  expect(page).toHaveClass('min-h-0', 'overflow-y-auto')
  expect(page).not.toHaveClass('min-h-svh')
})
