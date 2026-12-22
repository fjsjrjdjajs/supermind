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

  const desktopGroup = screen
    .getAllByRole('combobox', { name: 'Select model' })
    .find((selector) =>
      selector.parentElement?.querySelector('[type=submit]')
    )?.parentElement
  expect(desktopGroup?.parentElement).toContainElement(
    screen.getByRole('button', { name: 'Parameters' })
  )
  expect(desktopGroup).toHaveTextContent(model)
  expect(desktopGroup?.querySelector('[type=submit]')).toBeEnabled()
  expect(desktopGroup?.parentElement).toHaveClass('md:flex-row', 'md:flex-wrap')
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
