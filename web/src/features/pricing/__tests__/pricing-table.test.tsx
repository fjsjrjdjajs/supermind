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
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'

import { PricingTable } from '../components/pricing-table'

it('keeps the page on an availability refresh, clamps a shorter catalog and resets for new filters', async () => {
  const original = Array.from({ length: 41 }, (_, index) => ({
    id: index + 1,
    model_name: `model-${index + 1}`,
    enable_groups: ['default'],
    availability: { state: 'connected' as const },
  }))
  const updated = original.map((model) => ({
    ...model,
    availability: { state: 'responding' as const },
  }))
  const { rerender } = render(
    <PricingTable models={original} filterKey='default' />
  )
  await userEvent.click(screen.getByRole('button', { name: 'Go to last page' }))
  expect(screen.getByText('model-41')).toBeVisible()
  await act(async () =>
    rerender(<PricingTable models={updated} filterKey='default' />)
  )
  expect(
    within(screen.getByRole('row', { name: /model-41/ })).getByText(
      'Responding'
    )
  ).toBeVisible()
  rerender(<PricingTable models={updated.slice(0, 40)} filterKey='default' />)
  expect(screen.getByText('model-21')).toBeVisible()
  rerender(<PricingTable models={updated} filterKey='premium' />)
  expect(screen.getByText('model-1')).toBeVisible()
})

it('keeps the availability of the selected group next to the correct model in table view', () => {
  const model = {
    id: 8,
    model_name: 'orbit',
    enable_groups: ['default', 'team'],
    availability: { state: 'responding' as const },
    availability_by_group: {
      default: { state: 'connected' as const },
      team: { state: 'responding' as const },
    },
  }
  const { rerender } = render(
    <PricingTable models={[model]} selectedGroup='default' />
  )
  expect(
    within(screen.getByRole('row', { name: /orbit/ })).getByText(
      'No recent check'
    )
  ).toBeVisible()
  rerender(<PricingTable models={[model]} selectedGroup='team' />)
  expect(screen.getByText('Responding')).toBeVisible()
  expect(screen.queryByText('No recent check')).toBeNull()
})

it('restores optional catalog fields when another model supplies them, including a free cache read', () => {
  const first = {
    id: 1,
    model_name: 'atlas',
    tags: ' , ',
    enable_groups: [],
    billing_mode: 'tiered_expr',
    billing_expr: 'tier("base", p * 4 + c * 8)',
  }
  const { rerender } = render(<PricingTable models={[first]} />)
  const headers = ['Cached', 'Model vendor', 'Tags', 'API formats', 'Groups']
  for (const name of headers) {
    expect(screen.queryByRole('columnheader', { name })).toBeNull()
  }
  const second = {
    ...first,
    id: 2,
    model_name: 'orbit',
    vendor_name: 'Vendor',
    tags: 'vision',
    enable_groups: ['team'],
    supported_endpoint_types: ['openai'],
    billing_expr: 'tier("base", p * 4 + c * 8 + cr * 0)',
  }
  rerender(<PricingTable models={[first, second]} />)
  for (const name of headers) {
    expect(screen.getByRole('columnheader', { name })).toBeVisible()
  }
  expect(
    within(screen.getByRole('row', { name: /orbit/ })).getByText('$0')
  ).toBeVisible()
})

it('matches the cache column to the active rate without moving focus on a time change', (ctx) => {
  vi.useFakeTimers()
  ctx.onTestFinished(() => {
    vi.useRealTimers()
  })
  vi.setSystemTime(new Date('2026-09-07T11:59:59Z'))
  const model = {
    id: 1,
    model_name: 'atlas',
    enable_groups: ['team'],
    billing_mode: 'tiered_expr',
    billing_expr:
      'hour("UTC") < 12 ? tier("day", p * 1 + c * 2) : tier("night", p * 1 + cr * 0.1 + c * 2)',
  }
  render(<PricingTable models={[model]} onModelClick={vi.fn()} />)
  const opener = screen.getByRole('button', { name: 'atlas' })
  opener.focus()
  const cached = { name: 'Cached' }
  expect(screen.queryByRole('columnheader', cached)).toBeNull()
  act(() => vi.advanceTimersByTime(1000))
  expect(screen.getByRole('columnheader', cached)).toBeVisible()
  expect(screen.getByText('$0.1')).toBeVisible()
  expect(opener).toHaveFocus()
  vi.setSystemTime(new Date('2026-09-08T10:00:00Z'))
  fireEvent(document, new Event('visibilitychange'))
  expect(screen.queryByRole('columnheader', cached)).toBeNull()
  expect(opener).toHaveFocus()
})

it('opens secondary fields on a narrow catalog without navigating away from the table', async () => {
  const width = vi
    .spyOn(Element.prototype, 'clientWidth', 'get')
    .mockReturnValue(698)
  try {
    const onModelClick = vi.fn()
    const model = {
      id: 8,
      model_name: 'provider/model-8',
      vendor_name: 'Vendor',
      tags: 'vision',
      enable_groups: ['team-8'],
      supported_endpoint_types: ['openai'],
    }
    const user = userEvent.setup()
    const models = [model]
    const { rerender } = render(
      <PricingTable models={models} onModelClick={onModelClick} />
    )
    const row = screen.getByRole('row', { name: /provider\/model-8/ })
    const disclosure = within(row).getByRole('button', {
      name: 'Details for row 1',
    })
    expect(within(row).queryByText('team-8')).toBeNull()
    await user.click(disclosure)
    expect(disclosure).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('team-8')).toBeVisible()
    expect(screen.getByText('vision')).toBeVisible()
    // At laptop width, four fields must form two pairs, not three plus one.
    const fields = screen.getAllByRole('term')
    expect(fields).toHaveLength(4)
    expect(fields[0].closest('dl')).toHaveClass(/:grid-cols-2$/)
    expect(onModelClick).not.toHaveBeenCalled()
    await user.click(disclosure)
    expect(screen.queryByText('team-8')).toBeNull()
    await user.click(row)
    expect(onModelClick).toHaveBeenCalledExactlyOnceWith(model.model_name)
    // The drawer opening and closing each render the catalog again.
    rerender(<PricingTable models={models} onModelClick={onModelClick} />)
    expect(
      within(row).getByRole('button', { name: model.model_name })
    ).toHaveFocus()
  } finally {
    width.mockRestore()
  }
})

it('gives formats and groups a shared second line when the cache moves into details', async () => {
  const width = vi
    .spyOn(Element.prototype, 'clientWidth', 'get')
    .mockReturnValue(607)
  try {
    const model = {
      id: 8,
      model_name: 'provider/model-8',
      vendor_name: 'Vendor',
      tags: 'vision',
      billing_mode: 'tiered_expr',
      billing_expr: 'tier("base", p * 4 + c * 8 + cr * 1)',
      enable_groups: ['team-8'],
      supported_endpoint_types: ['openai', 'openai-response', 'anthropic'],
    }
    const user = userEvent.setup()
    render(<PricingTable models={[model]} />)
    await user.click(screen.getByRole('button', { name: 'Details for row 1' }))
    const fields = screen.getAllByRole('term')
    expect(fields).toHaveLength(5)
    expect(fields[0].closest('dl')).toHaveClass('flex-wrap')
    expect(fields[3]).toHaveTextContent('API formats')
    expect(fields[4]).toHaveTextContent('Groups')
    const more = screen.getByRole('button', { name: 'API formats' })
    await user.click(more)
    const formats = await screen.findByRole('dialog', { name: 'API formats' })
    expect(within(formats).getByText('Anthropic Messages')).toBeVisible()
    await user.keyboard('{Escape}')
    expect(more).toHaveFocus()
  } finally {
    width.mockRestore()
  }
})

it('keeps formats and groups together when optional fields disappear on a tablet', async () => {
  const width = vi
    .spyOn(Element.prototype, 'clientWidth', 'get')
    .mockReturnValue(470)
  try {
    const model = {
      id: 8,
      model_name: 'provider/model-8',
      enable_groups: ['team-8'],
      supported_endpoint_types: ['openai', 'openai-response', 'anthropic'],
    }
    const user = userEvent.setup()
    const { rerender } = render(
      <PricingTable
        models={[{ ...model, vendor_name: 'Vendor', tags: 'chat' }]}
      />
    )
    await user.click(screen.getByRole('button', { name: 'Details for row 1' }))
    const fields = screen.getAllByRole('term')
    expect(fields).toHaveLength(5)
    expect(fields[3]).toHaveTextContent('API formats')
    expect(fields[4]).toHaveTextContent('Groups')
    expect(fields[0].closest('dl')).toHaveClass('[&>div]:flex-[1_1_30%]')

    rerender(<PricingTable models={[model]} />)
    const remaining = screen.getAllByRole('term')
    expect(remaining.map((field) => field.textContent)).toEqual([
      'Type',
      'API formats',
      'Groups',
    ])
    expect(remaining[0].closest('dl')).toHaveClass(
      /:grid-cols-2$/,
      /:col-span-full$/
    )
    expect(screen.getByText('team-8')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'API formats' }))
    const formats = await screen.findByRole('dialog', { name: 'API formats' })
    expect(within(formats).getByText('Anthropic Messages')).toBeVisible()
  } finally {
    width.mockRestore()
  }
})

it('keeps expanded details with their model after sorting or filtering', async () => {
  const width = vi
    .spyOn(Element.prototype, 'clientWidth', 'get')
    .mockReturnValue(800)
  try {
    const first = {
      id: 1,
      model_name: 'atlas',
      tags: 'chat',
      enable_groups: ['team-1'],
    }
    const second = {
      id: 2,
      model_name: 'orbit',
      tags: 'vision',
      enable_groups: ['team-2'],
    }
    const { rerender } = render(<PricingTable models={[first, second]} />)
    await userEvent.click(
      screen.getByRole('button', { name: 'Details for row 1' })
    )
    expect(screen.getByText('team-1')).toBeVisible()
    rerender(<PricingTable models={[second, first]} />)
    expect(screen.getByText('team-1')).toBeVisible()
    expect(screen.queryByText('team-2')).toBeNull()
    rerender(<PricingTable models={[second]} />)
    expect(screen.queryByText('team-1')).toBeNull()
    expect(screen.queryByText('team-2')).toBeNull()
    expect(
      screen.getByRole('button', { name: 'Details for row 1' })
    ).toHaveAttribute('aria-expanded', 'false')
  } finally {
    width.mockRestore()
  }
})

it('makes room for the name and prices when the browser uses larger text', async () => {
  const width = vi
    .spyOn(Element.prototype, 'clientWidth', 'get')
    .mockReturnValue(1200)
  const root = document.documentElement
  const original = root.style.fontSize
  try {
    root.style.fontSize = '20px'
    const model = {
      id: 1,
      model_name: 'atlas',
      tags: 'vision',
      enable_groups: ['team'],
    }
    render(<PricingTable models={[model]} />)
    const row = within(screen.getByRole('row', { name: /atlas/ }))
    expect(row.queryByText('vision')).toBeNull()
    await userEvent.click(
      row.getByRole('button', { name: 'Details for row 1' })
    )
    expect(screen.getByText('vision')).toBeVisible()
    expect(screen.getByText('team')).toBeVisible()
  } finally {
    root.style.fontSize = original
    width.mockRestore()
  }
})

it('updates the displayed price and unit when the table keeps the same models', () => {
  const models = [
    {
      id: 2,
      model_name: 'atlas',
      enable_groups: ['default'],
      billing_mode: 'tiered_expr',
      billing_expr: 'tier("base", p * 4 + c * 8)',
    },
  ]
  const { rerender } = render(<PricingTable models={models} tokenUnit='M' />)
  const prices = within(screen.getByRole('row', { name: /atlas/ }))
  expect(prices.getByText(/1M tokens/)).toBeVisible()
  expect(prices.getByText('4')).toBeVisible()
  rerender(<PricingTable models={models} tokenUnit='K' />)
  expect(prices.getByText(/1K tokens/)).toBeVisible()
  expect(prices.getByText('0.004')).toBeVisible()
})

it('opens hidden metadata from the table without also opening the model', async () => {
  const onModelClick = vi.fn()
  const user = userEvent.setup()
  const model = {
    id: 21,
    model_name: 'atlas',
    tags: 'chat,audio,vision',
    enable_groups: ['team-1', 'team-2', 'team-3'],
    supported_endpoint_types: ['openai', 'openai-response', 'anthropic'],
  }
  render(<PricingTable models={[model]} onModelClick={onModelClick} />)
  const row = within(screen.getByRole('row', { name: /atlas/ }))
  for (const [label, extra] of [
    ['Show all tags', 'vision'],
    ['Groups', 'team-3'],
    ['API formats', 'Anthropic Messages'],
  ] as const) {
    const trigger = row.getByRole('button', { name: label })
    await user.click(trigger)
    const more = within(await screen.findByRole('dialog', { name: label }))
    await user.click(more.getByText(extra))
    expect(onModelClick).not.toHaveBeenCalled()
    await user.keyboard('{Escape}')
    expect(trigger).toHaveFocus()
  }
})

it('reserves the same decorative icon slot for models with and without a configured logo', () => {
  const models = [
    {
      id: 1,
      model_name: 'atlas',
      icon: 'TestIcon',
      enable_groups: ['default'],
    },
    {
      id: 2,
      model_name: 'custom/very-long-identifier-without-logo',
      enable_groups: ['default'],
    },
  ]
  render(<PricingTable models={models} onModelClick={vi.fn()} />)
  for (const model of models) {
    const opener = screen.getByRole('button', { name: model.model_name })
    expect(within(opener).getByText(model.model_name)).toHaveClass(
      'text-balance',
      'wrap-anywhere'
    )
    expect(opener.previousElementSibling).toHaveAttribute('aria-hidden', 'true')
    expect(opener.parentElement).toHaveClass('grid')
    expect(opener).toHaveClass(
      'justify-start',
      'text-start',
      'whitespace-normal'
    )
  }
})
