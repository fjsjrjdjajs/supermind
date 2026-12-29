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
import { getCoreRowModel, useReactTable } from '@tanstack/react-table'
import {
  render,
  screen,
  waitFor,
  within,
  fireEvent,
  cleanup,
  act,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next from 'i18next'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { PHONE_LAYOUT_QUERY } from '@/hooks/use-mobile'
import ru from '@/i18n/locales/ru.json'
import { api } from '@/lib/api'

import { CommonLogsFilterBar } from '../common-logs-filter-bar'
import { CompactDateTimeRangePicker } from '../compact-date-time-range-picker'
import {
  LogsFilterField,
  LogsFilterInput,
  LogsFilterToolbar,
} from '../logs-filter-toolbar'
import { TaskLogsFilterBar } from '../task-logs-filter-bar'
import { UsageLogsProvider } from '../usage-logs-provider'

const captureDescriptor = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  'setPointerCapture'
)
beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'setPointerCapture', {
    configurable: true,
    value: vi.fn(),
  })
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
})

function Fixture(props: { category: 'common' | 'task' | 'drawing' }) {
  const table = useReactTable({
    data: [],
    columns: [],
    getCoreRowModel: getCoreRowModel(),
  })
  return (
    <UsageLogsProvider>
      {props.category === 'common' ? (
        <CommonLogsFilterBar table={table} hasLogs />
      ) : (
        <TaskLogsFilterBar table={table} logCategory={props.category} />
      )}
    </UsageLogsProvider>
  )
}
async function renderMobileFilter(
  initialEntry = '/usage-logs/common?page=3&type=%5B%222%22%5D&group=default',
  category: 'common' | 'task' | 'drawing' = 'common'
) {
  const original = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...original(query),
    matches: query === PHONE_LAYOUT_QUERY,
  }))
  vi.spyOn(api, 'get').mockImplementation(async (url) => ({
    data: {
      success: true,
      data:
        url === '/api/user/self/groups'
          ? {}
          : { quota: 617283900, rpm: 75, tpm: 12345 },
    },
  }))
  const root = createRootRoute()
  const auth = createRoute({
    getParentRoute: () => root,
    id: '_authenticated',
  })
  const logs = createRoute({
    getParentRoute: () => auth,
    path: '/usage-logs/$section',
    component: () => <Fixture category={category} />,
    validateSearch: (search: Record<string, unknown>) => search,
  })
  const router = createRouter({
    routeTree: root.addChildren([auth.addChildren([logs])]),
    history: createMemoryHistory({
      initialEntries: [initialEntry],
    }),
  })
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  await screen.findByRole('button', { name: 'Filter' })
  return router
}
afterEach(async () => {
  if (captureDescriptor) {
    Object.defineProperty(
      HTMLElement.prototype,
      'setPointerCapture',
      captureDescriptor
    )
  } else Reflect.deleteProperty(HTMLElement.prototype, 'setPointerCapture')
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
  await i18next.changeLanguage('en')
})

it('rejects reversed mobile dates, then applies the corrected range and resets pagination while retaining filters', async () => {
  const router = await renderMobileFilter()
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { description: /^\d{4}-\d{2}/ }))
  fireEvent.change(screen.getByLabelText('Start Time'), {
    target: { value: '2026-09-07T09:30' },
  })
  const endField = screen.getByLabelText('End Time')
  fireEvent.change(endField, { target: { value: '2026-09-06T17:45' } })
  expect(screen.getByRole('alert')).toHaveTextContent(
    'End time cannot be earlier than start time'
  )
  expect(endField).toHaveAccessibleDescription(
    'End time cannot be earlier than start time'
  )
  const confirm = screen.getByRole('button', { name: 'Apply' })
  expect(confirm).toBeDisabled()
  await user.click(confirm)
  expect(router.state.location.search).not.toHaveProperty('startTime')
  fireEvent.change(screen.getByLabelText('End Time'), {
    target: { value: '2026-09-08T17:45' },
  })
  await user.click(screen.getByRole('button', { name: 'Apply' }))
  await waitFor(() =>
    expect(router.state.location.search).toMatchObject({
      page: 1,
      group: 'default',
      type: ['2'],
      startTime: new Date('2026-09-07T09:30').getTime(),
      endTime: new Date('2026-09-08T17:45').getTime(),
    })
  )
})

it.each(['common', 'task', 'drawing'] as const)(
  'resets a date-only %s filter restored from the address and keeps the default reset inactive',
  async (category) => {
    const start = new Date(2026, 9, 29, 9, 30)
    const end = new Date(2026, 10, 4, 17, 45)
    const router = await renderMobileFilter(
      `/usage-logs/${category}?startTime=${start.getTime()}&endTime=${end.getTime()}`,
      category
    )
    expect(
      screen.getByRole('button', { description: /2026-10-29 09:30:00/ })
    ).toHaveAccessibleDescription(/2026-11-04 17:45:00/)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Filter' }))
    const reset = screen.getByRole('button', { name: 'Reset' })
    expect(reset).toBeEnabled()
    await user.click(reset)
    await waitFor(() => {
      expect(router.state.location.search).not.toHaveProperty('startTime')
      expect(router.state.location.search).not.toHaveProperty('endTime')
    })
    await user.click(screen.getByRole('button', { name: 'Search' }))
    await user.click(screen.getByRole('button', { name: 'Filter' }))
    expect(screen.getByRole('button', { name: 'Reset' })).toBeDisabled()
  }
)

it('applies mobile drawer filters only when Search is pressed', async () => {
  const router = await renderMobileFilter()
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'Filter' }))
  const dialog = await screen.findByRole('dialog', { name: 'Filter' })
  await user.type(
    within(dialog).getByPlaceholderText('Model Name'),
    'gemini-3.7-flash'
  )
  expect(router.state.location.search).not.toHaveProperty('model')
  await user.click(within(dialog).getByRole('button', { name: 'Search' }))
  await waitFor(() =>
    expect(router.state.location.search).toMatchObject({
      page: 1,
      model: 'gemini-3.7-flash',
    })
  )
  await waitFor(() =>
    expect(
      screen.queryByRole('dialog', { name: 'Filter' })
    ).not.toBeInTheDocument()
  )
})

it('updates the live rate counters when switching language and tolerates invalid locale tags', async () => {
  i18next.addResourceBundle('ru', 'translation', ru.translation, true, true)
  await renderMobileFilter()
  const metrics = (await screen.findByText('Spend')).closest('dl')
  expect(metrics).toHaveTextContent('12,345')
  await act(async () => {
    await i18next.changeLanguage('ru')
  })
  expect(metrics).toHaveTextContent('12 345')
  await act(async () => {
    await i18next.changeLanguage('zhCN')
  })
  expect(metrics).toHaveTextContent(new Intl.NumberFormat().format(12345))
})

it('keeps all quick actions visible without opening a menu', async () => {
  await renderMobileFilter()
  const user = userEvent.setup()
  const metrics = (await screen.findByText('Spend')).closest('dl')
  expect(metrics).toHaveClass(
    'grid',
    'grid-cols-3',
    '@max-sm/toolbar:grid-cols-[auto_auto_auto]'
  )
  expect(metrics).toHaveTextContent('12,345')
  expect(metrics).toHaveTextContent('RPM')
  expect(metrics).toHaveTextContent('TPM')
  for (const name of ['Hide', 'Filter', 'Search', 'Export', 'Columns']) {
    expect(screen.getByRole('button', { name })).toBeVisible()
  }
  expect(screen.queryByRole('button', { name: 'More' })).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Hide' }))
  expect(screen.getByRole('button', { name: 'Show' })).toBeVisible()
  screen.getByRole('button', { name: 'Show' }).focus()
  for (const name of ['Filter', 'Search', 'Export', 'Columns']) {
    await user.tab()
    expect(screen.getByRole('button', { name })).toHaveFocus()
  }
})

function LoadingFixture(props: { loading: boolean; onSearch: () => void }) {
  const table = useReactTable({
    data: [],
    columns: [],
    getCoreRowModel: getCoreRowModel(),
  })
  return (
    <LogsFilterToolbar
      table={table}
      compactMobile
      mobilePinnedFilters={<span>Date Range</span>}
      primaryFilters={null}
      hasActiveFilters={false}
      onReset={() => {}}
      onSearch={props.onSearch}
      searchLoading={props.loading}
    />
  )
}

it('keeps Search visible while loading and prevents repeated searches', async () => {
  const original = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...original(query),
    matches: query === PHONE_LAYOUT_QUERY,
  }))
  const onSearch = vi.fn()
  const user = userEvent.setup()
  const view = render(<LoadingFixture loading onSearch={onSearch} />)
  const search = screen.getByRole('button', { name: 'Search' })
  expect(search).toBeVisible()
  expect(search).toBeDisabled()
  expect(search).toHaveAttribute('aria-busy', 'true')
  await user.click(search)
  expect(onSearch).not.toHaveBeenCalled()
  view.rerender(<LoadingFixture loading={false} onSearch={onSearch} />)
  expect(search).toBeEnabled()
  await user.click(search)
  expect(onSearch).toHaveBeenCalledTimes(1)
})

it('places the end action between Search and View on desktop', () => {
  function DesktopFixture() {
    const table = useReactTable({
      data: [],
      columns: [],
      getCoreRowModel: getCoreRowModel(),
    })
    return (
      <LogsFilterToolbar
        table={table}
        primaryFilters={null}
        actionEnd={<button type='button'>Export</button>}
        hasActiveFilters={false}
        onReset={() => {}}
        onSearch={() => {}}
      />
    )
  }
  render(<DesktopFixture />)
  const names = screen
    .getAllByRole('button')
    .map((button) => button.textContent)
  expect(names.slice(-4)).toEqual(['Reset', 'Search', 'Export', 'Columns'])
})

it('keeps the active advanced filters on a full row in a narrow statistics toolbar', async () => {
  function DesktopFixture() {
    const table = useReactTable({
      data: [],
      columns: [],
      getCoreRowModel: getCoreRowModel(),
    })
    return (
      <LogsFilterToolbar
        table={table}
        primaryFilters={<span>Request group</span>}
        advancedFilters={
          <LogsFilterField>
            <LogsFilterInput aria-label='Username' />
          </LogsFilterField>
        }
        advancedFilterCount={1}
        stats={<span>RPM</span>}
        hasActiveFilters
        onReset={() => {}}
        onSearch={() => {}}
      />
    )
  }
  render(<DesktopFixture />)
  const toggle = screen.getByRole('button', { name: /Expand.*1/ })
  await userEvent.click(toggle)
  expect(toggle).toHaveAttribute('aria-expanded', 'true')
  const username = screen.getByRole('textbox', { name: 'Username' })
  expect(username.parentElement?.parentElement).toHaveClass(
    'col-span-full',
    'flex-wrap',
    '[--log-filter-basis:13rem]'
  )
  expect(toggle.parentElement).toHaveClass('@max-[36rem]/toolbar:grid-cols-2')
})

it('collapses only date and statistics while keeping the right-hand quick actions visible', async () => {
  await renderMobileFilter()
  const user = userEvent.setup()
  const date = { description: /^\d{4}-\d{2}/ }
  expect(await screen.findByText('Spend')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Collapse' }))
  expect(screen.getByRole('button', { name: 'Expand' })).toHaveAttribute(
    'aria-expanded',
    'false'
  )
  expect(screen.queryByRole('button', date)).not.toBeInTheDocument()
  expect(screen.queryByText('Spend')).not.toBeInTheDocument()
  const actions = screen.getByRole('group', { name: 'Actions' })
  for (const name of ['Hide', 'Filter', 'Search', 'Export', 'Columns']) {
    expect(within(actions).getByRole('button', { name })).toBeVisible()
  }
  expect(
    within(actions).queryByRole('button', { name: 'Expand' })
  ).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Expand' }))
  expect(screen.getByRole('button', { name: 'Collapse' })).toHaveAttribute(
    'aria-expanded',
    'true'
  )
  expect(screen.getByRole('button', date)).toBeVisible()
  expect(await screen.findByText('Spend')).toBeVisible()
})

it.each([{ language: 'ru', resources: ru.translation }])(
  'labels the calendar-month preset as this month in $language and selects the complete month',
  async ({ language, resources }) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 8, 8, 12))
    i18next.addResourceBundle(language, 'translation', resources, true, true)
    await i18next.changeLanguage(language)
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(
      <CompactDateTimeRangePicker
        start={new Date(2026, 7, 10)}
        end={new Date(2026, 8, 8)}
        onChange={onChange}
      />
    )
    await user.click(screen.getByRole('button', { description: /^2026/ }))
    const dialog = screen.getByRole('dialog', { name: 'Диапазон дат' })
    const preset = within(dialog).getByRole('button', { name: 'Текущий месяц' })
    expect(preset).toBeVisible()
    await user.click(preset)
    expect(onChange).toHaveBeenCalledWith({
      start: new Date(2026, 8, 1),
      end: new Date(2026, 8, 30, 23, 59, 59, 999),
    })
  }
)

it('keeps both dates and confirmation reachable on narrow, short screens', async () => {
  const user = userEvent.setup()
  render(
    <CompactDateTimeRangePicker
      start={new Date(2026, 8, 7, 9, 30, 15)}
      end={new Date(2026, 8, 8, 17, 45, 59)}
      onChange={vi.fn()}
    />
  )
  const trigger = screen.getByRole('button', { description: /^2026/ })
  await user.click(trigger)
  const popup = screen.getByRole('dialog', { name: 'Date Range' })
  expect(within(popup).getByRole('button', { name: 'Apply' })).toBeVisible()
  expect(popup).toHaveClass('max-h-(--available-height)', 'overflow-y-auto')
  for (const label of ['Start Time', 'End Time']) {
    const field = screen.getByLabelText(label)
    expect(popup).toContainElement(field)
    expect(field.parentElement).toHaveClass('min-w-0')
  }
  await user.keyboard('{Escape}')
  expect(trigger).toHaveFocus()
})

it('keeps the seconds of the current range when it is confirmed again', async () => {
  const user = userEvent.setup()
  const onChange = vi.fn()
  render(
    <CompactDateTimeRangePicker
      start={new Date(2026, 8, 7, 9, 30, 15)}
      end={new Date(2026, 8, 8, 17, 45, 59)}
      onChange={onChange}
    />
  )
  await user.click(screen.getByRole('button', { description: /^2026/ }))
  await user.click(screen.getByRole('button', { name: 'Apply' }))
  expect(onChange).toHaveBeenCalledWith({
    start: new Date(2026, 8, 7, 9, 30, 15),
    end: new Date(2026, 8, 8, 17, 45, 59),
  })
})

it('localizes a single date range and exposes exact times in the title and accessible description', async () => {
  i18next.addResourceBundle('ru', 'translation', ru.translation, true, true)
  render(
    <CompactDateTimeRangePicker
      start={new Date(2026, 8, 7, 9, 30, 15)}
      end={new Date(2026, 8, 8, 17, 45, 59)}
      onChange={vi.fn()}
    />
  )
  const exact = '2026-09-07 09:30:15 ~ 2026-09-08 17:45:59'
  const trigger = screen.getByRole('button', { name: /^Sep 7\s*–\s*8, 2026$/ })
  expect(trigger).toHaveAccessibleDescription(exact)
  expect(trigger).toHaveAttribute('title', exact)
  expect(trigger).toHaveTextContent(/^Sep 7\s*–\s*8, 2026$/)
  await act(() => i18next.changeLanguage('ru'))
  expect(trigger).toHaveAccessibleName(/^7–8 сент\. 2026\sг\.$/)
  await act(() => i18next.changeLanguage('zhCN'))
  const fallback = new Intl.DateTimeFormat(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
  expect(trigger.textContent).toBe(
    fallback.formatRange(new Date(2026, 8, 7), new Date(2026, 8, 8))
  )
})

it.each([
  [new Date(2026, 8, 7), new Date(2026, 8, 7, 23, 59, 59), 'Sep 7, 2026'],
  [
    new Date(2026, 8, 7, 9, 30, 15),
    new Date(2026, 8, 7, 17, 45, 59),
    'Sep 7, 2026 · 09:30–17:45',
  ],
  [new Date(2026, 8, 7), undefined, 'From Sep 7, 2026'],
  [undefined, new Date(2026, 8, 7), 'Until Sep 7, 2026'],
])('summarizes %s to %s as %s', (start, end, expected) => {
  render(
    <CompactDateTimeRangePicker start={start} end={end} onChange={vi.fn()} />
  )
  expect(screen.getByRole('button').textContent).toBe(expected)
})
