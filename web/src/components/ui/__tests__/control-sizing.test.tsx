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
import { describe, expect, test } from 'vitest'

import { Button } from '../button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../dropdown-menu'
import { Input } from '../input'
import { InputGroup, InputGroupInput } from '../input-group'
import { NativeSelect, NativeSelectOption } from '../native-select'
import { Select, SelectTrigger, SelectValue } from '../select'
import { Toggle } from '../toggle'

// Controls that sit on one row must share a height, or toolbars and form rows
// go ragged. 32px is the default, 28px the compact size.
describe('control sizing', () => {
  test('a menu measures its primary button at full width even during a press', async () => {
    const user = userEvent.setup()
    render(
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button />}>Add Rule</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Blank Rule</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    )

    const trigger = screen.getByRole('button', { name: 'Add Rule' })
    expect(trigger).toHaveAttribute('aria-haspopup', 'menu')
    expect(trigger).not.toHaveClass(/^active:scale-/)
    await user.click(trigger)
    expect(screen.getByRole('menu')).toHaveClass('w-(--anchor-width)')
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
  })

  test('default controls share the 32px height', () => {
    render(
      <>
        <Button>Save</Button>
        <Input aria-label='Name' />
        <InputGroup data-testid='group'>
          <InputGroupInput aria-label='Search' />
        </InputGroup>
        <NativeSelect aria-label='Region'>
          <NativeSelectOption value='eu'>EU</NativeSelectOption>
        </NativeSelect>
        <Select>
          <SelectTrigger aria-label='Model'>
            <SelectValue />
          </SelectTrigger>
        </Select>
        <Toggle aria-label='Pin'>Pin</Toggle>
      </>
    )

    expect(screen.getByRole('button', { name: 'Save' })).toHaveClass('h-8')
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveClass('h-8')
    expect(screen.getByTestId('group')).toHaveClass('h-8')
    expect(screen.getByRole('combobox', { name: 'Region' })).toHaveClass('h-8')
    expect(screen.getByRole('combobox', { name: 'Model' })).toHaveClass(
      'data-[size=default]:h-8'
    )
    expect(screen.getByRole('button', { name: 'Pin' })).toHaveClass('h-8')
  })

  test('compact controls share the 28px height', () => {
    render(
      <>
        <Button size='sm'>Save</Button>
        <NativeSelect aria-label='Region' size='sm'>
          <NativeSelectOption value='eu'>EU</NativeSelectOption>
        </NativeSelect>
        <Select>
          <SelectTrigger aria-label='Model' size='sm'>
            <SelectValue />
          </SelectTrigger>
        </Select>
        <Toggle aria-label='Pin' size='sm'>
          Pin
        </Toggle>
      </>
    )

    expect(screen.getByRole('button', { name: 'Save' })).toHaveClass('h-7')
    expect(screen.getByRole('combobox', { name: 'Region' })).toHaveClass(
      'data-[size=sm]:h-7'
    )
    expect(screen.getByRole('combobox', { name: 'Model' })).toHaveClass(
      'data-[size=sm]:h-7'
    )
    expect(screen.getByRole('button', { name: 'Pin' })).toHaveClass('h-7')
  })

  test('icon buttons are square at the height of their text size', () => {
    render(
      <>
        <Button size='icon' aria-label='Default' />
        <Button size='icon-sm' aria-label='Small' />
        <Button size='icon-lg' aria-label='Large' />
        <Button size='lg'>Continue</Button>
      </>
    )

    expect(screen.getByRole('button', { name: 'Default' })).toHaveClass(
      'size-8'
    )
    expect(screen.getByRole('button', { name: 'Small' })).toHaveClass('size-7')
    expect(screen.getByRole('button', { name: 'Large' })).toHaveClass('size-10')
    expect(screen.getByRole('button', { name: 'Continue' })).toHaveClass('h-10')
  })

  test('actions and fields each use one focus treatment', () => {
    render(
      <>
        <Button>Save</Button>
        <Toggle aria-label='Pin'>Pin</Toggle>
        <Input aria-label='Name' />
        <NativeSelect aria-label='Region'>
          <NativeSelectOption value='eu'>EU</NativeSelectOption>
        </NativeSelect>
      </>
    )

    expect(screen.getByRole('button', { name: 'Save' })).toHaveClass(
      'focus-ring'
    )
    expect(screen.getByRole('button', { name: 'Pin' })).toHaveClass(
      'focus-ring'
    )
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveClass(
      'focus-field'
    )
    expect(screen.getByRole('combobox', { name: 'Region' })).toHaveClass(
      'focus-field'
    )
  })

  test('an invalid field still changes when it takes keyboard focus', () => {
    render(
      <>
        <Input aria-label='Name' aria-invalid />
        <InputGroup data-testid='group'>
          <InputGroupInput aria-label='Search' aria-invalid />
        </InputGroup>
      </>
    )

    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveClass(
      'aria-invalid:focus-visible:shadow-[inset_0_0_0_2px_var(--destructive)]'
    )
    expect(screen.getByTestId('group')).toHaveClass(
      'has-[[data-slot][aria-invalid=true]:focus-visible]:shadow-[inset_0_0_0_2px_var(--destructive)]'
    )
  })
})
