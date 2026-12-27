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
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { expect, test, vi } from 'vitest'

import { Button } from '@/components/ui/button'
import en from '@/i18n/locales/en.json'
import ru from '@/i18n/locales/ru.json'

import { useDataTable } from '../../hooks/use-data-table'
import { DataTableBulkActions } from '../bulk-actions'

const rows = [{ id: 1 }, { id: 2 }, { id: 3 }]

function SelectedRows({ pending = false }: { pending?: boolean }) {
  const { table } = useDataTable({
    data: rows,
    columns: [{ accessorKey: 'id' }],
    enableRowSelection: true,
    isPlaceholderData: pending,
    getRowId: (row) => String(row.id),
    initialRowSelection: { '1': true, '2': true, '3': true },
  })
  return (
    <DataTableBulkActions table={table}>
      <Button type='button' disabled>
        Unavailable
      </Button>
      <Button type='button'>Copy</Button>
    </DataTableBulkActions>
  )
}

test.each([
  ['en', '3 selected'],
  ['ru', 'Выбрано: 3'],
])(
  'the selection count reads as one phrase in %s: %s',
  async (language, expected) => {
    const i18n = createInstance()
    await i18n.init({
      lng: language,
      fallbackLng: false,
      nsSeparator: false,
      resources: { en, ru },
      interpolation: { escapeValue: false },
    })

    render(
      <I18nextProvider i18n={i18n}>
        <SelectedRows />
      </I18nextProvider>
    )

    expect(screen.getByRole('toolbar')).toHaveAccessibleDescription(expected)
  }
)

test('bulk actions wait for a page transition while keeping the selection visible', () => {
  const view = render(<SelectedRows />)
  const toolbar = screen.getByRole('toolbar')
  expect(toolbar).not.toHaveAttribute('inert')
  view.rerender(<SelectedRows pending />)
  expect(toolbar).toHaveAttribute('inert')
  expect(toolbar).toHaveAttribute('aria-busy', 'true')
  view.rerender(<SelectedRows />)
  expect(screen.getByRole('toolbar')).not.toHaveAttribute('inert')
})

test('keyboard navigation in a sticky toolbar keeps the table in place and skips disabled actions', async () => {
  const user = userEvent.setup()
  render(<SelectedRows />)
  const toolbar = screen.getByRole('toolbar')
  toolbar.style.position = 'sticky'
  const clear = screen.getByRole('button', { name: 'Clear selection' })
  const copy = screen.getByRole('button', { name: 'Copy' })
  const focus = vi.spyOn(copy, 'focus')
  clear.focus()
  await user.keyboard('{ArrowRight}')
  expect(copy).toHaveFocus()
  expect(focus).toHaveBeenLastCalledWith({ preventScroll: true })
  await user.keyboard('{Home}')
  expect(clear).toHaveFocus()
  await user.keyboard('{End}')
  expect(copy).toHaveFocus()
  await user.keyboard('{ArrowLeft}')
  expect(clear).toHaveFocus()
})
