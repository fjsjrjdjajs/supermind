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
import { afterEach, expect, test } from 'vitest'

import { useSystemConfigStore } from '@/stores/system-config-store'

import { SiteFooter } from '../site-footer'

afterEach(() => {
  useSystemConfigStore
    .getState()
    .setConfig({ footerHtml: undefined, docsLink: undefined })
})

test('renders nothing until the footer or docs link is configured', () => {
  useSystemConfigStore.getState().setConfig({ footerHtml: ' ', docsLink: '' })

  const { container } = render(<SiteFooter />)

  expect(container).toBeEmptyDOMElement()
})

test('renders the sanitized footer and the docs link', () => {
  useSystemConfigStore.getState().setConfig({
    footerHtml: '<b>Supermind</b><script>window.pwned = true</script>',
    docsLink: 'https://docs.example.com',
  })

  const { container } = render(<SiteFooter />)

  expect(screen.getByRole('contentinfo')).toHaveTextContent('Supermind')
  expect(container.querySelector('script')).toBeNull()
  const link = screen.getByRole('link', { name: 'Docs' })
  expect(link).toHaveAttribute('href', 'https://docs.example.com')
  expect(link).toHaveAttribute('target', '_blank')
  expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  expect(link).toHaveClass('text-signal', 'focus-ring')
  expect(link).not.toHaveClass('lowercase')
})
