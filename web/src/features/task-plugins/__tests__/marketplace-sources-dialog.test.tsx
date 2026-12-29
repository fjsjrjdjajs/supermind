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
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'

import { MarketplaceSourcesDialog } from '../components/marketplace-sources-dialog'

test('keeps a newly entered source until its removal is confirmed', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity } },
  })
  client.setQueryData(
    ['task-plugin-marketplace-sources'],
    [{ name: 'First', index_url: 'https://first.example/index.json' }]
  )
  const user = userEvent.setup()
  const onOpenChange = vi.fn()
  render(
    <QueryClientProvider client={client}>
      <MarketplaceSourcesDialog open onOpenChange={onOpenChange} />
    </QueryClientProvider>
  )
  await user.click(screen.getByRole('button', { name: 'Add source' }))
  await user.type(screen.getAllByLabelText('Source name')[1], 'Draft')
  await user.type(
    screen.getAllByLabelText('Source address')[1],
    'https://draft.example/index.json'
  )
  await user.keyboard('{Escape}')
  const warning = await screen.findByRole('alertdialog')
  await user.click(within(warning).getByRole('button', { name: 'Cancel' }))
  expect(onOpenChange).not.toHaveBeenCalled()
  expect(screen.getAllByLabelText('Source name')[1]).toHaveValue('Draft')
  expect(screen.getAllByLabelText('Source address')[1]).toHaveValue(
    'https://draft.example/index.json'
  )
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  await user.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', {
      name: 'Discard changes',
    })
  )
  expect(onOpenChange).toHaveBeenCalledWith(false)
  expect(client.getMutationCache().getAll()).toHaveLength(0)
  client.clear()
})
