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

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'

import {
  PromptInput,
  PromptInputAttachment,
  PromptInputAttachments,
  PromptInputProvider,
  PromptInputSubmit,
  PromptInputTextarea,
  type PromptInputMessage,
} from '../prompt-input'

afterEach(() => {
  vi.restoreAllMocks()
})

function composer(provider = false, globalDrop = false) {
  const links = new Map<string, Blob>()
  let sequence = 0
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
    const url = `blob:attachment-${++sequence}`
    links.set(url, blob as Blob)
    return url
  })
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => {
    links.delete(url)
  })
  const read = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    const file = links.get(String(url))
    if (!file) throw new Error('Revoked image')
    return { ok: true, blob: async () => file } as Response
  })
  const send = vi.fn<(message: PromptInputMessage) => void>()
  const error = vi.fn()
  const changed = vi.fn()
  const view = (disabled = false) => {
    const input = (
      <PromptInput
        multiple
        globalDrop={globalDrop}
        dropDisabled={disabled}
        onSubmit={send}
        onError={error}
        onAttachmentsChange={changed}
      >
        <PromptInputAttachments>
          {(file) => <PromptInputAttachment data={file} />}
        </PromptInputAttachments>
        <PromptInputTextarea />
        <PromptInputSubmit />
      </PromptInput>
    )
    return (
      <StrictMode>
        {provider ? <PromptInputProvider>{input}</PromptInputProvider> : input}
      </StrictMode>
    )
  }
  const { rerender, unmount } = render(view())
  const user = userEvent.setup()
  const upload = (name: string) =>
    user.upload(
      screen.getByLabelText('Upload files'),
      new File([name], `${name}.png`, { type: 'image/png' })
    )
  const submit = screen.getByRole('button', { name: 'Submit' })
  const input = screen.getByRole('textbox')
  return {
    send,
    read,
    links,
    error,
    changed,
    submit,
    input,
    upload,
    unmount,
    disable: (disabled: boolean) => rerender(view(disabled)),
  }
}

it.each([false, true])(
  'keeps remaining attachments readable until sent or closed (provider %s)',
  async (provider) => {
    const { upload, links, submit, send, changed, unmount } = composer(provider)
    await upload('a')
    await upload('b')
    await upload('c')
    fireEvent.click(
      screen.getAllByRole('button', { name: 'Remove attachment' })[1]
    )
    expect([...links.values()].map((f) => (f as File).name)).toEqual([
      'a.png',
      'c.png',
    ])
    expect(changed).toHaveBeenLastCalledWith(true)
    fireEvent.click(submit)
    await waitFor(() => expect(send).toHaveBeenCalledOnce())
    expect(send.mock.calls[0][0].files?.map((f) => f.url)).toEqual([
      'data:image/png;base64,YQ==',
      'data:image/png;base64,Yw==',
    ])
    expect(changed).toHaveBeenLastCalledWith(false)
    expect(links.size).toBe(0)
    await upload('a')
    expect(links.size).toBe(1)
    unmount()
    expect(links.size).toBe(0)
  }
)

it.each([false, true])(
  'accepts files once in the configured drop area and preserves native text drops (global %s)',
  (globalDrop) => {
    const { input, disable, links } = composer(false, globalDrop)
    const file = new File(['x'], 'image.png', { type: 'image/png' })
    const transfer = { dataTransfer: { types: ['Files'], files: [file] } }
    for (const type of ['text/plain', 'text/uri-list']) {
      expect(fireEvent.drop(input, { dataTransfer: { types: [type] } })).toBe(
        true
      )
    }
    fireEvent.drop(document.body, transfer)
    const outside = globalDrop ? 1 : 0
    expect(links.size).toBe(outside)
    input.addEventListener('drop', (event) => event.preventDefault(), {
      capture: true,
      once: true,
    })
    fireEvent.drop(input, transfer)
    expect(links.size).toBe(outside)
    fireEvent.drop(input, transfer)
    expect(links.size).toBe(outside + 1)
    disable(true)
    fireEvent.drop(input, transfer)
    expect(links.size).toBe(outside + 1)
  }
)

it('reports a failed read and leaves the text and attachment available to retry', async () => {
  const { upload, read, submit, input, error, send } = composer()
  await upload('a')
  fireEvent.input(input, { target: { value: 'ready' } })
  read.mockRejectedValueOnce(new Error('Read failed'))
  fireEvent.click(submit)
  await waitFor(() =>
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Failed to load image' })
    )
  )
  expect(send).not.toHaveBeenCalled()
  expect(input).toHaveValue('ready')
  expect(screen.getByAltText('a.png')).toBeInTheDocument()
  fireEvent.click(submit)
  await waitFor(() => expect(send).toHaveBeenCalledOnce())
  expect(send.mock.calls[0][0].text).toBe('ready')
})

it.each([
  'double submit',
  'switch and stay',
  'edit',
  'add',
  'remove',
  'unmount',
])('guards an unfinished image read during %s', async (action) => {
  const { upload, submit, input, send, error, disable, unmount } = composer()
  await upload('a')
  fireEvent.input(input, { target: { value: 'original' } })
  const readers: FileReader[] = []
  vi.spyOn(FileReader.prototype, 'readAsDataURL').mockImplementation(function (
    this: FileReader
  ) {
    readers.push(this)
  })
  fireEvent.click(submit)
  await waitFor(() => expect(readers).toHaveLength(1))
  switch (action) {
    case 'double submit':
      fireEvent.click(submit)
      break
    case 'switch and stay':
      disable(true)
      disable(false)
      break
    case 'edit':
      fireEvent.input(input, { target: { value: 'edited' } })
      break
    case 'add':
      await upload('b')
      break
    case 'remove':
      fireEvent.click(screen.getByRole('button', { name: 'Remove attachment' }))
      break
    case 'unmount':
      unmount()
      break
  }
  await act(async () => {
    for (const reader of readers) {
      Object.defineProperty(reader, 'result', {
        value: 'data:image/png;base64,YQ==',
      })
      reader.dispatchEvent(new ProgressEvent('load'))
      reader.dispatchEvent(new ProgressEvent('loadend'))
    }
  })
  expect(readers).toHaveLength(1)
  expect(send).toHaveBeenCalledTimes(action === 'double submit' ? 1 : 0)
  expect(error).not.toHaveBeenCalled()
  if (action === 'edit') expect(input).toHaveValue('edited')
})

it('opens a long filename from its thumbnail and removes only the chosen attachment by keyboard', async () => {
  const { upload, links } = composer()
  const user = userEvent.setup()
  const name = 'wide-name-'.repeat(18)
  await upload(name)
  await upload('other')
  await user.click(screen.getByAltText(`${name}.png`))
  expect(await screen.findByRole('dialog')).toHaveTextContent(`${name}.png`)
  expect(links.size).toBe(2)
  await user.keyboard('{Escape}')
  const remove = screen.getAllByRole('button', { name: 'Remove attachment' })[0]
  remove.focus()
  await user.keyboard('{Enter}')
  expect([...links.values()].map((file) => (file as File).name)).toEqual([
    'other.png',
  ])
})
