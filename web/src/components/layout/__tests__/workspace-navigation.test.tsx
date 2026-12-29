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
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'

import { SkipToMain } from '@/components/skip-to-main'
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from '@/components/ui/sidebar'

import { SectionPageLayout } from '../components/section-page-layout'

test('the skip link focuses the workspace without triggering a navigation', async () => {
  const user = userEvent.setup()
  render(
    <>
      <SkipToMain />
      <SidebarInset>
        <SectionPageLayout>
          <SectionPageLayout.Title>Usage Logs</SectionPageLayout.Title>
        </SectionPageLayout>
      </SidebarInset>
    </>
  )
  const main = screen.getByRole('main')
  expect(main.id).toBe('content')
  const link = screen.getByRole('link')
  expect(link).toHaveAttribute('href', `#${main.id}`)
  expect(main).toHaveAttribute('tabindex', '-1')
  const location = window.location.href
  await user.tab()
  expect(link).toHaveFocus()
  await user.keyboard('{Enter}')
  expect(main).toHaveFocus()
  expect(window.location.href).toBe(location)
  expect(
    screen.getByRole('heading', { name: 'Usage Logs', level: 1 })
  ).toBeVisible()
})

test('allows the whole table page to scroll when landscape controls would fill the screen', () => {
  render(
    <SectionPageLayout fixedContent>
      <SectionPageLayout.Title>Users</SectionPageLayout.Title>
      <SectionPageLayout.Content>Rows</SectionPageLayout.Content>
    </SectionPageLayout>
  )
  const content = screen.getByText('Rows')
  expect(content).toHaveClass('short-table-page:flex-none')
  expect(content.parentElement).toHaveClass('short-table-page:overflow-y-auto')
})

test('a badge beside the page title is not part of the page heading', () => {
  render(
    <SectionPageLayout>
      <SectionPageLayout.Title>Channels</SectionPageLayout.Title>
      <SectionPageLayout.TitleMeta>
        <span>Max Retries: 0</span>
      </SectionPageLayout.TitleMeta>
    </SectionPageLayout>
  )
  // The heading names the page exactly as its sidebar entry does.
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Channels')
  expect(screen.getByText('Max Retries: 0')).toBeVisible()
})

test('the sidebar toggle reports the current state when operated by keyboard', async () => {
  render(
    <SidebarProvider>
      <SidebarTrigger />
    </SidebarProvider>
  )
  const toggle = screen.getByRole('button', { name: 'Toggle Sidebar' })
  expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await userEvent.tab()
  await userEvent.keyboard('{Enter}')
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
})

test('Ctrl+B toggles the sidebar on a Cyrillic keyboard layout too', async () => {
  render(
    <SidebarProvider>
      <SidebarTrigger />
    </SidebarProvider>
  )
  const toggle = screen.getByRole('button', { name: 'Toggle Sidebar' })

  await userEvent.keyboard('{Control>}b{/Control}')
  expect(toggle).toHaveAttribute('aria-expanded', 'false')

  fireEvent.keyDown(window, { key: 'и', code: 'KeyB', ctrlKey: true })
  expect(toggle).toHaveAttribute('aria-expanded', 'true')
})
