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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

import { ThemeProvider } from '@/context/theme-provider'
import { getStatus } from '@/lib/api'

import { AuthLayout } from '../auth-layout'
import { SignIn } from '../sign-in'
import { SignUp } from '../sign-up'

vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getStatus: vi.fn(async () => ({})),
}))

vi.mock('@/hooks/use-system-config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-system-config')>()),
  useSystemConfig: () => ({
    systemName: 'Acme Gateway',
    logo: '/logo.png',
    loading: false,
  }),
}))

it.each([
  ['/sign-in', 'Sign up', '/sign-up'],
  ['/sign-up', 'Sign in', '/sign-in'],
])(
  'ends entry prompts and consent text at the last link on %s',
  async (path, label, href) => {
    const root = createRootRoute()
    const auth = createRoute({ getParentRoute: () => root, id: '(auth)' })
    const router = createRouter({
      routeTree: root.addChildren([
        auth.addChildren([
          createRoute({
            getParentRoute: () => auth,
            path: 'sign-in',
            component: SignIn,
          }),
          createRoute({
            getParentRoute: () => auth,
            path: 'sign-up',
            component: SignUp,
          }),
        ]),
      ]),
      history: createMemoryHistory({ initialEntries: [path] }),
    })
    const client = new QueryClient()
    client.setQueryData(['status'], {
      user_agreement_enabled: true,
      privacy_policy_enabled: true,
    })
    render(
      <QueryClientProvider client={client}>
        <ThemeProvider>
          <RouterProvider router={router} />
        </ThemeProvider>
      </QueryClientProvider>
    )

    const link = await screen.findByRole('link', { name: label })
    expect(link).toHaveAttribute('href', href)
    expect(link.closest('p')?.textContent).toMatch(new RegExp(`\\? ${label}$`))
    const policies = screen.getAllByRole('link', { name: 'Privacy Policy' })
    expect(policies).toHaveLength(2)
    for (const policy of policies) {
      expect(policy).toHaveAttribute('href', '/privacy-policy')
      expect(policy.closest('label, p')).toHaveTextContent(
        /User Agreement and Privacy Policy$/
      )
    }
  }
)

it('keeps credentials in the main landmark and gateway context in a separate desktop column', async () => {
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <AuthLayout>
          <input aria-label='Username' />
        </AuthLayout>
      ),
    }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ThemeProvider>
        <RouterProvider router={router} />
      </ThemeProvider>
    </QueryClientProvider>
  )
  const main = await screen.findByRole('main')
  expect(within(main).getByRole('textbox', { name: 'Username' })).toBeVisible()
  expect(within(main).getByRole('complementary')).toHaveClass(
    'hidden',
    'lg:block'
  )
  expect(screen.getByRole('button', { name: 'Change language' })).toBeVisible()
  // --primary is a fill color (3.6:1 as dark-theme text); small text uses the
  // readable --signal token, whose contrast the theme tests check.
  const eyebrow = within(main).getByText('API gateway')
  expect(eyebrow).toHaveClass('text-signal')
  expect(eyebrow).not.toHaveClass('text-primary')
})

it('holds the form in a plain panel, without an accent edge', async () => {
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <AuthLayout>
          <input aria-label='Username' />
        </AuthLayout>
      ),
    }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ThemeProvider>
        <RouterProvider router={router} />
      </ThemeProvider>
    </QueryClientProvider>
  )
  const field = await screen.findByRole('textbox', { name: 'Username' })
  const panel = field.closest('[data-slot=card]')
  expect(panel).toBeInTheDocument()
  expect(panel).not.toHaveClass('border-t-primary')
  expect(panel).not.toHaveClass('border-t-2')
})

it('names the home link with the gateway name it shows', async () => {
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => <AuthLayout>{null}</AuthLayout>,
    }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ThemeProvider>
        <RouterProvider router={router} />
      </ThemeProvider>
    </QueryClientProvider>
  )
  const home = await screen.findByRole('link', { name: /go to home/i })
  // Speech input users say what they see: the accessible name must contain the visible name.
  expect(home).toHaveTextContent('Acme Gateway')
  expect(home).toHaveAccessibleName('Acme Gateway, go to home')
})

it('shows the gateway pitch as a terminal: a headline with a prompt caret and a request to the API address', async () => {
  vi.mocked(getStatus).mockResolvedValue({
    server_address: 'https://api.example.com/',
  })
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => <AuthLayout>{null}</AuthLayout>,
    }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ThemeProvider>
        <RouterProvider router={router} />
      </ThemeProvider>
    </QueryClientProvider>
  )
  const aside = await screen.findByRole('complementary')
  const headline = within(aside).getByText('One key. Every model.', {
    exact: false,
  })
  expect(headline).toHaveTextContent('One key. Every model._')
  expect(headline.querySelector('[aria-hidden="true"]')).toHaveTextContent('_')
  const example = within(aside).getByRole('figure')
  expect(example).toHaveTextContent('Example request')
  expect(
    await within(example).findByText(
      'https://api.example.com/v1/chat/completions'
    )
  ).toBeVisible()
})
