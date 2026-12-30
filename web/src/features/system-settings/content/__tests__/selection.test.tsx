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
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { expect, test, vi } from 'vitest'

import { AnnouncementsSection } from '../announcements-section'
import { ApiInfoSection } from '../api-info-section'
import { FAQSection } from '../faq-section'
import { UptimeKumaSection } from '../uptime-kuma-section'

vi.mock('../../components/form-navigation-guard', () => ({
  FormNavigationGuard: () => null,
}))

async function deleteFromRow(label: string) {
  const row = screen.getByRole('row', { name: new RegExp(label) })
  await userEvent.click(within(row).getByRole('button', { name: 'Open menu' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }))
  await confirmDelete()
}

async function confirmDelete() {
  const dialog = await screen.findByRole('alertdialog')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
}

const faqRow = (id: number, question: string) => ({
  id,
  question,
  answer: 'Answer',
})

const sections = [
  {
    add: 'Add FAQ',
    Section: FAQSection,
    row: faqRow,
    fields: [
      ['Question', 'Gamma'],
      ['Answer', 'Answer'],
    ],
  },
  {
    add: 'Add Announcement',
    Section: AnnouncementsSection,
    row: (id: number, content: string) => ({
      id,
      content,
      publishDate: '2026-01-01',
      type: 'default',
    }),
    fields: [['Content', 'Gamma']],
  },
  {
    add: 'Add API',
    Section: ApiInfoSection,
    row: (id: number, route: string) => ({
      id,
      route,
      url: 'https://api.example.invalid',
      color: 'blue',
      description: 'Address',
    }),
    fields: [
      ['Route Description', 'Gamma'],
      ['API URL', 'https://api.example.invalid'],
      ['Description', 'Address'],
    ],
  },
  {
    add: 'Add Group',
    Section: UptimeKumaSection,
    row: (id: number, categoryName: string) => ({
      id,
      categoryName,
      url: 'https://status.example.invalid',
      slug: 'status',
    }),
    fields: [
      ['Category Name', 'Gamma'],
      ['Uptime Kuma URL', 'https://status.example.invalid'],
      ['Status Page Slug', 'status'],
    ],
  },
]

test.each(sections)(
  '$add keeps the draft after Escape, until discard is confirmed',
  async ({ Section, add, fields }) => {
    const user = userEvent.setup()
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Section enabled data='[]' />
      </QueryClientProvider>
    )
    await user.click(screen.getByRole('button', { name: add }))
    const [label, value] = fields[0]
    const field = within(await screen.findByRole('dialog')).getByLabelText(
      label
    )
    await user.type(field, value)
    await user.keyboard('{Escape}')
    await user.click(await screen.findByRole('button', { name: 'Stay' }))
    expect(field).toHaveValue(value)
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await user.click(
      await screen.findByRole('button', { name: 'Discard changes' })
    )
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: add }))
    expect(
      within(await screen.findByRole('dialog')).getByLabelText(label)
    ).toHaveValue('')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  }
)

test.each(sections)(
  '$add leaves the replacement unselected after a row-menu deletion',
  async ({ Section, row, add, fields }) => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Section
          enabled
          data={JSON.stringify([row(1, 'Alpha'), row(2, 'Beta')])}
        />
      </QueryClientProvider>
    )
    const actions = screen.getByRole('group', { name: 'Actions' })
    expect(within(actions).getByRole('button', { name: add })).toBeEnabled()
    expect(within(actions).getByRole('button', { name: 'Save' })).toBeDisabled()
    expect(
      within(actions).getByRole('switch', { name: 'Enabled' })
    ).toBeChecked()
    const beta = screen.getByRole('row', { name: /Beta/ })
    await userEvent.click(within(beta).getByRole('checkbox'))
    await deleteFromRow('Beta')
    expect(screen.queryByRole('row', { name: /Beta/ })).not.toBeInTheDocument()
    expect(
      within(screen.getAllByRole('columnheader')[0]).getByRole('checkbox')
    ).not.toBeChecked()
    expect(screen.getByRole('button', { name: 'Delete (0)' })).toBeDisabled()

    await userEvent.click(screen.getByRole('button', { name: add }))
    const dialog = within(await screen.findByRole('dialog'))
    for (const [label, value] of fields) {
      fireEvent.change(dialog.getByLabelText(label), { target: { value } })
    }
    await userEvent.click(dialog.getByRole('button', { name: 'Add' }))
    expect(
      within(await screen.findByRole('row', { name: /Gamma/ })).getByRole(
        'checkbox'
      )
    ).not.toBeChecked()
    expect(screen.getByRole('button', { name: 'Delete (0)' })).toBeDisabled()
  }
)

test.each(sections)(
  '$add keeps imported rows independent when IDs repeat or are missing',
  async ({ Section, row }) => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Section
          enabled
          data={JSON.stringify([
            row(0, 'Alpha'),
            row(0, 'Beta'),
            { ...row(3, 'Gamma'), id: undefined },
            row(3, 'Delta'),
          ])}
        />
      </QueryClientProvider>
    )
    const alpha = screen.getByRole('row', { name: /Alpha/ })
    await userEvent.click(within(alpha).getByRole('checkbox'))
    await deleteFromRow('Beta')
    await deleteFromRow('Gamma')
    expect(screen.queryByRole('row', { name: /Beta|Gamma/ })).toBeNull()
    expect(
      within(screen.getByRole('row', { name: /Alpha/ })).getByRole('checkbox')
    ).toBeChecked()
    expect(screen.getByRole('row', { name: /Delta/ })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Delete (1)' })).toBeEnabled()
  }
)

test('row and bulk deletion preserve exactly the remaining checked FAQs', async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <FAQSection
        enabled
        data={JSON.stringify([
          faqRow(1, 'Alpha'),
          faqRow(2, 'Beta'),
          faqRow(3, 'Gamma'),
        ])}
      />
    </QueryClientProvider>
  )
  expect(
    screen.getByRole('checkbox', { name: 'Select all questions' })
  ).toBeVisible()
  expect(screen.getByRole('checkbox', { name: 'Select Alpha' })).toBeVisible()
  for (const label of ['Alpha', 'Gamma']) {
    await userEvent.click(
      within(screen.getByRole('row', { name: new RegExp(label) })).getByRole(
        'checkbox'
      )
    )
  }
  await deleteFromRow('Beta')
  expect(screen.getByRole('button', { name: 'Delete (2)' })).toBeEnabled()
  await deleteFromRow('Gamma')
  expect(
    within(screen.getByRole('row', { name: /Alpha/ })).getByRole('checkbox')
  ).toBeChecked()
  await userEvent.click(screen.getByRole('button', { name: 'Delete (1)' }))
  await confirmDelete()
  expect(screen.queryByRole('row', { name: /Alpha/ })).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Delete (0)' })).toBeDisabled()
})

test('refreshing saved FAQs clears selection before a removed ID is reused', async () => {
  const client = new QueryClient()
  const view = (rows: ReturnType<typeof faqRow>[]) => (
    <StrictMode>
      <QueryClientProvider client={client}>
        <FAQSection enabled data={JSON.stringify(rows)} />
      </QueryClientProvider>
    </StrictMode>
  )
  const { rerender } = render(view([faqRow(1, 'Alpha')]))
  await userEvent.click(
    within(screen.getByRole('row', { name: /Alpha/ })).getByRole('checkbox')
  )
  rerender(view([]))
  expect(screen.getByRole('button', { name: 'Delete (0)' })).toBeDisabled()
  rerender(view([faqRow(1, 'Replacement')]))
  expect(
    within(screen.getByRole('row', { name: /Replacement/ })).getByRole(
      'checkbox'
    )
  ).not.toBeChecked()
})

test('the API editor accepts a query after the host and rejects unsupported addresses before adding to the draft', async () => {
  const user = userEvent.setup()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ApiInfoSection enabled data='[]' />
    </QueryClientProvider>
  )
  await user.click(screen.getByRole('button', { name: 'Add API' }))
  const modal = within(await screen.findByRole('dialog'))
  for (const [name, value] of [
    ['Route Description', 'EU'],
    ['Description', 'Region'],
  ]) {
    fireEvent.change(modal.getByLabelText(name), { target: { value } })
  }
  const input = modal.getByLabelText('API URL')
  for (const url of [
    'ftp://host.net/',
    'https://user@example.com',
    'https://bad_address.net',
    'https://host/%zz',
    'https://host/%zz/../v1',
    'https://host?region=eu#%zz',
    'https://host/a\tb',
  ]) {
    fireEvent.change(input, { target: { value: url } })
    await user.click(modal.getByRole('button', { name: 'Add' }))
    expect(input).toBeInvalid()
  }
  fireEvent.change(input, {
    target: { value: 'https://gateway.example.invalid?region=eu' },
  })
  await user.click(modal.getByRole('button', { name: 'Add' }))
  expect(await screen.findByText('EU')).toBeVisible()
})

test('checks route and description length while editing, before the entry can reach the draft', async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ApiInfoSection enabled data='[]' />
    </QueryClientProvider>
  )
  await userEvent.click(screen.getByRole('button', { name: 'Add API' }))
  const modal = within(await screen.findByRole('dialog'))
  fireEvent.change(modal.getByLabelText('API URL'), {
    target: { value: 'https://example.com' },
  })
  for (const [label, limit] of [
    ['Route Description', 100],
    ['Description', 200],
  ] as const) {
    const field = modal.getByLabelText(label)
    fireEvent.change(field, { target: { value: '🚀'.repeat(limit + 1) } })
    expect(field).toBeInvalid()
    expect(field).toHaveAccessibleDescription(
      new RegExp(`Maximum ${limit} characters`)
    )
  }
  await userEvent.click(modal.getByRole('button', { name: 'Add' }))
  expect(screen.getByRole('dialog')).toBeVisible()
})

test('editing an API shortcut preserves its saved custom color until a named color is chosen', async () => {
  const user = userEvent.setup()
  const shortcut = {
    id: 1,
    route: 'EU',
    url: 'https://eu.example.com',
    description: 'Region',
    color: 'ocean',
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ApiInfoSection enabled data={JSON.stringify([shortcut])} />
    </QueryClientProvider>
  )

  await user.click(screen.getByRole('button', { name: 'Edit' }))
  const firstEdit = within(await screen.findByRole('dialog'))
  await user.type(firstEdit.getByLabelText('Description'), ' 2')
  await user.click(firstEdit.getByRole('button', { name: 'Apply' }))
  expect(await screen.findByText('Region 2')).toBeVisible()
  expect(screen.getByText('ocean')).toBeVisible()

  await user.click(screen.getByRole('button', { name: 'Edit' }))
  const nextEdit = within(await screen.findByRole('dialog'))
  await user.click(nextEdit.getByRole('combobox', { name: 'Badge Color' }))
  await user.click(await screen.findByRole('option', { name: 'Violet' }))
  await user.click(nextEdit.getByRole('button', { name: 'Apply' }))
  expect(await screen.findByText('Violet')).toBeVisible()
})

test('hides Extra after the last announcement with a note is deleted', async () => {
  const base = { type: 'default', publishDate: '2026-01-01' }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AnnouncementsSection
        enabled
        data={JSON.stringify([
          { ...base, id: 1, content: 'Alpha', extra: '  ' },
          { ...base, id: 2, content: 'Beta', extra: 'Release notes' },
        ])}
      />
    </QueryClientProvider>
  )
  expect(screen.getByRole('columnheader', { name: 'Extra' })).toBeVisible()
  expect(screen.getByRole('cell', { name: 'Release notes' })).toBeVisible()
  await deleteFromRow('Beta')
  expect(screen.queryByRole('columnheader', { name: 'Extra' })).toBeNull()
})
