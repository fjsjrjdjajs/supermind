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
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { I18nextProvider, initReactI18next } from 'react-i18next'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { BillingHistoryDialog } from '@/features/wallet/components/dialogs/billing-history-dialog'
import { formatOrderPayment } from '@/features/wallet/lib/billing'
import { toIntlLocale } from '@/i18n/languages'
import en from '@/i18n/locales/en.json'
import ru from '@/i18n/locales/ru.json'
import { api } from '@/lib/api'
import { formatUSD } from '@/lib/currency'

const PAGE_SIZE = 10
const TOTAL_RECORDS = 25

const i18n = createInstance()

beforeEach(async () => {
  await i18n.use(initReactI18next).init({
    lng: 'en',
    fallbackLng: false,
    nsSeparator: false,
    resources: { en, ru },
    interpolation: { escapeValue: false },
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

function billingPage(page: number) {
  const first = (page - 1) * PAGE_SIZE
  const count = Math.min(PAGE_SIZE, TOTAL_RECORDS - first)
  return {
    data: {
      success: true,
      data: {
        total: TOTAL_RECORDS,
        items: Array.from({ length: count }, (_, index) => ({
          id: first + index,
          status: 'success',
          amount: 10,
          money: 10,
          trade_no: `order-${first + index}`,
          payment_method: 'stripe',
          create_time: 1,
        })),
      },
    },
  }
}

function renderDialog() {
  return render(
    <I18nextProvider i18n={i18n}>
      <BillingHistoryDialog open onOpenChange={vi.fn()} />
    </I18nextProvider>
  )
}

it('names the billing history filters and buttons', async () => {
  vi.spyOn(api, 'get').mockResolvedValue(billingPage(1))
  renderDialog()
  await screen.findByText('order-0')

  const dialog = screen.getByRole('dialog')
  expect(
    within(dialog).getByRole('textbox', { name: 'Search by order number' })
  ).toBeInTheDocument()
  expect(
    within(dialog).getByRole('combobox', { name: 'Rows per page' })
  ).toBeInTheDocument()
  for (const button of within(dialog).getAllByRole('button')) {
    expect(button).toHaveAccessibleName()
  }
  expect(
    within(dialog).getAllByRole('button', { name: /^Copy order number: / })
  ).toHaveLength(PAGE_SIZE)
  expect(
    within(dialog).getByRole('button', { name: 'Copy order number: order-3' })
  ).toBeInTheDocument()
  const pages = within(dialog).getByRole('navigation', { name: 'Page' })
  expect(
    within(pages).getByRole('button', { name: 'Go to previous page' })
  ).toHaveAttribute('aria-disabled', 'true')
  expect(
    within(pages).getByRole('button', { name: 'Go to next page' })
  ).toHaveAttribute('aria-disabled', 'false')
})

it('names the billing history buttons in Russian', async () => {
  await i18n.changeLanguage('ru')
  vi.spyOn(api, 'get').mockResolvedValue(billingPage(1))
  renderDialog()
  await screen.findByText('order-0')

  const dialog = screen.getByRole('dialog')
  expect(
    within(dialog).getAllByRole('button', {
      name: /^Копировать номер заказа: order-\d+$/,
    })
  ).toHaveLength(PAGE_SIZE)
  expect(
    within(dialog).getByRole('button', {
      name: 'Перейти на следующую страницу',
    })
  ).toBeInTheDocument()
  const pageSize = within(dialog).getByRole('combobox')
  expect(pageSize).toHaveTextContent('10 на странице')
  await userEvent.click(pageSize)
  for (const size of [10, 20, 50, 100]) {
    expect(
      screen.getByRole('option', { name: `${size} на странице` })
    ).toBeVisible()
  }
})

it('keeps keyboard focus on the page button while the next page loads', async () => {
  let resolveSecondPage: (value: ReturnType<typeof billingPage>) => void = () =>
    undefined
  vi.spyOn(api, 'get')
    .mockResolvedValueOnce(billingPage(1))
    .mockReturnValueOnce(
      new Promise((resolve) => {
        resolveSecondPage = resolve
      })
    )
  const user = userEvent.setup()
  renderDialog()
  await screen.findByText('order-0')

  const next = screen.getByRole('button', { name: 'Go to next page' })
  await user.click(next)

  expect(api.get).toHaveBeenCalledTimes(2)
  expect(next).toBeInTheDocument()
  expect(next).toHaveFocus()

  const counter = within(
    screen.getByRole('navigation', { name: 'Page' })
  ).getByText('/').parentElement
  expect(counter).toHaveAttribute('aria-live', 'polite')
  expect(counter).toHaveTextContent('2/3')

  resolveSecondPage(billingPage(2))
  await screen.findByText('order-10')
  expect(next).toHaveFocus()
  expect(
    screen.getByRole('button', { name: 'Go to previous page' })
  ).toHaveAttribute('aria-disabled', 'false')
})

it('keeps focus on the next-page button when it reaches the last page', async () => {
  vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
    const page = Number(new URLSearchParams(url.split('?')[1]).get('p'))
    return billingPage(page)
  })
  const user = userEvent.setup()
  renderDialog()
  await screen.findByText('order-0')

  const next = screen.getByRole('button', { name: 'Go to next page' })
  await user.click(next)
  await screen.findByText('order-10')
  await user.keyboard('{Enter}')
  await screen.findByText('order-20')

  expect(next).toHaveFocus()
  expect(next).toHaveAttribute('aria-disabled', 'true')
  await user.keyboard('{Enter}')
  await user.click(next)
  expect(api.get).toHaveBeenCalledTimes(3)
  expect(screen.getByText('order-20')).toBeInTheDocument()
})

it('ignores the previous-page button on the first page', async () => {
  vi.spyOn(api, 'get').mockResolvedValue(billingPage(1))
  const user = userEvent.setup()
  renderDialog()
  await screen.findByText('order-0')

  const previous = screen.getByRole('button', { name: 'Go to previous page' })
  await user.click(previous)
  previous.focus()
  await user.keyboard('{Enter}')
  await user.keyboard(' ')

  expect(api.get).toHaveBeenCalledTimes(1)
  expect(previous).toHaveFocus()
})

it('keeps both page buttons out of the tab order when there is one page', async () => {
  const onePage = billingPage(1)
  onePage.data.data.total = 3
  onePage.data.data.items = onePage.data.data.items.slice(0, 3)
  vi.spyOn(api, 'get').mockResolvedValue(onePage)
  renderDialog()
  await screen.findByText('order-0')

  for (const name of ['Go to previous page', 'Go to next page']) {
    expect(screen.getByRole('button', { name })).toBeDisabled()
  }
})

it('keeps the records on screen while another page size loads', async () => {
  let resolveLargerPage: (value: ReturnType<typeof billingPage>) => void = () =>
    undefined
  vi.spyOn(api, 'get')
    .mockResolvedValueOnce(billingPage(1))
    .mockReturnValueOnce(
      new Promise((resolve) => {
        resolveLargerPage = resolve
      })
    )
  const user = userEvent.setup()
  renderDialog()
  await screen.findByText('order-0')

  await user.click(screen.getByRole('combobox'))
  await user.click(screen.getByRole('option', { name: '20 / page' }))

  expect(api.get).toHaveBeenCalledTimes(2)
  const list = screen.getByText('order-0').closest('[aria-busy]')
  expect(list).toHaveAttribute('aria-busy', 'true')
  expect(
    screen.getAllByRole('button', { name: /^Copy order number: / })
  ).toHaveLength(PAGE_SIZE)

  resolveLargerPage(billingPage(1))
  await screen.findByText('order-0')
  expect(list).toHaveAttribute('aria-busy', 'false')
})

it('keeps the empty state instead of the skeleton while another page size loads', async () => {
  const empty = billingPage(1)
  empty.data.data.total = 0
  empty.data.data.items = []
  vi.spyOn(api, 'get')
    .mockResolvedValueOnce(empty)
    .mockReturnValueOnce(new Promise(() => undefined))
  const user = userEvent.setup()
  const { baseElement } = renderDialog()
  await screen.findByText('No billing records found')

  await user.click(screen.getByRole('combobox'))
  await user.click(screen.getByRole('option', { name: '20 / page' }))

  expect(api.get).toHaveBeenCalledTimes(2)
  expect(screen.getByText('No billing records found')).toBeVisible()
  expect(
    baseElement.querySelector('[data-slot=skeleton]')
  ).not.toBeInTheDocument()
})

it('shows no skeleton while the first page loads', () => {
  vi.spyOn(api, 'get').mockReturnValue(new Promise(() => undefined))
  const { baseElement } = renderDialog()

  expect(screen.getByRole('dialog')).toBeVisible()
  expect(
    baseElement.querySelector('[data-slot=skeleton]')
  ).not.toBeInTheDocument()
})

it('clears an unmatched order search and restores the original records', async () => {
  const empty = billingPage(1)
  empty.data.data.items = []
  empty.data.data.total = 0
  vi.spyOn(api, 'get').mockImplementation(async (url: string) =>
    url.includes('keyword=') ? empty : billingPage(1)
  )
  const user = userEvent.setup()
  renderDialog()
  await screen.findByText('order-0')
  await user.type(screen.getByRole('textbox'), 'missing')
  expect(await screen.findByText('No matching orders')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Clear search' }))
  expect(await screen.findByText('order-0')).toBeVisible()
  expect(screen.getByRole('textbox')).toHaveValue('')
})

it.each([
  ['en', '$2.5', 'USD 2.5'],
  ['ru', '2,5 $', '2,5 USD'],
  ['invalid locale', '$2.5', 'USD 2.5'],
])(
  'formats the plan price and captured order currency in %s',
  (lng, price, payment) => {
    const locale = toIntlLocale(lng)
    expect(formatUSD(2.5, locale).replaceAll('\u00a0', ' ')).toBe(price)
    expect(
      formatOrderPayment(2.5, 'USD', locale)?.replaceAll('\u00a0', ' ')
    ).toBe(payment)
    expect(
      formatOrderPayment(2.345, 'KWD', 'en')?.replaceAll('\u00a0', ' ')
    ).toBe('KWD 2.345')
    for (const currency of [
      undefined,
      '',
      'not currency',
      'QQQ',
      'XXX',
      'XTS',
    ]) {
      expect(formatOrderPayment(2.5, currency, locale)).toBeNull()
    }
  }
)

it('keeps the complete Pancake order number available to copy and labels legacy payments', async () => {
  const page = billingPage(1)
  const trade = 'WAFFO_PANCAKE-198-1798164457543-abcdef'
  Object.assign(page.data.data.items[0], {
    trade_no: trade,
    payment_method: 'waffo_pancake',
  })
  vi.spyOn(api, 'get').mockResolvedValue(page)
  const user = userEvent.setup()
  renderDialog()
  expect(await screen.findByText(trade)).toBeVisible()
  expect(screen.getByText('Waffo Pancake')).toBeVisible()
  expect(screen.getAllByText('Currency not recorded')).toHaveLength(PAGE_SIZE)
  await user.click(
    screen.getByRole('button', { name: `Copy order number: ${trade}` })
  )
  expect(await navigator.clipboard.readText()).toBe(trade)
})
