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
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect, useState } from 'react'
import { afterEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import { fetchModels } from '../../api'
import { channelSchema } from '../../types'
import { ChannelsProvider, useChannels } from '../channels-provider'
import { FetchModelsDialog } from '../dialogs/fetch-models-dialog'
import { UpstreamModelSelection } from '../upstream-model-selection'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

test.each([
  {
    result: 'nonempty',
    models: ['gpt-existing', 'gpt-new'],
    removedCount: 1,
    savedModels: ['gpt-existing', 'alias', 'gpt-new'],
  },
  {
    result: 'empty',
    models: [],
    removedCount: 2,
    savedModels: ['alias'],
  },
])(
  'removed models stay available after batch deselection with a $result upstream list and only checked models are saved',
  async ({ models, removedCount, savedModels }) => {
    vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: models },
    })
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const select = vi.fn()
    const close = vi.fn()
    const user = userEvent.setup()
    const view = render(
      <QueryClientProvider client={client}>
        <ChannelsProvider>
          <FetchModelsDialog
            open
            onOpenChange={close}
            onModelsSelected={select}
            existingModelsOverride={['gpt-existing', 'alias', 'manual-model']}
            redirectSourceModels={['alias']}
            customFetcher={async () =>
              (
                await fetchModels({
                  type: 1,
                  base_url: 'https://example.com',
                  key: 'test-key',
                })
              ).data ?? []
            }
          />
        </ChannelsProvider>
      </QueryClientProvider>
    )
    const removedTab = await screen.findByRole('tab', {
      name: `Removed Models (${removedCount})`,
    })
    if (models.length > 0) {
      await user.click(screen.getByRole('checkbox', { name: 'gpt-new' }))
    }
    await user.click(removedTab)
    expect(
      screen.queryByRole('checkbox', { name: 'alias' })
    ).not.toBeInTheDocument()
    await user.click(
      screen.getByRole('checkbox', { name: 'Select all models in Removed' })
    )
    expect(removedTab).toHaveAttribute('aria-selected', 'true')
    const manualModel = screen.getByRole('checkbox', { name: 'manual-model' })
    expect(manualModel).not.toBeChecked()
    await user.click(manualModel)
    expect(manualModel).toBeChecked()
    await user.click(manualModel)
    expect(manualModel).not.toBeChecked()
    expect(
      screen.getByRole('tab', { name: `Removed Models (${removedCount})` })
    ).toHaveAttribute('aria-selected', 'true')
    expect(select).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Apply' }))
    expect(select).toHaveBeenCalledWith(savedModels)
    expect(close).toHaveBeenCalledWith(false)
    view.unmount()
    client.clear()
  }
)

function InlineSelection() {
  const [selected, setSelected] = useState(['manual-model'])
  return (
    <>
      <UpstreamModelSelection
        models={['gpt-one', 'gpt-two', 'another-model']}
        selected={selected}
        existingModels={[]}
        showChanges={false}
        onChange={setSelected}
      />
      <output aria-label='Selected models'>{selected.join(',')}</output>
    </>
  )
}

test('category headers keep a transparent background while expanding and collapsing without changing selection', async () => {
  const user = userEvent.setup()
  render(<InlineSelection />)
  const header = screen.getByRole('button', { name: /^OpenAI \(2\)/ })

  expect(header).toHaveAttribute('aria-expanded', 'true')
  expect(header).toHaveClass(
    'aria-expanded:bg-transparent',
    'hover:bg-transparent'
  )
  await user.click(header)
  expect(header).toHaveAttribute('aria-expanded', 'false')
  expect(
    screen.queryByRole('checkbox', { name: 'gpt-one' })
  ).not.toBeInTheDocument()
  await user.keyboard('{Enter}')
  expect(header).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByRole('checkbox', { name: 'gpt-one' })).toBeVisible()
  expect(header).toHaveFocus()
  expect(screen.getByLabelText('Selected models')).toHaveTextContent(
    'manual-model'
  )
})

test('the matching-model action only appears for a nonblank search and disappears when cleared', async () => {
  const user = userEvent.setup()
  render(<InlineSelection />)
  const search = screen.getByRole('textbox', { name: 'Search models' })
  expect(
    screen.queryByRole('button', { name: 'Select all matching models' })
  ).not.toBeInTheDocument()

  await user.type(search, '  ')
  expect(
    screen.queryByRole('button', { name: 'Select all matching models' })
  ).not.toBeInTheDocument()

  await user.type(search, 'gpt-')
  expect(
    screen.getByRole('button', { name: 'Select all matching models' })
  ).toBeEnabled()
  await user.clear(search)
  expect(
    screen.queryByRole('button', { name: 'Select all matching models' })
  ).not.toBeInTheDocument()

  await user.type(search, 'missing')
  expect(
    screen.getByRole('button', { name: 'Select all matching models' })
  ).toBeDisabled()
})

test('selecting search results adds only matching models and retains the manual selection', async () => {
  const user = userEvent.setup()
  render(<InlineSelection />)
  await user.type(
    screen.getByRole('textbox', { name: 'Search models' }),
    'gpt-'
  )
  await user.click(
    screen.getByRole('button', { name: 'Select all matching models' })
  )
  expect(screen.getByLabelText('Selected models')).toHaveTextContent(
    'manual-model,gpt-one,gpt-two'
  )
  expect(
    screen.queryByRole('checkbox', { name: 'another-model' })
  ).not.toBeInTheDocument()
  await user.click(screen.getByRole('checkbox', { name: 'gpt-one' }))
  expect(screen.getByLabelText('Selected models')).toHaveTextContent(
    'manual-model,gpt-two'
  )
})

test('the redirect action appears per model only when a handler is provided and reports the model without toggling it', async () => {
  const user = userEvent.setup()
  const onRedirect = vi.fn()
  const view = render(
    <UpstreamModelSelection
      models={['gpt-one']}
      selected={[]}
      existingModels={[]}
      showChanges={false}
      onChange={() => undefined}
    />
  )
  expect(
    screen.queryByRole('button', { name: 'Redirect gpt-one' })
  ).not.toBeInTheDocument()

  view.rerender(
    <UpstreamModelSelection
      models={['gpt-one']}
      selected={[]}
      existingModels={[]}
      showChanges={false}
      onChange={() => undefined}
      onRedirectModel={onRedirect}
    />
  )
  await user.click(screen.getByRole('button', { name: 'Redirect gpt-one' }))
  expect(onRedirect).toHaveBeenCalledWith('gpt-one')
  expect(screen.getByRole('checkbox', { name: 'gpt-one' })).not.toBeChecked()
})

test('models published under another name show that name as a badge next to the row', () => {
  render(
    <UpstreamModelSelection
      models={['gpt-4o-all', 'o3']}
      selected={[]}
      existingModels={[]}
      showChanges={false}
      onChange={() => undefined}
      aliases={{ 'gpt-4o-all': 'gpt-4o' }}
    />
  )
  expect(screen.getByLabelText('Published as gpt-4o')).toHaveTextContent(
    'gpt-4o'
  )
  expect(screen.queryByLabelText(/Published as o3/)).not.toBeInTheDocument()
})

test('long model names remain fully labeled and selectable in a container-responsive list', async () => {
  const user = userEvent.setup()
  const model = 'gpt-4.1-mini-deployment-with-a-long-region-name-2025-04-14'
  const onChange = vi.fn()
  render(
    <UpstreamModelSelection
      models={[model]}
      selected={[]}
      existingModels={[]}
      showChanges={false}
      onChange={onChange}
    />
  )
  const checkbox = screen.getByRole('checkbox', { name: model })
  const category = checkbox.closest('[data-slot="collapsible"]')
  expect(category).toHaveClass('@container')
  const grid = checkbox.parentElement?.parentElement
  expect(grid).toHaveClass('@lg:grid-cols-2')
  expect(grid).not.toHaveClass('sm:grid-cols-2')
  expect(screen.getByText(model)).toBeVisible()
  await user.click(checkbox)
  expect(onChange).toHaveBeenCalledWith([model])
})

function StandaloneFetch({ id }: { id: number }) {
  const { setCurrentRow } = useChannels()
  useEffect(() => {
    setCurrentRow(
      channelSchema.parse({
        id,
        name: `Channel ${id}`,
        type: 1,
        status: 1,
        models: `model-${id}`,
        key: '',
        created_time: 1,
        test_time: 0,
        response_time: 0,
        balance_updated_time: 0,
      })
    )
  }, [id, setCurrentRow])
  return <FetchModelsDialog open onOpenChange={vi.fn()} />
}

test('standalone selection ignores a previous channel response and prevents an empty save', async () => {
  const client = new QueryClient()
  const user = userEvent.setup()
  let release!: () => void
  const pause = new Promise<void>((done) => {
    release = done
  })
  const get = vi.spyOn(api, 'get').mockImplementation(async (url) => {
    const id = url.split('/').at(-1)
    if (id === '1') await pause
    return { data: { success: true, data: [`model-${id}`] } }
  })
  const update = vi.spyOn(api, 'put')
  const view = (id: number) => (
    <QueryClientProvider client={client}>
      <ChannelsProvider>
        <StandaloneFetch id={id} />
      </ChannelsProvider>
    </QueryClientProvider>
  )
  const { rerender } = render(view(1))
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith(
      '/api/channel/fetch_models/1',
      expect.anything()
    )
  )
  rerender(view(2))
  expect(await screen.findByRole('checkbox', { name: 'model-2' })).toBeChecked()
  await act(async () => release())
  expect(screen.queryByRole('checkbox', { name: 'model-1' })).toBeNull()
  const current = screen.getByRole('checkbox', { name: 'model-2' })
  const save = screen.getByRole('button', { name: 'Save' })
  await user.click(current)
  expect(save).toBeDisabled()
  expect(screen.getByText('Pick at least one model')).toBeVisible()
  expect(update).not.toHaveBeenCalled()
  await user.click(current)
  expect(save).toBeEnabled()
})
