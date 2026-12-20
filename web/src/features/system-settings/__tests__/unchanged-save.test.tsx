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
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState, type ReactNode } from 'react'
import { Toaster, toast } from 'sonner'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'
import { parseSidebarModulesAdmin } from '@/lib/sidebar-modules'

import { SettingsPageProvider } from '../components/settings-page-context'
import { FAQSection } from '../content/faq-section'
import { WorkerSettingsSection } from '../integrations/worker-settings-section'
import { NoticeSection } from '../maintenance/notice-section'
import { SidebarModulesSection } from '../maintenance/sidebar-modules-section'
import { SSRFSection } from '../request-limits/ssrf-section'
import { TokenLimitSection } from '../request-limits/token-limit-section'

const ssrfDefaults = {
  'fetch_setting.enable_ssrf_protection': true,
  'fetch_setting.allow_private_ip': false,
  'fetch_setting.domain_filter_mode': false,
  'fetch_setting.ip_filter_mode': false,
  'fetch_setting.domain_list': [],
  'fetch_setting.ip_list': [],
  'fetch_setting.allowed_ports': ['80', '443', '8000-9000'],
  'fetch_setting.apply_ip_filter_for_domain': false,
}

let put: ReturnType<typeof vi.spyOn>

function Page(props: { children: ReactNode }) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  return (
    <>
      <div ref={setContainer} />
      <SettingsPageProvider actionsContainer={container}>
        {props.children}
      </SettingsPageProvider>
      <Toaster />
    </>
  )
}

async function renderSection(section: ReactNode) {
  const router = createRouter({
    routeTree: createRootRoute({ component: () => <Page>{section}</Page> }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  await router.load()
  return router
}

beforeEach(() => {
  put = vi.spyOn(api, 'put').mockResolvedValue({ data: { success: true } })
})

afterEach(() => {
  cleanup()
  toast.dismiss()
  vi.restoreAllMocks()
})

test.each([
  [
    'notice',
    <NoticeSection key='notice' defaultValue='Hello' />,
    'Save notice',
  ],
  [
    'worker without a URL',
    <WorkerSettingsSection
      key='worker'
      defaultValues={{
        WorkerUrl: '',
        WorkerValidKey: '',
        WorkerAllowHttpImageRequestEnabled: false,
      }}
    />,
    'Save Worker settings',
  ],
  [
    'token limit',
    <TokenLimitSection
      key='tokens'
      defaultValues={{ 'token_setting.max_user_tokens': 1000 }}
    />,
    'Save token limits',
  ],
  [
    'SSRF with port ranges',
    <SSRFSection key='ssrf' defaultValues={ssrfDefaults} />,
    'Save SSRF settings',
  ],
])(
  'saving unchanged %s settings writes nothing and says so',
  async (_name, section, save) => {
    await renderSection(section)

    await userEvent.click(await screen.findByRole('button', { name: save }))

    expect(await screen.findByText('No changes to save')).toBeVisible()
    expect(put).not.toHaveBeenCalled()
  }
)

test('a second notice edit can clear the text submitted by the first save', async () => {
  let release!: () => void
  const saving = new Promise<void>((resolve) => (release = resolve))
  put.mockImplementationOnce(async () => {
    await saving
    return { data: { success: true } }
  })
  const client = new QueryClient()
  const view = (text: string) => (
    <QueryClientProvider client={client}>
      <Page>
        <NoticeSection defaultValue={text} />
      </Page>
    </QueryClientProvider>
  )
  const { rerender } = render(view(''))
  const input = screen.getByRole('textbox', { name: 'Announcement content' })
  fireEvent.change(input, { target: { value: 'posted' } })
  await userEvent.click(screen.getByRole('button', { name: 'Save notice' }))
  expect(put).toHaveBeenCalledOnce()
  fireEvent.change(input, { target: { value: '' } })
  rerender(view('posted'))
  release()
  await screen.findByText('Setting updated successfully')
  expect(input).toHaveValue('')
  await userEvent.click(screen.getByRole('button', { name: 'Save notice' }))
  expect(put).toHaveBeenCalledTimes(2)
  expect(put).toHaveBeenLastCalledWith('/api/option/', {
    key: 'Notice',
    value: '',
  })
})

test.each([true, false])(
  'a sidebar draft survives an unrelated refresh and a save (updated props: %s)',
  async (hasFreshConfig) => {
    const client = new QueryClient()
    const initial = parseSidebarModulesAdmin({
      custom: { enabled: true, extra: false },
    })
    const view = (config: typeof initial) => (
      <QueryClientProvider client={client}>
        <Page>
          <SidebarModulesSection config={config} />
        </Page>
      </QueryClientProvider>
    )
    const { rerender } = render(view(initial))
    const rankings = screen.getByRole('switch', { name: 'Rankings' })
    const wallet = screen.getByRole('switch', { name: 'Wallet' })
    await userEvent.click(rankings)
    rerender(view(structuredClone(initial)))
    expect(rankings).not.toBeChecked()
    let release!: () => void
    const saving = new Promise<void>((resolve) => (release = resolve))
    put.mockImplementationOnce(async () => {
      await saving
      return { data: { success: true } }
    })
    const save = () =>
      userEvent.click(
        screen.getByRole('button', { name: 'Save sidebar modules' })
      )
    await save()
    expect(put).toHaveBeenCalledOnce()
    const submitted = structuredClone(initial)
    submitted.console.rankings = false
    expect(put).toHaveBeenCalledWith('/api/option/', {
      key: 'SidebarModulesAdmin',
      value: JSON.stringify(submitted),
    })
    await userEvent.click(rankings)
    if (hasFreshConfig) {
      await userEvent.click(wallet)
      rerender(view(submitted))
    }
    release()
    await screen.findByText('Setting updated successfully')
    expect(rankings).toBeChecked()
    expect(wallet.getAttribute('aria-checked')).toBe(String(!hasFreshConfig))
    await save()
    const expected = structuredClone(initial)
    expected.personal.topup = !hasFreshConfig
    expect(put).toHaveBeenLastCalledWith('/api/option/', {
      key: 'SidebarModulesAdmin',
      value: JSON.stringify(expected),
    })
    expect(put).toHaveBeenCalledTimes(2)
  }
)

test('allowed ports keep ranges and are sent as the strings the server stores', async () => {
  await renderSection(<SSRFSection defaultValues={ssrfDefaults} />)
  const ports = await screen.findByRole('textbox', { name: 'Allowed Ports' })

  fireEvent.change(ports, { target: { value: '80, 8000-9000' } })
  await userEvent.click(
    screen.getByRole('button', { name: 'Save SSRF settings' })
  )

  expect(await screen.findByText('Setting updated successfully')).toBeVisible()
  expect(put).toHaveBeenCalledWith('/api/option/', {
    key: 'fetch_setting.allowed_ports',
    value: '["80","8000-9000"]',
  })
})

test('an invalid port is shown under the field and not saved', async () => {
  await renderSection(<SSRFSection defaultValues={ssrfDefaults} />)
  const ports = await screen.findByRole('textbox', { name: 'Allowed Ports' })

  fireEvent.change(ports, { target: { value: '80, 9000-8000' } })
  await userEvent.click(
    screen.getByRole('button', { name: 'Save SSRF settings' })
  )

  expect(
    await screen.findByText(
      'Enter ports or ranges from 1 to 65535, such as 80,443,8000-9000'
    )
  ).toBeVisible()
  expect(put).not.toHaveBeenCalled()
})

test('leaving with a staged FAQ entry asks before the edit is lost', async () => {
  const router = await renderSection(<FAQSection enabled data='[]' />)

  await userEvent.click(await screen.findByRole('button', { name: 'Add FAQ' }))
  const dialog = await screen.findByRole('dialog')
  fireEvent.change(within(dialog).getByRole('textbox', { name: 'Question' }), {
    target: { value: 'Staged question' },
  })
  fireEvent.change(within(dialog).getByRole('textbox', { name: 'Answer' }), {
    target: { value: 'Staged answer' },
  })
  await userEvent.click(within(dialog).getByRole('button', { name: 'Add' }))
  expect(await screen.findByText('Staged question')).toBeVisible()

  router.history.push('/elsewhere')

  expect(await screen.findByRole('alertdialog')).toBeVisible()
  expect(router.state.location.pathname).toBe('/')
  expect(put).not.toHaveBeenCalled()
})

test('a FAQ entry made only of spaces is refused in the dialog', async () => {
  await renderSection(<FAQSection enabled data='[]' />)

  await userEvent.click(await screen.findByRole('button', { name: 'Add FAQ' }))
  const dialog = await screen.findByRole('dialog')
  fireEvent.change(within(dialog).getByRole('textbox', { name: 'Question' }), {
    target: { value: '   ' },
  })
  fireEvent.change(within(dialog).getByRole('textbox', { name: 'Answer' }), {
    target: { value: 'An answer' },
  })
  await userEvent.click(within(dialog).getByRole('button', { name: 'Add' }))

  expect(await within(dialog).findByText('Question is required')).toBeVisible()
  expect(screen.getByRole('dialog')).toBeVisible()
})
