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
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { CanceledError } from 'axios'
import type { ReactNode } from 'react'
import { useForm } from 'react-hook-form'
import { toast } from 'sonner'
import { expect, test, vi } from 'vitest'

import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'

import { SettingsPageProvider } from '../components/settings-page-context'
import { DashboardSection } from '../content/dashboard-section'
import { DrawingSettingsSection } from '../content/drawing-settings-section'
import { useResetForm } from '../hooks/use-reset-form'
import { useSettingsForm } from '../hooks/use-settings-form'
import { useUpdateOption } from '../hooks/use-update-option'
import { WorkerSettingsSection } from '../integrations/worker-settings-section'

test('saving a legal document immediately refreshes the settings, public flags and cached document', async () => {
  const client = new QueryClient()
  const key = 'legal.user_agreement'
  const options = { success: true, data: [{ key, value: 'previous' }] }
  client.setQueryData(['system-options'], options)
  client.setQueryData(['user-agreement'], 'previous')
  client.setQueryData(['status'], { user_agreement_enabled: false })
  vi.spyOn(api, 'put').mockResolvedValue({ data: { success: true } })
  const { result } = renderHook(useUpdateOption, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  })
  await act(() => result.current.mutateAsync({ key, value: 'updated' }))
  expect(client.getQueryData(['system-options'])).toEqual({
    ...options,
    data: [{ key, value: 'updated' }],
  })
  expect(client.getQueryState(['user-agreement'])?.isInvalidated).toBe(true)
  expect(client.getQueryState(['status'])?.isInvalidated).toBe(true)
})

test('a partially failed save reports the error without confirming success', async () => {
  const client = new QueryClient()
  const success = vi.spyOn(toast, 'success')
  const error = vi.spyOn(toast, 'error')
  const onSaved = vi.fn()
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValueOnce({ data: { success: true } })
    .mockResolvedValueOnce({
      data: { success: false, message: 'Could not save groups' },
    })
  const { result } = renderHook(useUpdateOption, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  })
  await act(async () => {
    await expect(
      result.current.saveOptions(
        [
          { key: 'GroupRatio', value: '{}' },
          { key: 'UserUsableGroups', value: '{}' },
          { key: 'AutoGroups', value: '[]' },
        ],
        onSaved
      )
    ).rejects.toThrow()
  })
  expect(put).toHaveBeenCalledTimes(2)
  expect(onSaved.mock.calls).toEqual([['GroupRatio']])
  expect(error).toHaveBeenCalledTimes(1)
  expect(success).not.toHaveBeenCalled()
})

test('a failed setting save keeps the previous cached value', async () => {
  const client = new QueryClient()
  client.setQueryData(['system-options'], {
    success: true,
    data: [{ key: 'Notice', value: 'previous' }],
  })
  vi.spyOn(api, 'put').mockRejectedValue(new Error('save failed'))
  const { result } = renderHook(useUpdateOption, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  })
  await expect(
    act(() => result.current.mutateAsync({ key: 'Notice', value: 'draft' }))
  ).rejects.toThrow('save failed')
  expect(client.getQueryData(['system-options'])).toMatchObject({
    data: [{ key: 'Notice', value: 'previous' }],
  })
})

test.each([
  'queued',
  'acknowledged',
  'rejected',
  'invalidating',
  'stale handler',
])('a session change stops a settings save while %s', async (step) => {
  const original = useAuthStore.getState()
  original.auth.setUser({ id: 1, username: 'operator', role: 100 })
  const client = new QueryClient()
  const nextOptions = {
    success: true,
    data: [{ key: 'SystemName', value: 'New session' }],
  }
  const switchAccount = () => {
    original.auth.setUser({ id: 2, username: 'another', role: 1 })
    client.clear()
    client.setQueryData(['system-options'], nextOptions)
  }
  const notify = vi.spyOn(toast, 'success')
  const error = vi.spyOn(toast, 'error')
  const onSaved = vi.fn()
  const put = vi.spyOn(api, 'put').mockImplementation(async () => {
    if (step === 'acknowledged' || step === 'rejected') switchAccount()
    if (step === 'rejected') {
      throw new Error('Failure from the previous session')
    }
    return { data: { success: true } }
  })
  const invalidate = vi.spyOn(client, 'invalidateQueries')
  if (step === 'invalidating') {
    invalidate.mockImplementationOnce(async () => switchAccount())
  }
  const { result, unmount } = renderHook(useUpdateOption, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  })
  try {
    const { saveOptions, mutateAsync } = result.current
    await act(async () => {
      if (step === 'stale handler') switchAccount()
      const first = { key: 'SystemName', value: 'Old draft' }
      const pending =
        step === 'stale handler'
          ? mutateAsync(first)
          : saveOptions(
              [first, { key: 'Footer', value: 'Footer draft' }],
              onSaved
            )
      if (step === 'queued') switchAccount()
      await expect(pending).rejects.toBeInstanceOf(CanceledError)
    })
    const beforeDispatch = step === 'queued' || step === 'stale handler'
    expect(put).toHaveBeenCalledTimes(beforeDispatch ? 0 : 1)
    if (step !== 'invalidating') expect(invalidate).not.toHaveBeenCalled()
    expect(client.getQueryData(['system-options'])).toEqual(nextOptions)
    expect(onSaved).not.toHaveBeenCalled()
    expect(notify).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
  } finally {
    unmount()
    client.clear()
    useAuthStore.setState(original)
  }
})

test('a server refresh updates clean fields without losing another unsaved edit', () => {
  const { result, rerender } = renderHook(
    ({ name, address }) =>
      useSettingsForm({
        defaultValues: { name, address },
        onSubmit: vi.fn(),
      }),
    { initialProps: { name: 'old', address: 'before' } }
  )
  act(() =>
    result.current.form.setValue('name', 'draft', { shouldDirty: true })
  )
  rerender({ name: 'old', address: 'after' })
  expect(result.current.form.getValues()).toEqual({
    name: 'draft',
    address: 'after',
  })
})

test('a refresh acknowledging an edited nested array lets later server changes through', () => {
  const { result, rerender } = renderHook(
    (defaults: { filters: { groups: string[] }; label: string }) =>
      useSettingsForm({ defaultValues: defaults, onSubmit: vi.fn() }),
    { initialProps: { filters: { groups: ['default'] }, label: 'old' } }
  )
  act(() => {
    result.current.form.setValue('filters.groups', ['vip'], {
      shouldDirty: true,
    })
    result.current.form.setValue('label', 'draft', { shouldDirty: true })
  })
  rerender({ filters: { groups: ['vip'] }, label: 'old' })
  rerender({ filters: { groups: ['paid'] }, label: 'remote' })
  expect(result.current.form.getValues()).toEqual({
    filters: { groups: ['paid'] },
    label: 'draft',
  })
})

test('edits made while saving remain in the form after the save completes', async () => {
  let resolveSave!: () => void
  const save = vi
    .fn()
    .mockResolvedValue(undefined)
    .mockImplementationOnce(
      () => new Promise<void>((resolve) => (resolveSave = resolve))
    )
  const { result } = renderHook(() =>
    useSettingsForm({
      defaultValues: { name: 'old', footer: 'before' },
      onSubmit: save,
    })
  )
  act(() =>
    result.current.form.setValue('name', 'saved', { shouldDirty: true })
  )
  let submit!: Promise<void>
  act(() => {
    submit = result.current.handleSubmit({
      preventDefault: vi.fn(),
      persist: vi.fn(),
    } as never)
  })
  await waitFor(() => expect(resolveSave).toBeTypeOf('function'))
  act(() =>
    result.current.form.setValue('footer', 'typed while saving', {
      shouldDirty: true,
    })
  )
  await act(async () => {
    resolveSave()
    await submit
  })
  expect(result.current.form.getValues()).toEqual({
    name: 'saved',
    footer: 'typed while saving',
  })
  expect(result.current.isDirty).toBe(true)
  expect(result.current.form.formState.dirtyFields).toEqual({ footer: true })
  await act(async () => result.current.handleSubmit())
  expect(save).toHaveBeenLastCalledWith(
    expect.anything(),
    {
      footer: 'typed while saving',
    },
    expect.any(Function)
  )
  expect(result.current.isDirty).toBe(false)
})

test('reset restores the submitted value after another edit to the same field', async () => {
  let finish!: () => void
  const { result } = renderHook(() =>
    useSettingsForm({
      defaultValues: { name: 'original' },
      onSubmit: () => new Promise<void>((resolve) => (finish = resolve)),
    })
  )
  act(() =>
    result.current.form.setValue('name', 'submitted', { shouldDirty: true })
  )
  const pending = result.current.handleSubmit()
  await waitFor(() => expect(finish).toBeTypeOf('function'))
  act(() =>
    result.current.form.setValue('name', 'later', { shouldDirty: true })
  )
  await act(async () => {
    finish()
    await pending
  })
  expect(result.current.form.getValues('name')).toBe('later')
  expect(result.current.isDirty).toBe(true)
  act(() => result.current.handleReset())
  expect(result.current.form.getValues('name')).toBe('submitted')
  expect(result.current.isDirty).toBe(false)
})

test('an unrelated refresh keeps a confirmed field as the baseline for its pending edit', async () => {
  let finish!: () => void
  const save = vi
    .fn()
    .mockResolvedValue(undefined)
    .mockImplementationOnce(
      () => new Promise<void>((resolve) => (finish = resolve))
    )
  const { result, rerender } = renderHook(
    (defaults: { limit: number; enabled: boolean }) =>
      useSettingsForm({ defaultValues: defaults, onSubmit: save }),
    { initialProps: { limit: 750, enabled: false } }
  )
  act(() => result.current.form.setValue('limit', 900, { shouldDirty: true }))
  const pending = result.current.handleSubmit()
  await waitFor(() => expect(save).toHaveBeenCalledOnce())
  act(() => result.current.form.setValue('limit', 750, { shouldDirty: true }))
  await act(async () => {
    finish()
    await pending
  })
  rerender({ limit: 750, enabled: true })
  expect(result.current.form.getValues()).toEqual({ limit: 750, enabled: true })
  expect(result.current.isDirty).toBe(true)
  rerender({ limit: 900, enabled: true })
  expect(result.current.form.getValues('limit')).toBe(750)
  await act(async () => result.current.handleSubmit())
  expect(save).toHaveBeenLastCalledWith(
    expect.anything(),
    { limit: 750 },
    expect.any(Function)
  )
})

test.each(['before', 'after'])(
  'reverting a submitted value survives a refresh %s the save resolves',
  async (order) => {
    let finish!: () => void
    const save = vi
      .fn()
      .mockResolvedValue(undefined)
      .mockImplementationOnce(
        () => new Promise<void>((resolve) => (finish = resolve))
      )
    const { result, rerender } = renderHook(
      (defaults: { name: string; footer: string }) =>
        useSettingsForm({ defaultValues: defaults, onSubmit: save }),
      { initialProps: { name: 'first', footer: 'old' } }
    )
    act(() =>
      result.current.form.setValue('name', 'second', { shouldDirty: true })
    )
    const pending = result.current.handleSubmit()
    await waitFor(() => expect(save).toHaveBeenCalledOnce())
    act(() =>
      result.current.form.setValue('name', 'first', { shouldDirty: true })
    )
    const updated = { name: 'second', footer: 'new' }
    if (order === 'before') rerender(updated)
    await act(async () => {
      finish()
      await pending
    })
    if (order === 'after') rerender(updated)
    expect(result.current.form.getValues()).toEqual({
      name: 'first',
      footer: 'new',
    })
    expect(result.current.isDirty).toBe(true)
    await act(async () => result.current.handleSubmit())
    expect(save).toHaveBeenLastCalledWith(
      expect.anything(),
      { name: 'first' },
      expect.any(Function)
    )
    expect(result.current.isDirty).toBe(false)
  }
)

test.each(['before', 'after'])(
  'a partial save keeps later edits when props arrive %s the rejection',
  async (order) => {
    let fail!: (error: Error) => void
    const save = vi
      .fn()
      .mockResolvedValue(undefined)
      .mockImplementationOnce((_data, _changes, acknowledge) => {
        acknowledge('name')
        return new Promise<void>((_, reject) => (fail = reject))
      })
    const { result, rerender } = renderHook(
      (defaults: { name: string; footer: string; address: string }) =>
        useSettingsForm({ defaultValues: defaults, onSubmit: save }),
      { initialProps: { name: 'old', footer: 'before', address: 'original' } }
    )
    act(() => {
      result.current.form.setValue('name', 'written', { shouldDirty: true })
      result.current.form.setValue('footer', 'retry', { shouldDirty: true })
    })
    const pending = result.current.handleSubmit()
    await waitFor(() => expect(save).toHaveBeenCalledOnce())
    act(() =>
      result.current.form.setValue('name', 'old', { shouldDirty: true })
    )
    const updated = { name: 'written', footer: 'before', address: 'latest' }
    if (order === 'before') rerender(updated)
    await act(async () => {
      fail(new Error('Rejected footer'))
      await expect(pending).rejects.toThrow('Rejected footer')
    })
    expect(result.current.form.getValues('name')).toBe('old')
    if (order === 'after') rerender(updated)
    expect(result.current.form.getValues()).toEqual({
      name: 'old',
      footer: 'retry',
      address: 'latest',
    })
    await act(async () => result.current.handleSubmit())
    expect(save).toHaveBeenLastCalledWith(
      expect.anything(),
      { name: 'old', footer: 'retry' },
      expect.any(Function)
    )
  }
)

test('an accepted normalized server value becomes the new reset value', async () => {
  let finish!: () => void
  const { result, rerender } = renderHook(
    (url: string) =>
      useSettingsForm({
        defaultValues: { url },
        onSubmit: () => new Promise<void>((resolve) => (finish = resolve)),
      }),
    { initialProps: 'https://before.test' }
  )
  act(() =>
    result.current.form.setValue('url', 'https://new.test/', {
      shouldDirty: true,
    })
  )
  const pending = result.current.handleSubmit()
  await waitFor(() => expect(finish).toBeTypeOf('function'))
  rerender('https://new.test')
  await act(async () => {
    finish()
    await pending
  })
  expect(result.current.form.getValues('url')).toBe('https://new.test')
  expect(result.current.isDirty).toBe(false)
})

test('drawing settings retry the reverted toggle and the failed option before refetch', async () => {
  let rejectCallbacks!: () => void
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValueOnce({ data: { success: true } })
    .mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => (rejectCallbacks = resolve))
      return { data: { success: false, message: 'Callback setting failed' } }
    })
    .mockResolvedValue({ data: { success: true } })
  const actions = document.createElement('div')
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SettingsPageProvider actionsContainer={actions}>
        <DrawingSettingsSection
          defaultValues={{
            DrawingEnabled: false,
            MjNotifyEnabled: false,
            MjAccountFilterEnabled: false,
            MjForwardUrlEnabled: false,
            MjModeClearEnabled: false,
            MjActionCheckSuccessEnabled: false,
          }}
        />
      </SettingsPageProvider>
    </QueryClientProvider>
  )
  const drawing = screen.getByRole('switch', {
    name: 'Enable drawing features',
  })
  const callbacks = screen.getByRole('switch', {
    name: 'Allow upstream callbacks',
  })
  const save = within(actions).getByRole('button', {
    name: 'Save',
  })
  fireEvent.click(drawing)
  fireEvent.click(callbacks)
  fireEvent.click(save)
  await waitFor(() => expect(put).toHaveBeenCalledTimes(2))
  fireEvent.click(drawing)
  await act(async () => rejectCallbacks())
  expect(drawing).not.toBeChecked()
  expect(callbacks).toBeChecked()
  fireEvent.click(save)
  await waitFor(() =>
    expect(put.mock.calls.map(([, body]) => body)).toEqual([
      { key: 'DrawingEnabled', value: true },
      { key: 'MjNotifyEnabled', value: true },
      { key: 'DrawingEnabled', value: false },
      { key: 'MjNotifyEnabled', value: true },
    ])
  )
})

test('dashboard keeps draft edits through external updates and a late save', async () => {
  let finishWrite!: () => void
  const client = new QueryClient()
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
    .mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => (finishWrite = resolve))
      return { data: { success: true } }
    })
  const view = (minutes: number) => (
    <QueryClientProvider client={client}>
      <DashboardSection
        defaultValues={{
          DataExportEnabled: true,
          DataExportInterval: minutes,
          DataExportDefaultTime: 'hour',
        }}
      />
    </QueryClientProvider>
  )
  const { rerender } = render(view(5))
  const interval = screen.getByLabelText('Refresh interval (minutes)')
  fireEvent.change(interval, { target: { value: '12' } })
  rerender(view(5))
  expect(interval).toHaveValue(12)
  rerender(view(7))
  expect(interval).toHaveValue(12)
  const form = interval.closest('form')
  if (!form) throw new Error('Missing dashboard form')
  fireEvent.submit(form)
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith('/api/option/', {
      key: 'DataExportInterval',
      value: 12,
    })
  )

  fireEvent.change(interval, { target: { value: '7' } })
  rerender(view(12))
  await act(async () => finishWrite())
  expect(interval).toHaveValue(7)
  fireEvent.submit(form)
  await waitFor(() =>
    expect(put).toHaveBeenLastCalledWith('/api/option/', {
      key: 'DataExportInterval',
      value: 7,
    })
  )
  rerender(view(7))
  rerender(view(14))
  expect(interval).toHaveValue(14)
})

test('refresh keeps only unsaved fields dirty and accepts the saved value later', () => {
  const { result, rerender } = renderHook(
    (defaults: { name: string; other: string }) => {
      const form = useForm({ defaultValues: defaults })
      useResetForm(form, defaults)
      return {
        form,
        dirty: form.formState.isDirty,
        fields: form.formState.dirtyFields,
      }
    },
    { initialProps: { name: 'first', other: 'old' } }
  )
  act(() =>
    result.current.form.setValue('name', 'draft', { shouldDirty: true })
  )
  rerender({ name: 'second', other: 'new' })
  expect(result.current.form.getValues()).toEqual({
    name: 'draft',
    other: 'new',
  })
  expect(result.current.dirty).toBe(true)
  expect(result.current.fields).toEqual({ name: true })
  rerender({ name: 'draft', other: 'new' })
  expect(result.current.dirty).toBe(false)
  expect(result.current.fields).toEqual({})
  rerender({ name: 'latest', other: 'new' })
  expect(result.current.form.getValues('name')).toBe('latest')
})

test('worker credentials are cleared only after their own successful save and never cached', async () => {
  const client = new QueryClient()
  const options = { success: true, data: [{ key: 'WorkerUrl', value: '' }] }
  client.setQueryData(['system-options'], options)
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValueOnce({ data: { success: false, message: 'Save failed' } })
    .mockImplementationOnce(async () => {
      await pending
      return { data: { success: true } } as never
    })
    .mockResolvedValue({ data: { success: true } })
  render(
    <QueryClientProvider client={client}>
      <WorkerSettingsSection
        defaultValues={{
          WorkerUrl: '',
          WorkerValidKey: '',
          WorkerAllowHttpImageRequestEnabled: false,
        }}
      />
    </QueryClientProvider>
  )
  const key = screen.getByLabelText('Worker Access Key')
  const form = key.closest('form')
  if (!form) throw new Error('Missing worker form')
  fireEvent.change(key, { target: { value: ' first ' } })
  fireEvent.submit(form)
  await waitFor(() => expect(put).toHaveBeenCalledTimes(1))
  await waitFor(() => expect(form).not.toHaveAttribute('inert'))
  expect(key).toHaveValue(' first ')
  fireEvent.submit(form)
  await waitFor(() => expect(put).toHaveBeenCalledTimes(2))
  fireEvent.change(key, { target: { value: ' later ' } })
  await act(async () => {
    release()
    await pending
  })
  await waitFor(() => expect(form).not.toHaveAttribute('inert'))
  expect(key).toHaveValue(' later ')
  fireEvent.submit(form)
  await waitFor(() => expect(key).toHaveValue(''))
  expect(put.mock.calls.map(([, body]) => body)).toEqual([
    { key: 'WorkerValidKey', value: 'first' },
    { key: 'WorkerValidKey', value: 'first' },
    { key: 'WorkerValidKey', value: 'later' },
  ])
  expect(client.getQueryData(['system-options'])).toEqual(options)
  await act(async () => {
    fireEvent.submit(form)
  })
  expect(put).toHaveBeenCalledTimes(3)
  fireEvent.click(screen.getByRole('switch'))
  fireEvent.submit(form)
  await waitFor(() => expect(put).toHaveBeenCalledTimes(4))
  expect(put).toHaveBeenLastCalledWith('/api/option/', {
    key: 'WorkerAllowHttpImageRequestEnabled',
    value: true,
  })
})
