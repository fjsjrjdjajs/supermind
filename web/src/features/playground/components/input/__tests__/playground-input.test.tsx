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
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next from 'i18next'
import { expect, it, vi } from 'vitest'

import { Button } from '@/components/ui/button'

import { DEFAULT_CONFIG, DEFAULT_PARAMETER_ENABLED } from '../../../constants'
import { PlaygroundInput } from '../playground-input'
import { PlaygroundInputControls } from '../playground-input-controls'

it('keeps Stop prominent and usable while the composer is disabled', async () => {
  const user = userEvent.setup()
  const stop = vi.fn()
  const submit = vi.fn()
  render(
    <PlaygroundInput
      config={DEFAULT_CONFIG}
      groups={[]}
      groupValue='default'
      modelValue='gpt-4o'
      models={[{ label: 'gpt-4o', value: 'gpt-4o' }]}
      onConfigChange={vi.fn()}
      onGroupChange={vi.fn()}
      onModelChange={vi.fn()}
      onParameterEnabledChange={vi.fn()}
      onSubmit={submit}
      onStop={stop}
      isGenerating
      disabled
      parameterEnabled={DEFAULT_PARAMETER_ENABLED}
    />
  )

  const input = screen.getByRole('textbox')
  expect(input).toBeDisabled()
  expect(input.closest('[data-slot=input-group]')).not.toHaveClass(
    'has-[[data-slot=input-group-control]:disabled]:opacity-50'
  )
  const buttons = screen.getAllByRole('button', { name: 'Stop' })
  for (const button of buttons) {
    expect(button).toBeEnabled()
    expect(button).toHaveClass('bg-primary')
    await user.click(button)
  }
  expect(stop).toHaveBeenCalledTimes(buttons.length)
  expect(submit).not.toHaveBeenCalled()
})

it('makes room for the no-model notice on a short screen without hiding a draft or group switch', async () => {
  const props = {
    config: DEFAULT_CONFIG,
    groups: [{ label: 'Other', value: 'other', ratio: 1 }],
    groupValue: 'default',
    modelValue: '',
    models: [],
    onConfigChange: vi.fn(),
    onGroupChange: vi.fn(),
    onModelChange: vi.fn(),
    onParameterEnabledChange: vi.fn(),
    onSubmit: vi.fn(),
    parameterEnabled: DEFAULT_PARAMETER_ENABLED,
    shortScreen: true,
    modelsUnavailable: true,
    canSwitchGroups: true,
  }
  const { rerender } = render(<PlaygroundInput {...props} />)
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(screen.getAllByRole('combobox')[0]).toBeEnabled()
  rerender(<PlaygroundInput {...props} temporarilyUnavailable />)
  const field = screen.getByRole('textbox')
  expect(field).toBeEnabled()
  await userEvent.setup().type(field, 'keep this')
  rerender(<PlaygroundInput {...props} />)
  expect(screen.getByRole('textbox')).toHaveValue('keep this')
  expect(field).toBeDisabled()
  expect(props.onSubmit).not.toHaveBeenCalled()
})

it('keeps attached images when submitted without text', async () => {
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('data:image/png;base64,AA==')
  const user = userEvent.setup()
  const onSubmit = vi.fn()
  render(
    <PlaygroundInput
      config={DEFAULT_CONFIG}
      groups={[]}
      groupValue='default'
      modelValue='gpt-4o'
      models={[]}
      onConfigChange={vi.fn()}
      onGroupChange={vi.fn()}
      onModelChange={vi.fn()}
      onParameterEnabledChange={vi.fn()}
      onSubmit={onSubmit}
      parameterEnabled={DEFAULT_PARAMETER_ENABLED}
    />
  )

  await user.upload(
    screen.getByTitle('Upload files'),
    new File(['x'], 'cat.png', { type: 'image/png' })
  )
  expect(await screen.findByAltText('cat.png')).toBeInTheDocument()

  await user.type(screen.getByRole('textbox'), '{Enter}')
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(screen.getByAltText('cat.png')).toBeInTheDocument()
  expect(onSubmit).not.toHaveBeenCalled()
})

it('shows the enabled count and aligns paired controls under their descriptions', async () => {
  render(
    <PlaygroundInput
      config={DEFAULT_CONFIG}
      groups={[]}
      groupValue='default'
      modelValue='gpt-4o'
      models={[]}
      onConfigChange={vi.fn()}
      onGroupChange={vi.fn()}
      onModelChange={vi.fn()}
      onParameterEnabledChange={vi.fn()}
      onSubmit={vi.fn()}
      parameterEnabled={DEFAULT_PARAMETER_ENABLED}
    />
  )

  // Speech input users say what they see: the accessible name must contain the visible count.
  const trigger = screen.getByRole('button', { name: 'Parameters, 0 enabled' })
  expect(trigger).toHaveTextContent('0')
  const user = userEvent.setup()
  await user.click(trigger)
  const seed = await screen.findByRole('switch', { name: 'Enable Seed' })
  expect(screen.getAllByRole('switch', { checked: false })).toHaveLength(6)
  for (const name of [
    'Temperature',
    'Top P',
    'Frequency Penalty',
    'Presence Penalty',
  ]) {
    // Base UI waits for a measured track before showing the thumb. In
    // jsdom the track has no dimensions, but its label must still be wired.
    const group = screen.getByRole('group', { name })
    const slider = within(group).getByRole('slider', { hidden: true })
    expect(slider).toHaveAttribute('aria-labelledby', screen.getByText(name).id)
    expect(slider).toBeDisabled()
  }
  expect(seed.closest('.grid')).toHaveClass('grid-rows-[1fr_auto]')
  expect(screen.getByText(/Support varies by model/)).toBeVisible()
})

it('lets the model and Send wrap together when a sidebar narrows the chat', () => {
  const model = 'provider/long-context-instruct-model-2026-09-01'
  render(
    <PlaygroundInputControls
      groups={[{ label: 'Production', value: 'production', ratio: 1 }]}
      groupValue='production'
      hasModel
      models={[{ label: model, value: model }]}
      modelValue={model}
      onGroupChange={vi.fn()}
      onModelChange={vi.fn()}
      text='Hello'
      tools={<Button type='button'>Parameters</Button>}
    />
  )

  const desktopGroup = screen.getByRole('combobox', {
    name: 'Select model',
  }).parentElement
  expect(desktopGroup?.parentElement).toContainElement(
    screen.getByRole('button', { name: 'Parameters' })
  )
  expect(desktopGroup).toHaveTextContent(model)
  expect(desktopGroup?.querySelector('[type=submit]')).toBeEnabled()
  expect(desktopGroup?.parentElement).toHaveClass(
    'min-[28rem]:flex-row',
    'min-[28rem]:flex-wrap'
  )
})

it('is one field: the shared field focus treatment, and a solid footer under the text', () => {
  render(
    <PlaygroundInput
      config={DEFAULT_CONFIG}
      groups={[]}
      groupValue='default'
      modelValue='gpt-4o'
      models={[]}
      onConfigChange={vi.fn()}
      onGroupChange={vi.fn()}
      onModelChange={vi.fn()}
      onParameterEnabledChange={vi.fn()}
      onSubmit={vi.fn()}
      parameterEnabled={DEFAULT_PARAMETER_ENABLED}
    />
  )

  const field = screen.getByRole('textbox').closest('[data-slot=input-group]')
  expect(field).toBeInTheDocument()
  expect(screen.getByRole('textbox')).toHaveClass('max-h-[min(12rem,27dvh)]')
  // The group's own focus rule draws the ring; a second focus-within ring or a
  // drop shadow would make the composer a card around a field.
  expect(field).not.toHaveClass('focus-within:ring-2')
  expect(field).not.toHaveClass('shadow-sm')
  const footer = field
    ?.querySelector('button[type=submit]')
    ?.closest('[data-slot=input-group-addon]')
  expect(footer).toHaveClass('border-t')
  expect(footer).not.toHaveClass('backdrop-blur')
})

it('reads as a terminal line: a prompt mark that puts the cursor in the field and stays out of its name', async () => {
  const user = userEvent.setup()
  render(
    <PlaygroundInput
      config={DEFAULT_CONFIG}
      groups={[]}
      groupValue='default'
      modelValue='gpt-4o'
      models={[]}
      onConfigChange={vi.fn()}
      onGroupChange={vi.fn()}
      onModelChange={vi.fn()}
      onParameterEnabledChange={vi.fn()}
      onSubmit={vi.fn()}
      parameterEnabled={DEFAULT_PARAMETER_ENABLED}
    />
  )

  const field = screen.getByRole('textbox', { name: 'Ask anything' })
  const prompt = screen.getByText('>')
  expect(prompt).toHaveAttribute('aria-hidden', 'true')

  await user.click(prompt)

  expect(field).toHaveFocus()
})

function renderComposer() {
  const onSubmit = vi.fn()
  render(
    <PlaygroundInput
      config={DEFAULT_CONFIG}
      groups={[]}
      groupValue='default'
      modelValue='gpt-4o'
      models={[{ label: 'gpt-4o', value: 'gpt-4o' }]}
      onConfigChange={vi.fn()}
      onGroupChange={vi.fn()}
      onModelChange={vi.fn()}
      onParameterEnabledChange={vi.fn()}
      onSubmit={onSubmit}
      parameterEnabled={DEFAULT_PARAMETER_ENABLED}
    />
  )
  const input = screen.getByRole<HTMLTextAreaElement>('textbox')
  return { input, onSubmit }
}

it('keeps the composed text when Firefox commits it before the input event', async () => {
  const { input, onSubmit } = renderComposer()
  input.focus()
  fireEvent.change(input, { target: { value: 'Слово' } })
  fireEvent.compositionStart(input)
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(onSubmit).not.toHaveBeenCalled()

  // Firefox sets the DOM value before compositionend, then sends input.
  const text = 'Слово и ещё'
  input.setRangeText(' и ещё', 5, 5, 'end')
  fireEvent.compositionEnd(input, { data: ' и ещё' })
  fireEvent.input(input, { inputType: 'insertCompositionText' })
  expect(input.value).toBe(text)
  await userEvent.keyboard('{Enter}')
  expect(onSubmit).toHaveBeenCalledWith(text, [])
})

it.each(['\n', '\r', '\r\n'])(
  'keeps up to 20 %j line breaks native and applies larger replacements once',
  (lineBreak) => {
    const { input } = renderComposer()
    fireEvent.change(input, { target: { value: 'a draft b' } })
    input.setSelectionRange(2, 7)
    const insert = (data: string) =>
      fireEvent(
        input,
        new InputEvent('beforeinput', {
          cancelable: true,
          bubbles: true,
          inputType: 'insertText',
          data,
        })
      )
    expect(insert(lineBreak.repeat(20))).toBe(true)
    expect(input.value).toBe('a draft b')

    const onInput = vi.fn()
    input.addEventListener('input', onInput)
    expect(insert(lineBreak.repeat(21))).toBe(false)
    expect(onInput).toHaveBeenCalledTimes(1)
    expect(input.value).toBe(`a ${'\n'.repeat(21)} b`)
    expect(input.selectionStart).toBe(23)
  }
)

it('treats a multiline text insertion as one edit and never sends just a prefix', async () => {
  const { input, onSubmit } = renderComposer()
  fireEvent.change(input, { target: { value: 'a draft b' } })
  input.setSelectionRange(2, 7)
  const insert = (data: string) =>
    fireEvent(
      input,
      new InputEvent('beforeinput', {
        cancelable: true,
        bubbles: true,
        inputType: 'insertText',
        data,
      })
    )
  const block = 'я\n'.repeat(9998)
  expect(insert(`${block}x`)).toBe(false)
  expect(input.value).toBe('a draft b')
  expect(screen.getByRole('alert')).toBeVisible()
  expect(insert(block)).toBe(false)
  expect(input.value).toBe(`a ${block} b`)
  expect(input.selectionStart).toBe(19_998)
  expect(screen.queryByRole('alert')).toBeNull()
  input.focus()
  await userEvent.keyboard('{Enter}')
  expect(onSubmit).toHaveBeenCalledWith(`a ${block} b`, [])
})

it('rejects a large paste before insertion and keeps the text and pasted image for retry', async () => {
  const image = new File(['x'], 'chat.png', { type: 'image/png' })
  const imageURL = 'data:image/png;base64,AA=='
  vi.spyOn(URL, 'createObjectURL').mockReturnValue(imageURL)
  const user = userEvent.setup()
  const { input, onSubmit } = renderComposer()
  await user.type(input, 'draft')
  fireEvent.paste(input, {
    clipboardData: { items: [{ kind: 'file', getAsFile: () => image }] },
  })
  expect(await screen.findByAltText('chat.png')).toBeInTheDocument()

  expect(
    fireEvent.paste(input, {
      clipboardData: { getData: () => 'x'.repeat(1_000_000) },
    })
  ).toBe(false)
  expect(screen.getByRole('alert')).toHaveTextContent('20,000')
  expect(input).toHaveValue('draft')
  const send = screen.getAllByRole('button', { name: 'Send' })[0]
  expect(send).toBeEnabled()
  await user.keyboard('{Enter}')
  expect(onSubmit).not.toHaveBeenCalled()
  expect(screen.queryByRole('alertdialog')).toBeNull()
  expect(screen.getByAltText('chat.png')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Close' })).toBeNull()
  expect(screen.getByText('5 / 20,000 characters')).toBeVisible()
  expect(input).toHaveFocus()
  await user.click(send)
  const prompt = await screen.findByRole('alertdialog')
  expect(onSubmit).not.toHaveBeenCalled()
  await user.click(within(prompt).getByRole('button', { name: 'Cancel' }))
  expect(screen.getByRole('alert')).toBeVisible()
  expect(input).toHaveValue('draft')
  expect(screen.getByAltText('chat.png')).toBeInTheDocument()
  await user.click(send)
  await user.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', {
      name: 'Send',
    })
  )
  expect(onSubmit).toHaveBeenCalledTimes(1)
  expect(onSubmit).toHaveBeenCalledWith('draft', [imageURL])
  expect(screen.queryByRole('alert')).toBeNull()
  expect(input).toHaveValue('')
  expect(screen.queryByAltText('chat.png')).toBeNull()
})

it('rejects mixed text and image pastes as a whole when the text exceeds the limit', async () => {
  const user = userEvent.setup()
  const { input, onSubmit } = renderComposer()
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('data:image/png;base64,AA==')
  fireEvent.drop(input, {
    dataTransfer: {
      types: ['Files', 'text/plain'],
      files: [new File(['x'], 'keep.png', { type: 'image/png' })],
      getData: () => 'x'.repeat(20_001),
    },
  })
  await screen.findByAltText('keep.png')
  await user.type(input, 'draft')
  const image = new File(['y'], 'clipboard.png', { type: 'image/png' })
  fireEvent.paste(input, {
    clipboardData: {
      types: ['text/plain', 'Files'],
      items: [
        { kind: 'string', type: 'text/plain' },
        { kind: 'file', getAsFile: () => image },
      ],
      getData: () => 'x'.repeat(20_001),
    },
  })
  expect(screen.getByRole('alert')).toHaveTextContent('20,000')
  expect(input).toHaveValue('draft')
  expect(screen.getByAltText('keep.png')).toBeInTheDocument()
  expect(screen.queryByAltText('clipboard.png')).toBeNull()
  await user.keyboard('{Enter}{Control>}{Enter}{/Control}')
  expect(onSubmit).not.toHaveBeenCalled()
})

it('counts Unicode characters and allows replacing selected text exactly up to the limit', async () => {
  const user = userEvent.setup()
  const { input, onSubmit } = renderComposer()
  const prefix = '😀'.repeat(19_999)
  await user.click(input)
  await user.paste(`${prefix}x`)
  expect(screen.getByText('20,000 / 20,000 characters')).toBeVisible()
  await user.paste('y')
  expect(screen.getByRole('alert')).toBeInTheDocument()
  input.setSelectionRange(prefix.length, prefix.length + 1)
  await user.paste('🙂')
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  await user.keyboard('{Enter}')
  expect(onSubmit).toHaveBeenCalledWith(`${prefix}🙂`, [])
})

it('cancels a pending image read on rejected input and ignores Enter until the text changes', async () => {
  const { input, onSubmit } = renderComposer()
  const image = new File(['x'], 'image.png', { type: 'image/png' })
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:local-image')
  const read = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(
      new Response('x', { headers: { 'Content-Type': image.type } })
    )
  const readers: FileReader[] = []
  vi.spyOn(FileReader.prototype, 'readAsDataURL').mockImplementation(function (
    this: FileReader
  ) {
    readers.push(this)
  })

  fireEvent.change(input, { target: { value: 'draft' } })
  fireEvent.paste(input, {
    clipboardData: { items: [{ kind: 'file', getAsFile: () => image }] },
  })
  await screen.findByAltText('image.png')
  fireEvent.keyDown(input, { key: 'Enter' })
  await waitFor(() => expect(readers).toHaveLength(1))
  fireEvent.paste(input, {
    clipboardData: { getData: () => 'x'.repeat(20_001) },
  })
  expect(screen.getByRole('alert')).toBeVisible()
  await act(async () => {
    Object.defineProperty(readers[0], 'result', {
      value: 'data:image/png;base64,eA==',
    })
    readers[0].dispatchEvent(new Event('load'))
  })
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(read).toHaveBeenCalledTimes(1)
  expect(onSubmit).not.toHaveBeenCalled()
  expect(input).toHaveValue('draft')
  expect(screen.getByAltText('image.png')).toBeInTheDocument()
})

it('prevents a large drop or unanticipated input event from replacing a draft', async () => {
  const user = userEvent.setup()
  const { input, onSubmit } = renderComposer()
  await user.type(input, 'draft')
  const text = 'я'.repeat(20_001)
  expect(fireEvent.drop(input, { dataTransfer: { getData: () => text } })).toBe(
    false
  )
  expect(screen.getByRole('alert')).toBeInTheDocument()
  fireEvent.input(input, { target: { value: text } })
  expect(input).toHaveValue('draft')
  await user.keyboard('{Enter}')
  expect(onSubmit).not.toHaveBeenCalled()
  await user.keyboard('!{Enter}')
  expect(onSubmit).toHaveBeenCalledWith('draft!', [])
})

it('shows the number of characters from the first edit and updates it when language changes', async () => {
  const { input } = renderComposer()
  expect(screen.getByText('0 / 20,000 characters')).toBeVisible()
  fireEvent.change(input, { target: { value: 'я🚀' } })
  expect(screen.getByText('2 / 20,000 characters')).toBeVisible()
  fireEvent.change(input, { target: { value: 'x'.repeat(19_999) } })
  expect(screen.getByText('19,999 / 20,000 characters')).toBeVisible()
  try {
    await act(() => i18next.changeLanguage('ru'))
    expect(screen.getByText(/19\s999 \/ 20\s000/)).toBeVisible()
    await act(() => i18next.changeLanguage('invalid_language_code'))
    expect(screen.getByText('19,999 / 20,000 characters')).toBeVisible()
  } finally {
    await act(() => i18next.changeLanguage('en'))
  }
})

it('expands without replacing the editor, moving the selection or submitting the draft', async () => {
  const { input, onSubmit } = renderComposer()
  const user = userEvent.setup()
  await user.type(input, 'a draft to edit')
  input.setSelectionRange(2, 7)
  await user.click(screen.getByRole('button', { name: 'Expand message field' }))
  expect(input).toHaveFocus()
  expect(input.selectionStart).toBe(2)
  expect(input.selectionEnd).toBe(7)
  expect(input).toHaveValue('a draft to edit')
  expect(onSubmit).not.toHaveBeenCalled()
  await user.click(
    screen.getByRole('button', { name: 'Collapse message field' })
  )
  expect(input).toHaveFocus()
  expect(input.selectionStart).toBe(2)
  expect(input.selectionEnd).toBe(7)
  await user.paste('note')
  await user.keyboard('{Enter}')
  expect(onSubmit).toHaveBeenCalledWith('a note to edit', [])
})
