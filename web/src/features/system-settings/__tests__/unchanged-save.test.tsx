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
  createBrowserHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState, type ReactNode } from 'react'
import { Toaster, toast } from 'sonner'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { PHONE_LAYOUT_QUERY } from '@/hooks/use-mobile'
import { api } from '@/lib/api'
import { parseSidebarModulesAdmin } from '@/lib/sidebar-modules'

import { SettingsPageProvider } from '../components/settings-page-context'
import { FAQSection } from '../content/faq-section'
import { MonitoringSettingsSection } from '../integrations/monitoring-settings-section'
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
let history: ReturnType<typeof createBrowserHistory>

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
  const root = createRootRoute()
  const current = createRoute({
    getParentRoute: () => root,
    path: '/',
    component: () => <Page>{section}</Page>,
  })
  const sidebar = createRoute({
    getParentRoute: () => root,
    path: '/system-settings/site/sidebar-modules',
    component: () => (
      <Page>
        <SidebarModulesSection config={parseSidebarModulesAdmin({})} />
      </Page>
    ),
  })
  const router = createRouter({
    routeTree: root.addChildren([current, sidebar]),
    history,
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
  window.history.replaceState(null, '', '/')
  history = createBrowserHistory()
  put = vi.spyOn(api, 'put').mockResolvedValue({ data: { success: true } })
})

afterEach(() => {
  cleanup()
  history.destroy()
  toast.dismiss()
  vi.restoreAllMocks()
})

test.each([
  ['notice', <NoticeSection key='notice' defaultValue='Hello' />],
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
  ],
  [
    'token limit',
    <TokenLimitSection
      key='tokens'
      defaultValues={{ 'token_setting.max_user_tokens': 1000 }}
    />,
  ],
  [
    'SSRF with port ranges',
    <SSRFSection key='ssrf' defaultValues={ssrfDefaults} />,
  ],
])(
  'saving unchanged %s settings writes nothing and says so',
  async (_name, section) => {
    await renderSection(section)

    await userEvent.click(await screen.findByRole('button', { name: 'Save' }))

    expect(await screen.findByText('No changes to save')).toBeVisible()
    expect(put).not.toHaveBeenCalled()
  }
)

test.each([false, true])(
  'leaving an edited notice can be cancelled or confirmed (failed save: %s)',
  async (failedSave) => {
    const router = await renderSection(<NoticeSection defaultValue='Hello' />)
    const input = await screen.findByRole('textbox', {
      name: 'Announcement content',
    })
    fireEvent.change(input, { target: { value: 'Draft' } })
    if (failedSave) {
      put.mockResolvedValueOnce({
        data: { success: false, message: 'Save refused' },
      })
      await userEvent.click(screen.getByRole('button', { name: 'Save' }))
      expect(await screen.findByText('Save refused')).toBeVisible()
    }
    router.history.push('/system-settings/site/sidebar-modules')
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Unsaved changes',
    })
    if (failedSave) {
      await userEvent.keyboard('{Escape}')
    } else {
      await userEvent.click(
        within(dialog).getByRole('button', { name: 'Stay' })
      )
    }
    expect(screen.queryByRole('alertdialog')).toBeNull()
    const unload = new Event('beforeunload', { cancelable: true })
    const preventUnload = vi.spyOn(unload, 'preventDefault')
    expect(window.dispatchEvent(unload)).toBe(false)
    expect(preventUnload).toHaveBeenCalledOnce()
    expect(input).toHaveValue('Draft')
    expect(router.state.location.pathname).toBe('/')
    router.history.push('/system-settings/site/sidebar-modules')
    await userEvent.click(await screen.findByRole('button', { name: 'Leave' }))
    const rankings = await screen.findByRole('switch', { name: 'Rankings' })
    await userEvent.click(rankings)
    expect(rankings).not.toBeChecked()
    expect(put).toHaveBeenCalledTimes(failedSave ? 1 : 0)
  }
)

const monitoringDefaults = {
  'perf_metrics_setting.enabled': true,
  'perf_metrics_setting.bucket_time': 'hour',
  'perf_metrics_setting.flush_interval': 5,
  'perf_metrics_setting.retention_days': 23,
} as const

const monitoring = (
  <MonitoringSettingsSection defaultValues={monitoringDefaults} />
)

const sidebarPath = '/system-settings/site/sidebar-modules'
const entryB = `${sidebarPath}?entry=b`
const entryC = '/?entry=c'
const entryD = `${sidebarPath}?entry=d`

// A popstate confirms that the browser actually moved before we check for a rollback.
async function traverse(direction: 'back' | 'forward') {
  const moved = new Promise<void>((resolve) =>
    window.addEventListener('popstate', () => resolve(), { once: true })
  )
  window.history[direction]()
  await moved
}

async function expectBrowserEntry(href: string, index: number) {
  await waitFor(() => {
    expect(window.location.href).toBe(
      new URL(href, window.location.origin).href
    )
    expect(window.history.state.__TSR_index).toBe(index)
  })
}

async function renderNoticeHistory(extraSection?: ReactNode) {
  for (const href of [entryB, entryC, entryD]) {
    history.push(href)
    history.flush()
  }
  await traverse('back')
  const router = await renderSection(
    <>
      <NoticeSection defaultValue='Hello' />
      {extraSection}
    </>
  )
  const input = await screen.findByRole('textbox', {
    name: 'Announcement content',
  })
  fireEvent.change(input, { target: { value: 'Draft' } })
  return { router, input }
}

test.each(['Stay', 'Leave'] as const)(
  'two Back actions on a dirty form preserve the intended history entry after %s',
  async (decision) => {
    const { router, input } = await renderNoticeHistory()
    for (let attempt = 0; attempt < 2; attempt++) {
      await traverse('back')
      expect(
        await screen.findByRole('alertdialog', { name: 'Unsaved changes' })
      ).toBeVisible()
      await expectBrowserEntry(entryC, 2)
    }
    await userEvent.click(screen.getByRole('button', { name: decision }))
    if (decision === 'Stay') {
      expect(screen.queryByRole('alertdialog')).toBeNull()
      await expectBrowserEntry(entryC, 2)
      expect(router.state.location.href).toBe(entryC)
      expect(input).toHaveValue('Draft')
      await traverse('forward')
      await userEvent.click(
        await screen.findByRole('button', { name: 'Leave' })
      )
      expect(
        await screen.findByRole('switch', { name: 'Rankings' })
      ).toBeVisible()
      await expectBrowserEntry(entryD, 3)
      expect(router.state.location.href).toBe(entryD)
    } else {
      expect(
        await screen.findByRole('switch', { name: 'Rankings' })
      ).toBeVisible()
      await expectBrowserEntry(entryB, 1)
      expect(router.state.location.href).toBe(entryB)
      await traverse('forward')
      expect(
        await screen.findByRole('textbox', { name: 'Announcement content' })
      ).toHaveValue('Hello')
      await expectBrowserEntry(entryC, 2)
      expect(router.state.location.href).toBe(entryC)
    }
    expect(put).not.toHaveBeenCalled()
  }
)

test('another blocker can refuse a confirmed Back and the form stays protected', async () => {
  const { router, input } = await renderNoticeHistory()
  const refused = vi.fn(() => true)
  const unblock = history.block({ blockerFn: refused })
  await traverse('back')
  await userEvent.click(await screen.findByRole('button', { name: 'Leave' }))
  await waitFor(() => expect(refused).toHaveBeenCalled())
  await expectBrowserEntry(entryC, 2)
  expect(router.state.location.href).toBe(entryC)
  expect(input).toHaveValue('Draft')
  unblock()
  await traverse('back')
  await userEvent.click(await screen.findByRole('button', { name: 'Leave' }))
  expect(await screen.findByRole('switch', { name: 'Rankings' })).toBeVisible()
  await expectBrowserEntry(entryB, 1)
})

test('a confirmed Back still needs consent from the other dirty form', async () => {
  const { router, input } = await renderNoticeHistory(monitoring)
  const retention = screen.getByRole('spinbutton', { name: 'Retention days' })
  fireEvent.change(retention, { target: { value: '7' } })
  await traverse('back')
  await userEvent.click(await screen.findByRole('button', { name: 'Leave' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Stay' }))
  expect(screen.queryByRole('alertdialog')).toBeNull()
  await expectBrowserEntry(entryC, 2)
  expect(router.state.location.href).toBe(entryC)
  expect(input).toHaveValue('Draft')
  expect(retention).toHaveValue(7)

  await traverse('back')
  await userEvent.click(await screen.findByRole('button', { name: 'Leave' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Leave' }))
  expect(await screen.findByRole('switch', { name: 'Rankings' })).toBeVisible()
  await expectBrowserEntry(entryB, 1)
  expect(put).not.toHaveBeenCalled()
})

test.each([
  ['Retention days', ''],
  ['Retention days', '1.5'],
  ['Retention days', '106752'],
  ['Flush interval (minutes)', '0'],
  ['Flush interval (minutes)', '1.5'],
  ['Model test interval (minutes)', ''],
  ['Model test interval (minutes)', '4'],
  ['Model test interval (minutes)', '1441'],
  ['Model test interval (minutes)', '5.5'],
])(
  'rejects invalid %s input %s without writing any settings',
  async (name, value) => {
    await renderSection(monitoring)
    const field = await screen.findByRole('spinbutton', { name })
    fireEvent.change(field, { target: { value } })
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(field).toBeInvalid()
    expect(put).not.toHaveBeenCalled()
  }
)

test('catalog tests default off, disclose provider charges, and wait for the interval to save before enabling', async () => {
  await renderSection(monitoring)
  const toggle = await screen.findByRole('switch', {
    name: 'Automatically test catalog models',
  })
  const interval = screen.getByRole('spinbutton', {
    name: 'Model test interval (minutes)',
  })
  expect(toggle).not.toBeChecked()
  expect(toggle).toHaveAccessibleDescription(/providers may charge/i)
  expect(interval).toHaveValue(60)
  expect(interval).toHaveAccessibleDescription(
    'The interval starts after each run. Estimated daily requests per model — up to 24.'
  )

  await userEvent.click(toggle)
  fireEvent.change(interval, { target: { value: '47' } })
  expect(interval).toHaveAccessibleDescription(/up to 31\.$/)
  fireEvent.change(interval, { target: { value: '5' } })
  expect(interval).toHaveAccessibleDescription(
    'The interval starts after each run. Estimated daily requests per model — up to 288.'
  )
  expect(put).not.toHaveBeenCalled()

  put.mockResolvedValueOnce({
    data: { success: false, message: 'Save refused' },
  })
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  expect(await screen.findByText('Save refused')).toBeVisible()
  expect(put).toHaveBeenCalledExactlyOnceWith('/api/option/', {
    key: 'perf_metrics_setting.model_test_interval',
    value: '5',
  })
  expect(interval).toHaveValue(5)
  expect(toggle).toBeChecked()

  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  expect(await screen.findByText('Setting updated successfully')).toBeVisible()
  expect(put).toHaveBeenCalledTimes(3)
  expect(put).toHaveBeenNthCalledWith(2, '/api/option/', {
    key: 'perf_metrics_setting.model_test_interval',
    value: '5',
  })
  expect(put).toHaveBeenNthCalledWith(3, '/api/option/', {
    key: 'perf_metrics_setting.auto_test_models',
    value: 'true',
  })
})

test('loads a saved model schedule and allows turning it off before enabling metrics', async () => {
  await renderSection(
    <MonitoringSettingsSection
      defaultValues={{
        ...monitoringDefaults,
        'perf_metrics_setting.enabled': false,
        'perf_metrics_setting.auto_test_models': true,
        'perf_metrics_setting.model_test_interval': 1440,
      }}
    />
  )
  const toggle = await screen.findByRole('switch', {
    name: 'Automatically test catalog models',
  })
  const interval = screen.getByRole('spinbutton', {
    name: 'Model test interval (minutes)',
  })
  expect(toggle).toBeChecked()
  expect(interval).toBeDisabled()
  expect(interval).toHaveValue(1440)
  await userEvent.click(toggle)
  expect(toggle).not.toBeChecked()
  expect(toggle).toHaveAttribute('aria-disabled', 'true')
  await userEvent.click(
    screen.getByRole('switch', { name: 'Enable model performance metrics' })
  )
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  expect(await screen.findByText('Setting updated successfully')).toBeVisible()
  expect(put).toHaveBeenCalledTimes(2)
  expect(put).toHaveBeenNthCalledWith(1, '/api/option/', {
    key: 'perf_metrics_setting.auto_test_models',
    value: 'false',
  })
  expect(put).toHaveBeenNthCalledWith(2, '/api/option/', {
    key: 'perf_metrics_setting.enabled',
    value: 'true',
  })
})

test('an unfinished interval cannot prevent stopping paid model tests', async () => {
  await renderSection(
    <MonitoringSettingsSection
      defaultValues={{
        ...monitoringDefaults,
        'perf_metrics_setting.auto_test_models': true,
        'perf_metrics_setting.model_test_interval': 45,
      }}
    />
  )
  const interval = await screen.findByRole('spinbutton', {
    name: 'Model test interval (minutes)',
  })
  fireEvent.change(interval, { target: { value: '' } })
  await userEvent.click(
    screen.getByRole('switch', { name: 'Automatically test catalog models' })
  )
  expect(interval).toHaveValue(45)
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  expect(await screen.findByText('Setting updated successfully')).toBeVisible()
  expect(put).toHaveBeenCalledExactlyOnceWith('/api/option/', {
    key: 'perf_metrics_setting.auto_test_models',
    value: 'false',
  })
})

test('leaving metrics protects the draft until an explicit zero was saved', async () => {
  const router = await renderSection(monitoring)
  const field = await screen.findByRole('spinbutton', {
    name: 'Retention days',
  })
  fireEvent.change(field, { target: { value: '0' } })
  router.history.push('/system-settings/site/sidebar-modules')
  await userEvent.click(await screen.findByRole('button', { name: 'Stay' }))
  expect(field).toHaveValue(0)
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  expect(await screen.findByText('Setting updated successfully')).toBeVisible()
  expect(put).toHaveBeenCalledTimes(1)
  expect(put.mock.calls[0][1]).toEqual({
    key: 'perf_metrics_setting.retention_days',
    value: '0',
  })
  router.history.push('/system-settings/site/sidebar-modules')
  expect(await screen.findByRole('switch', { name: 'Rankings' })).toBeVisible()
})

function RefreshedNotice() {
  const [text, setText] = useState('')
  return (
    <>
      <button type='button' onClick={() => setText('posted')}>
        Refresh notice
      </button>
      <NoticeSection defaultValue={text} />
    </>
  )
}

test('a second notice edit can clear the text submitted by the first save', async () => {
  let release!: () => void
  const saving = new Promise<void>((resolve) => (release = resolve))
  put.mockImplementationOnce(async () => {
    await saving
    return { data: { success: true } }
  })
  const router = await renderSection(<RefreshedNotice />)
  const input = await screen.findByRole('textbox', {
    name: 'Announcement content',
  })
  fireEvent.change(input, { target: { value: 'posted' } })
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  expect(put).toHaveBeenCalledOnce()
  fireEvent.change(input, { target: { value: '' } })
  router.history.push('/system-settings/site/sidebar-modules')
  await userEvent.click(await screen.findByRole('button', { name: 'Stay' }))
  await userEvent.click(screen.getByRole('button', { name: 'Refresh notice' }))
  release()
  await screen.findByText('Setting updated successfully')
  expect(input).toHaveValue('')
  router.history.push('/system-settings/site/sidebar-modules')
  await userEvent.click(await screen.findByRole('button', { name: 'Stay' }))
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  expect(put).toHaveBeenCalledTimes(2)
  expect(put).toHaveBeenLastCalledWith('/api/option/', {
    key: 'Notice',
    value: '',
  })
  await screen.findByRole('button', { name: 'Save' })
  expect(
    window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
  ).toBe(true)
  router.history.push('/system-settings/site/sidebar-modules')
  expect(await screen.findByRole('switch', { name: 'Rankings' })).toBeVisible()
  expect(screen.queryByRole('alertdialog')).toBeNull()
})

test.each([
  { enabled: false, playground: true },
  { enabled: true, playground: false },
])(
  'one Chat control reflects both legacy switches and can turn chat back on (%j)',
  async (chat) => {
    const config = parseSidebarModulesAdmin({ chat })
    await renderSection(<SidebarModulesSection config={config} />)
    const toggle = screen.getByRole('switch', { name: 'Chat' })
    expect(toggle).not.toBeChecked()
    await userEvent.click(toggle)
    expect(toggle).toBeChecked()
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Setting updated successfully')
    expect(JSON.parse(put.mock.calls[0][1].value).chat).toEqual({
      enabled: true,
      playground: true,
    })
  }
)

test('the sidebar editor keeps one short Save label and shares a narrow action row with reset', async () => {
  await renderSection(
    <SidebarModulesSection config={parseSidebarModulesAdmin({})} />
  )
  const save = screen.getByRole('button', { name: 'Save' })
  expect(save).toHaveTextContent(/^Save$/)
  expect(save.parentElement).toHaveClass(
    'sm:@max-[36rem]/content:[&>button]:flex-1'
  )
  expect(screen.getByRole('button', { name: 'Reset to default' })).toBeVisible()
})

test('the phone sidebar has compact reset and save actions, with no write before Save', async () => {
  const matchMedia = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...matchMedia(query),
    matches: query === PHONE_LAYOUT_QUERY,
  }))
  const config = parseSidebarModulesAdmin({
    chat: { enabled: false, playground: false },
  })
  await renderSection(<SidebarModulesSection config={config} />)
  await userEvent.click(
    screen.getByRole('button', { name: 'Reset to default' })
  )
  expect(screen.getByRole('switch', { name: 'Chat' })).toBeChecked()
  expect(put).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  await screen.findByText('Setting updated successfully')
  expect(put).toHaveBeenCalledOnce()
})

test('sidebar reset applies to supported modules and retains unknown settings without presenting dead switches', async () => {
  const initial = parseSidebarModulesAdmin({
    custom: { enabled: false, extra: true },
    console: { task: false, midjourney: true, retired: false },
    admin: { system_info: false },
  })
  await renderSection(<SidebarModulesSection config={initial} />)
  expect(screen.queryByRole('switch', { name: 'Retired' })).toBeNull()
  expect(screen.queryByRole('switch', { name: 'Extra' })).toBeNull()
  expect(screen.getByRole('switch', { name: 'System Info' })).not.toBeChecked()
  expect(screen.getByRole('switch', { name: 'Plugins' })).toBeChecked()
  expect(
    screen.getByRole('switch', { name: 'Request processing' })
  ).toBeChecked()
  const task = screen.getByRole('switch', { name: 'Task Logs' })
  const drawing = screen.getByRole('switch', { name: 'Drawing Logs' })
  const section = screen.getByRole('switch', { name: 'General and Activity' })
  await userEvent.click(section)
  expect(task).toHaveAttribute('aria-disabled', 'true')
  expect(drawing).toHaveAttribute('aria-disabled', 'true')
  await userEvent.click(task)
  expect(task).not.toBeChecked()
  await userEvent.click(section)
  expect(task).not.toBeChecked()
  expect(drawing).toBeChecked()
  await userEvent.click(
    screen.getByRole('button', { name: 'Reset to default' })
  )
  expect(task).toBeChecked()
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  await screen.findByText('Setting updated successfully')
  const saved = JSON.parse(put.mock.calls[0][1].value)
  expect(saved).toEqual({
    ...initial,
    console: { ...initial.console, task: true },
    admin: { ...initial.admin, system_info: true },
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
      userEvent.click(screen.getByRole('button', { name: 'Save' }))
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

test('domain and IP filters keep their own mode and list when a mode changes', async () => {
  const user = userEvent.setup()
  await renderSection(
    <SSRFSection
      defaultValues={{
        ...ssrfDefaults,
        'fetch_setting.domain_list': ['example.test'],
        'fetch_setting.ip_list': ['192.0.2.0/24'],
      }}
    />
  )
  const domains = within(await screen.findByRole('group', { name: 'Domains' }))
  const ips = within(screen.getByRole('group', { name: 'IP addresses' }))
  const domainList = domains.getByRole('textbox', { name: 'Blocked domains' })
  expect(domainList).toHaveValue('example.test')
  expect(
    ips.getByRole('textbox', { name: 'Blocked IP addresses' })
  ).toHaveValue('192.0.2.0/24')
  await user.click(
    domains.getByRole('combobox', { name: 'Domain Filter Mode' })
  )
  await user.click(await screen.findByRole('option', { name: /Whitelist/ }))
  expect(domains.getByRole('textbox', { name: 'Allowed domains' })).toHaveValue(
    'example.test'
  )
  expect(
    ips.getByRole('combobox', { name: 'IP Filter Mode' })
  ).toHaveTextContent('Blacklist')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await screen.findByText('Setting updated successfully')
  expect(put).toHaveBeenCalledExactlyOnceWith('/api/option/', {
    key: 'fetch_setting.domain_filter_mode',
    value: true,
  })
})

test('allowed ports keep ranges and are sent as the strings the server stores', async () => {
  await renderSection(<SSRFSection defaultValues={ssrfDefaults} />)
  const ports = await screen.findByRole('textbox', { name: 'Allowed Ports' })

  fireEvent.change(ports, { target: { value: '80, 8000-9000' } })
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))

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
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))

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
