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
  getCoreRowModel,
  useReactTable,
  type VisibilityState,
} from '@tanstack/react-table'
import { render, screen, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'

import { usageLogSchema, type UsageLog } from '../../data/schema'
import { useCommonLogsColumns } from '../columns/common-logs-columns'
import { useDrawingLogsColumns } from '../columns/drawing-logs-columns'
import { UsageLogsMobileList } from '../usage-logs-mobile-card'
import { UsageLogsProvider, useUsageLogsContext } from '../usage-logs-provider'

const longName = 'enterprise-production-failover-2026-without-any-short-alias'
const log = usageLogSchema.parse({
  id: 1,
  user_id: 2,
  created_at: 1788840000,
  type: 2,
  content: '',
  model_name: longName,
  username: 'production-admin',
  channel: 372,
  channel_name: longName,
  token_name: 'backend-production-token',
  group: 'enterprise-production',
  quota: 123456789,
  use_time: 1.5,
  prompt_tokens: 1200,
  completion_tokens: 800,
  other: JSON.stringify({
    cache_tokens: 300,
    cache_creation_tokens_5m: 200,
    group_ratio: 1,
  }),
})

function Fixture(props: {
  admin?: boolean
  visibility?: VisibilityState
  logs?: UsageLog[]
  loading?: boolean
}) {
  const columns = useCommonLogsColumns(props.admin ?? true, false)
  const context = useUsageLogsContext()
  const table = useReactTable({
    data: props.logs ?? [log],
    columns,
    getCoreRowModel: getCoreRowModel(),
    state: { columnVisibility: props.visibility ?? {} },
  })
  return (
    <>
      <button type='button' onClick={() => context.setSensitiveVisible(false)}>
        Hide sensitive data
      </button>
      <UsageLogsMobileList
        table={table}
        logCategory='common'
        isLoading={props.loading}
      />
    </>
  )
}

function renderLogs(props: Parameters<typeof Fixture>[0] = {}) {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <UsageLogsProvider>
        <Fixture {...props} />
      </UsageLogsProvider>
    </QueryClientProvider>
  )
}

function DrawingFixture(props: { admin: boolean; hide?: boolean }) {
  const columns = useDrawingLogsColumns(props.admin)
  const table = useReactTable({
    columns,
    data: [
      {
        id: 1,
        user_id: 2,
        channel_id: 372,
        code: 1,
        mj_id: 'drawing-1',
        action: 'IMAGINE',
        submit_time: 1788840000000,
        progress: '42%',
        status: 'IN_PROGRESS',
        prompt: 'Example',
      },
    ],
    getCoreRowModel: getCoreRowModel(),
    state: {
      columnVisibility: { channel_id: !props.hide, progress: !props.hide },
    },
  })
  return (
    <UsageLogsMobileList
      table={table}
      logCategory='drawing'
      isLoading={false}
    />
  )
}

it('shows drawing progress and only the channel the viewer can see on mobile', () => {
  const { rerender } = render(<DrawingFixture admin />)
  expect(screen.getByText('#372')).toBeVisible()
  expect(screen.getByText('42%')).toBeVisible()
  rerender(<DrawingFixture admin hide />)
  expect(screen.queryByText('#372')).toBeNull()
  expect(screen.queryByText('42%')).toBeNull()
  rerender(<DrawingFixture admin={false} />)
  expect(screen.queryByText('#372')).toBeNull()
  expect(screen.getByText('42%')).toBeVisible()
})

it('shows model mismatch evidence when tapping the mobile model badge', async () => {
  const user = userEvent.setup()
  renderLogs({
    logs: [
      {
        ...log,
        other: JSON.stringify({
          response_model: {
            requested_model: longName,
            upstream_model: 'mapped-model',
            returned_model: 'unexpected-model',
          },
        }),
      },
    ],
  })
  await user.click(
    screen.getByRole('button', {
      name: `Model: ${longName}, Response model: unexpected-model`,
    })
  )
  const dialog = await screen.findByRole('dialog', { name: 'Model' })
  expect(
    within(dialog).getByText('Response model: unexpected-model')
  ).toBeVisible()
  expect(within(dialog).getByText('mapped-model')).toBeVisible()
  expect(within(dialog).getByText('unexpected-model')).toBeVisible()
})

it('distinguishes a disconnect from a real stream failure on mobile', () => {
  const stream = {
    status: 'error',
    end_reason: 'client_gone',
    end_error: 'context canceled',
  }
  renderLogs({
    logs: [
      {
        ...log,
        is_stream: true,
        other: JSON.stringify({ stream_status: stream }),
      },
      {
        ...log,
        id: 2,
        is_stream: true,
        other: JSON.stringify({
          stream_status: { ...stream, response_status: 'failed' },
        }),
      },
    ],
  })
  expect(
    screen.getByRole('button', { name: 'Client disconnected' })
  ).toBeVisible()
  expect(screen.getByRole('button', { name: 'Error' })).toBeVisible()
})

it('labels chat requests and copies their exact name for the log filter', async () => {
  const user = userEvent.setup()
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
  renderLogs({
    logs: [
      {
        ...log,
        token_id: 0,
        token_name: 'playground-default',
        group: 'default',
      },
    ],
  })
  expect(screen.getByText('Main group')).toBeVisible()
  await user.click(
    screen.getByRole('button', { name: 'Source: Built-in chat' })
  )
  expect(
    await screen.findByRole('dialog', { name: 'Source' })
  ).toHaveTextContent('Built-in chat')
  const dialog = within(screen.getByRole('dialog', { name: 'Source' }))
  expect(dialog.getByText('Exact API key name')).toBeVisible()
  expect(dialog.getByText('playground-default')).toBeVisible()
  await user.click(dialog.getByRole('button', { name: 'Copy filter value' }))
  expect(copy).toHaveBeenCalledWith('playground-default')
})

it('names the main group consistently and copies its actual identifier', async () => {
  const user = userEvent.setup()
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
  renderLogs({ logs: [{ ...log, group: 'default' }] })
  await user.click(screen.getByRole('button', { name: 'Group: Main group' }))
  const dialog = await screen.findByRole('dialog', { name: 'Group' })
  expect(within(dialog).getByText('Main group')).toBeVisible()
  await user.click(
    within(dialog).getByRole('button', { name: 'Copy to clipboard' })
  )
  expect(copy).toHaveBeenCalledWith('default')
})

it('opens long channel text on tap and copies the complete value', async () => {
  const user = userEvent.setup()
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
  renderLogs()
  await user.click(
    screen.getByRole('button', { name: `Channel: ${longName} #372` })
  )
  const dialog = await screen.findByRole('dialog', { name: 'Channel' })
  expect(within(dialog).getByText(`${longName} #372`)).toHaveClass(
    '[overflow-wrap:anywhere]'
  )
  await user.click(
    within(dialog).getByRole('button', { name: 'Copy to clipboard' })
  )
  expect(copy).toHaveBeenCalledWith(`${longName} #372`)
  await user.keyboard('{Escape}')
  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  )
  expect(
    screen.getByRole('button', { name: `Channel: ${longName} #372` })
  ).toHaveFocus()
})

it.each([false, true])(
  'copies the full mobile model name with the keyboard without opening details when there is no mapping or difference (response observed: %s)',
  async (observed) => {
    const user = userEvent.setup()
    const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    renderLogs({
      logs: [
        {
          ...log,
          other: observed
            ? JSON.stringify({
                response_model: {
                  requested_model: longName,
                  upstream_model: longName,
                  returned_model: longName,
                },
              })
            : log.other,
        },
      ],
    })
    const button = screen.getByRole('button', { name: `Model: ${longName}` })
    const modelText = within(button).getByText(longName)
    expect(modelText).toHaveClass(
      'line-clamp-3',
      'leading-5',
      '[overflow-wrap:anywhere]'
    )
    expect(modelText.closest('[data-slot="status-badge"]')).toHaveClass(
      'max-w-full',
      'min-h-6',
      'py-px'
    )
    button.focus()
    await user.keyboard('{Enter}')
    expect(copy).toHaveBeenCalledWith(longName)
    expect(
      screen.queryByRole('dialog', { name: 'Model' })
    ).not.toBeInTheDocument()
  }
)

it('hides sensitive names and disables full-text inspection when privacy is enabled', async () => {
  const user = userEvent.setup()
  renderLogs({ logs: [{ ...log, quota: 5000 }] })
  expect(screen.getByText('$0.01')).toBeVisible()
  expect(screen.getByTitle('Click to view full details')).toBeEnabled()
  await user.click(screen.getByRole('button', { name: 'Hide sensitive data' }))
  expect(screen.queryByText('$0.01')).not.toBeInTheDocument()
  expect(screen.queryByText('production-admin')).not.toBeInTheDocument()
  expect(screen.queryByTitle('Click to view full details')).toBeNull()
  expect(screen.queryByText('backend-production-token')).toBeNull()
  expect(
    screen.queryByRole('button', { name: /Group:/ })
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: /Channel:/ })
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: /Token:/ })
  ).not.toBeInTheDocument()
})

it('respects hidden columns and omits admin fields in the self view', () => {
  renderLogs({
    admin: false,
    visibility: { token_name: false, model_name: false },
  })
  expect(
    screen.queryByRole('button', {
      name: /Channel:|User:|Token:|Group:|Model:/,
    })
  ).not.toBeInTheDocument()
  expect(screen.queryByText('enterprise-production')).not.toBeInTheDocument()
})

it('keeps input, output and cache quantities readable without empty metric cells', () => {
  renderLogs()
  // The desktop cost cell also carries a compact token line; the card hides it
  // with CSS and shows this labelled row instead, so scope the checks to it.
  const tokens = screen.getByText('Input').closest('dl') as HTMLElement
  expect(within(tokens).getByText('Input')).toBeVisible()
  expect(within(tokens).getByText('Output')).toBeVisible()
  expect(
    within(tokens).getByLabelText('Cache Read').parentElement
  ).toHaveTextContent('Cache ↓300')
  expect(
    within(tokens).getByLabelText('Cache Write').parentElement
  ).toHaveTextContent('Cache ↑200')
})

it('keeps a write-only cache count separate from the input and avoids double-counting cache totals', () => {
  renderLogs({
    logs: [
      {
        ...log,
        other: JSON.stringify({
          cache_creation_tokens: 511,
          cache_creation_tokens_5m: 202,
          cache_creation_tokens_1h: 309,
        }),
      },
    ],
  })
  expect(screen.queryByLabelText('Cache Read')).not.toBeInTheDocument()
  expect(screen.getByLabelText('Cache Write').parentElement).toHaveTextContent(
    'Cache Write511'
  )
})

it('names the only cache operation and keeps every digit of the token counts', () => {
  renderLogs({
    logs: [
      {
        ...log,
        prompt_tokens: 1234567890,
        completion_tokens: 987654321,
        other: JSON.stringify({ cache_tokens: 765432109 }),
      },
    ],
  })
  const tokens = screen.getByText('Input').closest('dl') as HTMLElement
  expect(within(tokens).getByText('1,234,567,890')).toBeVisible()
  expect(within(tokens).getByText('987,654,321')).toBeVisible()
  expect(
    within(tokens).getByText('Cache Read').parentElement
  ).toHaveTextContent('Cache Read765,432,109')
  expect(within(tokens).queryByLabelText('Cache Write')).toBeNull()
})

it('shows the established empty state when no logs exist', () => {
  renderLogs({ logs: [] })
  expect(screen.getByText('No Logs Found')).toBeVisible()
})

it.each([false, true])(
  'groups the timestamp with the request type and shows the right timing values for streaming=%s',
  (streaming) => {
    renderLogs({
      logs: [
        {
          ...log,
          is_stream: streaming,
          use_time: 58,
          other: JSON.stringify({ frt: 58000 }),
        },
      ],
    })
    const row = screen
      .getByRole('button', { name: /^Time:/ })
      .closest('[data-slot="log-time-and-timing"]')
    const metrics = within(row as HTMLElement)
    const time = metrics.getByRole('button', { name: /^Time:/ })
    expect(
      time.parentElement?.querySelector('[data-slot="status-badge"]')
    ).toBeVisible()
    expect(metrics.getByText('Duration')).toBeVisible()
    expect(metrics.getByText(streaming ? 'Stream' : 'Non-stream')).toBeVisible()
    if (streaming) {
      expect(metrics.getByText('First token')).toBeVisible()
      expect(metrics.getByText('tokens/s').parentElement).toHaveTextContent(
        '14 tokens/s'
      )
    } else {
      expect(metrics.queryByText('First token')).not.toBeInTheDocument()
      expect(metrics.queryByText('tokens/s')).not.toBeInTheDocument()
    }
  }
)

it('retains the user avatar and model badge in the mobile summary', () => {
  renderLogs()
  const user = screen.getByRole('button', { name: 'User: production-admin' })
  expect(within(user).getByText('P')).toBeVisible()
  expect(within(user).getByText('production-admin')).toBeVisible()
  const modelButton = screen.getByRole('button', { name: `Model: ${longName}` })
  expect(modelButton.querySelector('[data-slot="status-badge"]')).not.toBeNull()
})

it('skips the channel action if the request has no assigned channel', () => {
  renderLogs({
    logs: [{ ...log, type: 5, channel: 0, channel_name: '', model_name: '' }],
  })
  expect(screen.getByTitle('Click to view full details')).toBeVisible()
  expect(screen.queryByText('#0')).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: /^Channel:/ })
  ).not.toBeInTheDocument()
})

it('offers the full model identifier in details without changing tap to copy', async () => {
  renderLogs({ logs: [{ ...log, other: '{}' }] })
  const details = screen.getByTitle('Click to view full details')
  expect(details).toHaveTextContent('Details')
  await userEvent.click(details)
  await waitFor(() => {
    const dialog = screen.getByRole('dialog', { name: /Log Details/ })
    expect(within(dialog).getByText(longName)).toBeVisible()
  })
})

it('omits unused token and throughput placeholders for async jobs', () => {
  renderLogs({
    logs: [
      {
        ...log,
        prompt_tokens: 0,
        completion_tokens: 0,
        other: JSON.stringify({ is_task: true }),
      },
    ],
  })
  expect(screen.getByText('Async')).toBeVisible()
  expect(screen.queryByText('Input')).not.toBeInTheDocument()
  const timing = screen
    .getByRole('button', { name: /^Time:/ })
    .closest('[data-slot="log-time-and-timing"]')
  expect(within(timing as HTMLElement).queryByText('—')).not.toBeInTheDocument()
})

it('labels a task whose result was returned in the response as synchronous', () => {
  renderLogs({
    logs: [
      {
        ...log,
        prompt_tokens: 0,
        completion_tokens: 0,
        other: JSON.stringify({ is_task: true, task_sync: true }),
      },
    ],
  })
  expect(screen.getByText('Sync')).toBeVisible()
  expect(screen.queryByText('Async')).not.toBeInTheDocument()
})

it('shows mapped model names in full when inspecting a mobile model badge', async () => {
  const user = userEvent.setup()
  renderLogs({
    logs: [
      {
        ...log,
        other: JSON.stringify({
          is_model_mapped: true,
          upstream_model_name:
            'provider-production-mapped-model-with-a-long-name',
        }),
      },
    ],
  })
  await user.click(screen.getByRole('button', { name: `Model: ${longName}` }))
  const dialog = await screen.findByRole('dialog', { name: 'Model' })
  expect(within(dialog).getByText('Actual Model')).toBeVisible()
  expect(
    within(dialog).getByText(
      'provider-production-mapped-model-with-a-long-name'
    )
  ).toBeVisible()
})

it('shows loading placeholders without displaying stale log fields', () => {
  renderLogs({ loading: true })
  expect(screen.getByRole('status', { name: 'Loading' })).toHaveAttribute(
    'aria-busy',
    'true'
  )
  expect(
    screen.queryByRole('button', { name: /^Model:/ })
  ).not.toBeInTheDocument()
})
