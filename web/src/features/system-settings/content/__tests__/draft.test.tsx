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
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { expect, test, vi } from 'vitest'

import { getAnnouncementKey } from '@/hooks/use-notifications'
import ru from '@/i18n/locales/ru.json'
import { api } from '@/lib/api'

import { AnnouncementsSection } from '../announcements-section'
import { FAQSection } from '../faq-section'

vi.mock('../../components/form-navigation-guard', () => ({
  FormNavigationGuard: () => null,
}))

async function editFAQ() {
  const client = new QueryClient()
  const view = (data: string) => (
    <QueryClientProvider client={client}>
      <FAQSection enabled data={data} />
    </QueryClientProvider>
  )
  const { rerender } = render(view('[]'))
  fireEvent.click(screen.getByRole('button', { name: 'Add FAQ' }))
  fireEvent.change(await screen.findByLabelText('Question'), {
    target: { value: 'Local question' },
  })
  fireEvent.change(screen.getByLabelText('Answer'), {
    target: { value: 'Local answer' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Add' }))
  await screen.findByText('Local question')
  return (question: string) =>
    rerender(
      view(JSON.stringify([{ id: 1, question, answer: 'Updated answer' }]))
    )
}

test('a background refresh preserves the local FAQ draft until it is saved', async () => {
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const refresh = await editFAQ()
  refresh('Remote question')
  expect(screen.getByText('Local question')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
  )
  expect(put).toHaveBeenCalledWith(
    '/api/option/',
    expect.objectContaining({
      value: expect.stringContaining('Local question'),
      expected_value: '[]',
    })
  )
  refresh('Latest question')
  expect(await screen.findByText('Latest question')).toBeVisible()
})

test('repeated clicks save the list once and failure keeps the draft for retry', async () => {
  let finish!: () => void
  const pending = new Promise<void>((resolve) => {
    finish = resolve
  })
  const put = vi
    .spyOn(api, 'put')
    .mockImplementationOnce(async () => {
      await pending
      return { data: { success: false, message: 'Save failed' } }
    })
    .mockResolvedValue({ data: { success: true } })
  await editFAQ()
  const save = screen.getByRole('button', { name: 'Save' })
  fireEvent.click(save)
  fireEvent.click(save)
  await waitFor(() => expect(put).toHaveBeenCalled())
  expect(put).toHaveBeenCalledTimes(1)
  finish()
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
  )
  expect(screen.getByText('Local question')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(put).toHaveBeenCalledTimes(2))
  expect(put.mock.calls[1]).toEqual(put.mock.calls[0])
})

test('editing a FAQ draft asks before discarding and preserves both fields on Stay', async () => {
  const user = userEvent.setup()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <FAQSection enabled data='[]' />
    </QueryClientProvider>
  )
  await user.click(screen.getByRole('button', { name: 'Add FAQ' }))
  const editor = await screen.findByRole('dialog')
  await user.type(within(editor).getByLabelText('Question'), 'A question')
  await user.type(within(editor).getByLabelText('Answer'), 'An answer')
  await user.keyboard('{Escape}')
  await user.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', {
      name: 'Stay',
    })
  )
  expect(within(editor).getByLabelText('Question')).toHaveValue('A question')
  expect(within(editor).getByLabelText('Answer')).toHaveValue('An answer')
  await user.click(within(editor).getByRole('button', { name: 'Cancel' }))
  await user.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', {
      name: 'Discard changes',
    })
  )
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
})

test('publishing a replacement retains old read markers while assigning a fresh ID', async () => {
  const legacy = {
    content: 'Legacy',
    publishDate: '2022-01-01',
    type: 'default',
  }
  const old = { ...legacy, id: 1, content: 'Older numeric ID' }
  const duplicate = { ...old, content: 'Another imported announcement' }
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const client = new QueryClient()
  const view = (data: string) => (
    <QueryClientProvider client={client}>
      <AnnouncementsSection enabled data={data} />
    </QueryClientProvider>
  )
  const { rerender } = render(view(JSON.stringify([old, legacy, duplicate])))
  const user = userEvent.setup()
  const publish = async () => {
    await user.click(screen.getByRole('button', { name: 'Add Announcement' }))
    const editor = within(await screen.findByRole('dialog'))
    fireEvent.change(editor.getByLabelText('Content'), {
      target: { value: 'New announcement' },
    })
    await user.click(editor.getByRole('button', { name: 'Add' }))
    const save = screen.getByRole('button', { name: 'Save' })
    await user.click(save)
    await waitFor(() => expect(save).toBeDisabled())
    const payload = put.mock.lastCall?.[1] as { value: string }
    return JSON.parse(payload.value) as {
      id: string | number
      content: string
    }[]
  }
  const [original, migrated, imported, published] = await publish()
  expect(getAnnouncementKey(original)).toBe('id:1')
  expect(getAnnouncementKey(migrated)).toBe(getAnnouncementKey(legacy))
  expect(imported.id).not.toBe(original.id)
  expect(getAnnouncementKey(imported)).toBe(getAnnouncementKey(duplicate))
  expect(published.id).toEqual(expect.any(String))
  rerender(view('[]'))
  const replacement = await publish()
  expect(replacement[0].id).not.toBe(published.id)
  expect(getAnnouncementKey(replacement[0])).not.toBe('id:1')
})

test('explains the inclusive announcement limits in Russian', async () => {
  const language = createInstance()
  await language.init({ lng: 'ru', resources: { ru } })
  render(
    <I18nextProvider i18n={language}>
      <QueryClientProvider client={new QueryClient()}>
        <AnnouncementsSection enabled data='[]' />
      </QueryClientProvider>
    </I18nextProvider>
  )
  const user = userEvent.setup()
  await user.click(
    screen.getByRole('button', { name: language.t('Add Announcement') })
  )
  const editor = within(await screen.findByRole('dialog'))
  const submit = editor.getByRole('button', { name: language.t('Add') })
  await user.click(submit)
  expect(await editor.findByText('Введите текст объявления')).toBeVisible()
  const content = editor.getByLabelText(language.t('Content'))
  const extra = editor.getByLabelText(language.t('Extra Notes (Optional)'))
  fireEvent.change(content, { target: { value: 'Я'.repeat(501) } })
  fireEvent.change(extra, { target: { value: 'А'.repeat(101) } })
  expect(
    await editor.findByText(
      'Лимит символов — 500. Введено 501, сверх лимита — 1.'
    )
  ).toBeVisible()
  expect(
    await editor.findByText(
      'Лимит символов — 100. Введено 101, сверх лимита — 1.'
    )
  ).toBeVisible()
  fireEvent.change(content, { target: { value: 'Я'.repeat(500) } })
  fireEvent.change(extra, { target: { value: 'А'.repeat(100) } })
  await user.click(submit)
  expect(
    await screen.findByRole('checkbox', {
      name: language.t('Select {{name}}', { name: 'Я'.repeat(500) }),
    })
  ).toBeVisible()
})

test('validates required FAQ fields and inclusive limits in Russian', async () => {
  const language = createInstance()
  await language.init({ lng: 'ru', resources: { ru } })
  render(
    <I18nextProvider i18n={language}>
      <QueryClientProvider client={new QueryClient()}>
        <FAQSection enabled data='[]' />
      </QueryClientProvider>
    </I18nextProvider>
  )
  await userEvent.click(
    screen.getByRole('button', { name: language.t('Add FAQ') })
  )
  const editor = within(await screen.findByRole('dialog'))
  const submit = editor.getByRole('button', { name: language.t('Add') })
  await userEvent.click(submit)
  expect(await editor.findByText('Введите вопрос')).toBeVisible()
  expect(await editor.findByText('Введите ответ')).toBeVisible()
  const question = editor.getByLabelText(language.t('Question'))
  const answer = editor.getByLabelText(language.t('Answer'))
  fireEvent.change(question, { target: { value: 'Я'.repeat(201) } })
  fireEvent.change(answer, { target: { value: 'Я'.repeat(1001) } })
  expect(
    await editor.findByText(
      'Лимит символов — 200. Введено 201, сверх лимита — 1.'
    )
  ).toBeVisible()
  expect(
    await editor.findByText(
      'Лимит символов — 1 000. Введено 1 001, сверх лимита — 1.'
    )
  ).toBeVisible()
  fireEvent.change(question, { target: { value: 'Я'.repeat(200) } })
  fireEvent.change(answer, { target: { value: 'Я'.repeat(1000) } })
  await userEvent.click(submit)
  expect(
    await screen.findByRole('checkbox', {
      name: language.t('Select {{name}}', { name: 'Я'.repeat(200) }),
    })
  ).toBeVisible()
})

test('a refresh during editing cannot replace the original row snapshot or discard a conflicted draft', async () => {
  const put = vi.spyOn(api, 'put').mockRejectedValue({
    response: {
      status: 409,
      data: { success: false, message: 'List changed' },
    },
  })
  const client = new QueryClient()
  const original = JSON.stringify([
    { id: 1, question: 'Question one', answer: 'Original' },
  ])
  const view = (data: string) => (
    <QueryClientProvider client={client}>
      <FAQSection enabled data={data} />
    </QueryClientProvider>
  )
  const { rerender } = render(view(original))
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'Edit' }))
  const answer = await screen.findByLabelText('Answer')
  fireEvent.change(answer, { target: { value: 'My draft' } })
  rerender(view(original.replace('Original', 'Newer answer')))
  await user.click(screen.getByRole('button', { name: 'Apply' }))
  await user.click(screen.getByRole('button', { name: 'Save' }))
  expect(
    await screen.findByRole('link', { name: 'Open latest version' })
  ).toHaveAttribute('target', '_blank')
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
  expect(put).toHaveBeenCalledWith(
    '/api/option/',
    expect.objectContaining({
      expected_value: original,
      value: expect.stringContaining('My draft'),
    })
  )
  expect(screen.getByText('My draft')).toBeVisible()
})
