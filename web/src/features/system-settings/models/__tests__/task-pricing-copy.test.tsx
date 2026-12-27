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
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next from 'i18next'
import { useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'

import { PHONE_LAYOUT_QUERY } from '@/hooks/use-mobile'

import { TaskUsagePricingEditor } from '../task-usage-pricing-editor'

function renderPricing(unitLabel?: Record<string, string>) {
  const onBillingExprChange = vi.fn()
  render(
    <TaskUsagePricingEditor
      billingExpr='tier("music", 1 + u("clips") * 11)'
      requestRuleExpr=''
      usageSchema={{
        action: {
          enum: ['music', 'lyrics'],
          enumLabels: {
            music: { en: 'Generate songs', ru: 'Генерация песен' },
            lyrics: { en: 'Generate lyrics', ru: 'Генерация текстов' },
          },
          description: {
            en: 'Generate songs or lyrics',
            ru: 'Генерация песен или текстов',
          },
        },
        clips: {
          type: 'number',
          unit: 'count',
          unitLabel,
          description: {
            en: 'Song generation unit price',
            ru: 'Цена генерации песни',
          },
        },
      }}
      onBillingExprChange={onBillingExprChange}
      onRequestRuleExprChange={vi.fn()}
    />
  )
  return onBillingExprChange
}

afterEach(async () => {
  await act(() => i18next.changeLanguage('en'))
})

it('edits one combination in the phone list and can fill the same price across combinations', async () => {
  const media = window.matchMedia
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...media(query),
    matches: query === PHONE_LAYOUT_QUERY,
  }))
  renderPricing({ en: 'song' })
  const list = screen.getByRole('list', { name: 'Pricing conditions' })
  const rows = within(list).getAllByRole('listitem')
  const price = within(rows[0]).getByRole('textbox', {
    name: /Song generation unit price/,
  })
  const next = within(rows[1]).getByRole('textbox', {
    name: /Song generation unit price/,
  })
  const user = userEvent.setup()
  await user.clear(price)
  await user.type(price, '0.125{Enter}')
  expect(price).toHaveValue('0.125')
  expect(next).toHaveFocus()
  await user.click(screen.getByRole('button', { name: 'Fill entire column' }))
  await user.click(
    screen.getByRole('button', { name: 'Song generation unit price' })
  )
  const fill = screen.getByRole('textbox', { name: 'Fill entire column' })
  await user.clear(fill)
  await user.type(fill, '0.375{Enter}')
  expect(price).toHaveValue('0.375')
  expect(next).toHaveValue('0.375')
})

function mockMatrixViewport() {
  const matchMedia = window.matchMedia.bind(window)
  const changes = new EventTarget()
  let phone = false
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => {
    const original = matchMedia(query)
    if (query !== PHONE_LAYOUT_QUERY) return original
    return {
      ...original,
      matches: phone,
      addEventListener: changes.addEventListener.bind(changes),
      removeEventListener: changes.removeEventListener.bind(changes),
    }
  })
  return (next: boolean) =>
    act(() => {
      phone = next
      changes.dispatchEvent(new Event('change'))
    })
}

it('keeps the active amount and unfinished decimal across matrix layouts', async () => {
  const resize = mockMatrixViewport()
  renderPricing()
  const user = userEvent.setup()
  const price = screen.getByRole('textbox', {
    name: 'Song generation unit price: Generate songs',
  })
  await user.clear(price)
  await user.type(price, '7.')
  for (const phone of [true, false]) {
    resize(phone)
    expect(
      screen.getByRole('textbox', {
        name: 'Song generation unit price: Generate songs',
      })
    ).toBe(price)
    expect(price).toHaveFocus()
    expect(price).toHaveValue('7.')
  }
  await user.type(price, '25', { skipClick: true })
  expect(price).toHaveValue('7.25')
})

it('preserves a pending fill and its focus across matrix layouts without applying it early', async () => {
  const resize = mockMatrixViewport()
  const user = userEvent.setup()
  const onChange = renderPricing()
  const header = screen.getByRole('columnheader', {
    name: /Song generation unit price/,
  })
  await user.click(
    within(header).getByRole('button', { name: 'Fill entire column' })
  )
  const fill = screen.getByRole('textbox', { name: 'Fill entire column' })
  await user.clear(fill)
  await user.type(fill, '7.25')
  for (const phone of [true, false]) {
    resize(phone)
    expect(screen.getByRole('textbox', { name: 'Fill entire column' })).toBe(
      fill
    )
    expect(fill).toHaveValue('7.25')
    expect(fill).toHaveFocus()
  }
  expect(onChange).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Apply to all rows' }))
  expect(
    screen.getByRole('textbox', {
      name: 'Song generation unit price: Generate lyrics',
    })
  ).toHaveValue('7.25')
})

it('shows localized schema explanations in the price table and calculator', async () => {
  renderPricing()
  const table = screen.getByRole('table')
  expect(within(table).getByText('Song generation unit price')).toBeVisible()
  expect(within(table).getByText('Generate songs or lyrics')).toBeVisible()
  expect(
    screen.getByRole('spinbutton', {
      name: 'Usage · Song generation unit price',
    })
  ).toBeVisible()
  expect(
    within(table).getByText(
      'Added to the usage cost. Set to 0 for no additional charge.'
    )
  ).toBeVisible()
  await act(() => i18next.changeLanguage('ru'))
  expect(within(table).getByText('Цена генерации песни')).toBeVisible()
  expect(
    screen.getByRole('combobox', { name: 'Генерация песен или текстов' })
  ).toBeVisible()
})

it('uses count unit labels in the price matrix and calculator without changing the charge', async () => {
  renderPricing({ en: 'song', ru: 'трек' })
  expect(within(screen.getByRole('table')).getByText('$/song')).toBeVisible()
  expect(
    screen.getByText(
      'Additional charge: $1 + Song generation unit price: 1 song × $11/song = $12'
    )
  ).toBeVisible()
  await act(() => i18next.changeLanguage('ru'))
  expect(within(screen.getByRole('table')).getByText('$/трек')).toBeVisible()
  expect(screen.getByText('трек')).toBeVisible()
  expect(screen.getByText(/1 трек × \$11\/трек = \$12/)).toBeVisible()
})

it('identifies pricing conditions and keeps the additional charge unchanged when sample usage changes', async () => {
  renderPricing()
  expect(
    screen.getByText('Current pricing conditions: Generate songs')
  ).toBeVisible()
  expect(
    screen.getByText(
      'Additional charge: $1 + Song generation unit price: 1 unit × $11/unit = $12'
    )
  ).toBeVisible()
  const user = userEvent.setup()
  const quantity = screen.getByRole('spinbutton', {
    name: 'Usage · Song generation unit price',
  })
  await user.clear(quantity)
  await user.type(quantity, '2')
  expect(
    screen.getByText(
      'Additional charge: $1 + Song generation unit price: 2 unit × $11/unit = $23'
    )
  ).toBeVisible()
})

it('shows localized enum choices while preserving raw values in generated billing expressions', async () => {
  const onChange = renderPricing()
  const user = userEvent.setup()
  await user.click(
    screen.getByRole('combobox', { name: 'Generate songs or lyrics' })
  )
  await user.click(screen.getByRole('option', { name: 'Generate lyrics' }))
  expect(
    screen.getByText('Current pricing conditions: Generate lyrics')
  ).toBeVisible()
  const price = screen.getByRole('textbox', {
    name: 'Song generation unit price: Generate lyrics',
  })
  await user.clear(price)
  await user.type(price, '3')
  const expression = onChange.mock.lastCall?.[0]
  expect(expression).toContain('u("action") == "music"')
  expect(expression).toContain('tier("lyrics"')
  expect(expression).not.toContain('Generate lyrics')
})

function TaskPricingDraft(props: {
  expression: string
  onChange: (next: string) => void
}) {
  const [billingExpr, setBillingExpr] = useState(props.expression)
  const [requestRuleExpr, setRequestRuleExpr] = useState(
    '(header("x-priority") == "high" ? 2 : 1)'
  )
  return (
    <TaskUsagePricingEditor
      billingExpr={billingExpr}
      requestRuleExpr={requestRuleExpr}
      usageSchema={{
        seconds: {
          type: 'number',
          unit: 'second',
          description: 'Seconds price',
        },
        mode: { enum: ['std', 'pro'] },
      }}
      onBillingExprChange={(next) => {
        setBillingExpr(next)
        props.onChange(next)
      }}
      onRequestRuleExprChange={setRequestRuleExpr}
    />
  )
}

it('lets users cancel or discard an unsupported expression and its request rules', async () => {
  const user = userEvent.setup()
  const onChange = vi.fn()
  render(
    <TaskPricingDraft
      expression='tier("custom", u("seconds") * u("seconds"))'
      onChange={onChange}
    />
  )
  const original = screen.getByRole('textbox', { name: 'Billing expression' })
  const originalValue = (original as HTMLTextAreaElement).value
  await user.click(screen.getByRole('combobox', { name: 'Editor mode' }))
  await user.click(screen.getByRole('option', { name: 'Visual editor' }))
  let dialog = screen.getByRole('alertdialog')
  expect(dialog).toHaveTextContent('resets all prices to zero')
  expect(onChange).not.toHaveBeenCalled()
  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  expect(original).toHaveValue(originalValue)
  expect(onChange).not.toHaveBeenCalled()

  await user.click(screen.getByRole('combobox', { name: 'Editor mode' }))
  await user.click(screen.getByRole('option', { name: 'Visual editor' }))
  dialog = screen.getByRole('alertdialog')
  await user.click(
    within(dialog).getByRole('button', { name: 'Switch to visual editor' })
  )
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  expect(screen.getByRole('table')).toBeVisible()
  expect(onChange).toHaveBeenLastCalledWith('tier("base", u("seconds") * 0)')
  for (const price of within(screen.getByRole('table')).getAllByRole(
    'textbox'
  )) {
    expect(price).toHaveValue('0')
  }
  await user.click(screen.getByRole('combobox', { name: 'Editor mode' }))
  await user.click(screen.getByRole('option', { name: 'Expression editor' }))
  expect(
    screen.getByRole('textbox', { name: 'Billing expression' })
  ).toHaveValue('tier("base", u("seconds") * 0)')
})

const retiredBranchExpression =
  'u("mode") == "ultra" ? tier("ultra", u("seconds") * 1.2) : u("mode") == "pro" ? tier("pro", u("seconds") * 0.8) : tier("std", u("seconds") * 0.4)'

it('opens an expression with a retired enum branch in the visual editor and keeps the remaining prices', () => {
  const onChange = vi.fn()
  render(
    <TaskPricingDraft
      expression={retiredBranchExpression}
      onChange={onChange}
    />
  )
  expect(screen.getByRole('table')).toBeVisible()
  expect(
    screen.getByRole('textbox', { name: 'Seconds price: mode: std' })
  ).toHaveValue('0.4')
  expect(
    screen.getByRole('textbox', { name: 'Seconds price: mode: pro' })
  ).toHaveValue('0.8')
  expect(
    screen.queryByText(
      'This expression cannot be represented by the price table',
      {
        exact: false,
      }
    )
  ).not.toBeInTheDocument()
  expect(onChange).not.toHaveBeenCalled()
})

it('regenerates an edited expression without its retired enum branch', async () => {
  const user = userEvent.setup()
  const onChange = vi.fn()
  render(
    <TaskPricingDraft
      expression={retiredBranchExpression}
      onChange={onChange}
    />
  )
  const price = screen.getByRole('textbox', {
    name: 'Seconds price: mode: std',
  })
  await user.clear(price)
  await user.type(price, '2')
  expect(onChange).toHaveBeenLastCalledWith(
    'u("mode") == "std" ? tier("std", u("seconds") * 2) : tier("pro", u("seconds") * 0.8)'
  )
})

it('confirms regeneration of supported expressions and preserves their prices and request rules', async () => {
  const user = userEvent.setup()
  const onChange = vi.fn()
  const expression =
    'u("mode") == "std" ? tier("old-standard", u("seconds") * 0.4) : tier("old-pro", u("seconds") * 0.8)'
  render(<TaskPricingDraft expression={expression} onChange={onChange} />)
  await user.click(screen.getByRole('combobox', { name: 'Editor mode' }))
  await user.click(screen.getByRole('option', { name: 'Expression editor' }))
  expect(
    (
      screen.getByRole('textbox', {
        name: 'Billing expression',
      }) as HTMLTextAreaElement
    ).value
  ).toContain(expression)
  expect(onChange).not.toHaveBeenCalled()
  await user.click(screen.getByRole('combobox', { name: 'Editor mode' }))
  await user.click(screen.getByRole('option', { name: 'Visual editor' }))
  const dialog = screen.getByRole('alertdialog')
  expect(dialog).toHaveTextContent(
    'replaces its original formatting and tier names'
  )
  expect(onChange).not.toHaveBeenCalled()
  await user.click(
    within(dialog).getByRole('button', { name: 'Switch to visual editor' })
  )
  expect(onChange).toHaveBeenLastCalledWith(
    'u("mode") == "std" ? tier("std", u("seconds") * 0.4) : tier("pro", u("seconds") * 0.8)'
  )
  expect(
    screen.getByRole('textbox', { name: 'Seconds price: mode: std' })
  ).toHaveValue('0.4')
  expect(
    screen.getByRole('textbox', { name: 'Seconds price: mode: pro' })
  ).toHaveValue('0.8')
  await user.click(screen.getByRole('combobox', { name: 'Editor mode' }))
  await user.click(screen.getByRole('option', { name: 'Expression editor' }))
  expect(
    (
      screen.getByRole('textbox', {
        name: 'Billing expression',
      }) as HTMLTextAreaElement
    ).value
  ).toContain('header("x-priority")')
})

it.each(['image', 'video'] as const)(
  'limits pricing fields to the resolved %s model schema',
  (kind) => {
    const usageSchema = {
      image: {
        image_count: {
          type: 'number' as const,
          unit: 'count' as const,
          unitLabel: { en: 'image', ru: 'изображение' },
          description: { en: 'Image quantity' },
        },
      },
      video: {
        seconds: {
          type: 'number' as const,
          unit: 'second' as const,
          description: { en: 'Video duration' },
        },
        resolution: {
          enum: ['720P', '1080P'],
          description: { en: 'Resolution' },
        },
      },
    }
    const field = kind === 'image' ? 'image_count' : 'seconds'
    render(
      <TaskUsagePricingEditor
        billingExpr={`tier("base", u("${field}") * 1)`}
        requestRuleExpr=''
        usageSchema={usageSchema[kind]}
        onBillingExprChange={vi.fn()}
        onRequestRuleExprChange={vi.fn()}
      />
    )
    const presentLabel = kind === 'image' ? 'Image quantity' : 'Video duration'
    const absentLabel = kind === 'image' ? 'Video duration' : 'Image quantity'
    expect(
      screen.getByRole('spinbutton', { name: `Usage · ${presentLabel}` })
    ).toBeVisible()
    expect(
      screen.queryByRole('spinbutton', { name: `Usage · ${absentLabel}` })
    ).not.toBeInTheDocument()
    if (kind === 'image') {
      expect(screen.getByText('$/image')).toBeVisible()
      expect(
        screen.queryByRole('combobox', { name: 'Resolution' })
      ).not.toBeInTheDocument()
    } else {
      expect(screen.getByRole('combobox', { name: 'Resolution' })).toBeVisible()
    }
  }
)
