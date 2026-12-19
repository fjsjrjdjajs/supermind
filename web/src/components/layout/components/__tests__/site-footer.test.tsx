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

test('a configured docs link alone does not create a footer', () => {
  useSystemConfigStore.getState().setConfig({
    footerHtml: ' ',
    docsLink: 'https://docs.example.com',
  })

  const { container } = render(<SiteFooter />)

  expect(container).toBeEmptyDOMElement()
})

test('renders only the sanitized administrator footer, without the docs link', () => {
  useSystemConfigStore.getState().setConfig({
    footerHtml: '<b>Supermind</b><script>window.pwned = true</script>',
    docsLink: 'https://docs.example.com',
  })

  const { container } = render(<SiteFooter />)

  expect(screen.getByRole('contentinfo')).toHaveTextContent('Supermind')
  expect(container.querySelector('script')).toBeNull()
  expect(screen.queryByRole('link')).toBeNull()
})
