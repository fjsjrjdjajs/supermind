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
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18next from 'i18next'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { PHONE_LAYOUT_QUERY } from '@/hooks/use-mobile'

import { MarketShareSection } from '../components/market-share-section'
import { ModelsSection } from '../components/models-section'

type Row = { key: string; value: string | number; datum?: object }
type Tooltip = {
  mark: { visible: boolean }
  dimension: {
    content: Array<{ key: (d: object) => string; value: (d: object) => number }>
    updateContent: (rows: Row[]) => Row[]
  }
  updateElement: (el: undefined, spec: object, params: object) => void
}

type Spec = Record<string, unknown> & {
  data: Array<{ values: Array<Record<string, unknown>> }>
  color?: { range?: string[] }
  tooltip: Tooltip
}

const drawn = vi.hoisted(() => ({
  specs: [] as Spec[],
  setSelected: vi.fn(),
  hideTooltip: vi.fn(),
  tap: undefined as ((event: { datum: object }) => void) | undefined,
}))
const accent = 'rgba(200, 0, 80, 1.00)'

vi.mock('@/lib/vchart', () => ({
  VChart: (props: {
    spec: Spec
    onPointerTap?: (event: { datum: object }) => void
    onReady?: (chart: {
      setSelected: typeof drawn.setSelected
      hideTooltip: typeof drawn.hideTooltip
    }) => void
  }) => {
    drawn.specs.push(props.spec)
    drawn.tap = props.onPointerTap
    props.onReady?.({
      setSelected: drawn.setSelected,
      hideTooltip: drawn.hideTooltip,
    })
    return null
  },
}))
// jsdom computes no theme colours, so the hook hands the spec real ones.
vi.mock('@/lib/use-chart-theme', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/use-chart-theme')>()),
  useChartTheme: () => ({
    resolvedTheme: 'light',
    themeName: 'supermind-light',
    themeReady: true,
    colors: {
      series: [accent, 'rgba(1, 1, 1, 1.00)'],
      other: 'rgba(9, 9, 9, 1.00)',
      neutral: 'rgba(5, 5, 5, 1.00)',
      text: 'rgba(0, 0, 0, 1.00)',
      grid: 'rgba(7, 7, 7, 1.00)',
      surface: 'rgba(8, 8, 8, 1.00)',
      axis: 'rgba(6, 6, 6, 1.00)',
      danger: '',
      warning: '',
      success: '',
    },
  }),
}))

let originalSeparator: typeof i18next.options.nsSeparator
beforeEach(() => {
  originalSeparator = i18next.options.nsSeparator
  // Production treats the colon in "Total:" as part of the translation key.
  i18next.options.nsSeparator = false
})
afterEach(async () => {
  i18next.options.nsSeparator = originalSeparator
  i18next.removeResourceBundle('ru', 'translation')
  drawn.specs.length = 0
  drawn.setSelected.mockClear()
  drawn.hideTooltip.mockClear()
  await i18next.changeLanguage('en')
})

const point = { ts: '2026-12-08T00:00:00Z', label: 'Dec 8', tokens: 10 }

test('all twenty ranked models can be selected without a spurious Other group', async () => {
  const user = userEvent.setup()
  const models = Array.from({ length: 20 }, (_, i) => ({
    name: `model-${i + 1}`,
    vendor: 'A',
    total: 20 - i,
  }))
  const points = models.map(({ name, vendor, total }) => ({
    ...point,
    model: name,
    vendor,
    tokens: total,
  }))
  render(
    <ModelsSection
      period='week'
      rows={[]}
      history={{ buckets: 1, models, points }}
    />
  )

  expect(screen.queryByRole('button', { name: 'Other models' })).toBeNull()
  const disclosure = screen.getByRole('button', {
    name: 'Show all models',
    expanded: false,
  })
  expect(screen.queryByRole('button', { name: 'model-20' })).toBeNull()
  // With one column the two visible rows are navigated vertically.
  const firstModel = screen.getByRole('button', { name: 'model-1' })
  firstModel.focus()
  await user.keyboard('{ArrowDown}')
  expect(screen.getByRole('button', { name: 'model-2' })).toHaveFocus()
  await user.keyboard('{ArrowUp}')
  expect(firstModel).toHaveFocus()
  expect(drawn.specs.at(-1)?.data[0].values).toHaveLength(20)
  expect(screen.getByText('210')).toBeVisible()
  await user.click(disclosure)
  expect(disclosure).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getAllByRole('button', { name: /^model-/ })).toHaveLength(20)
  for (const [name, tokens] of [
    ['model-11', 10],
    ['model-20', 1],
  ] as const) {
    await user.click(screen.getByRole('button', { name }))
    expect(drawn.specs.at(-1)?.data[0].values).toMatchObject([
      { model: name, tokens },
    ])
  }
  disclosure.focus()
  await user.keyboard('{Enter}')
  expect(disclosure).toHaveAttribute('aria-expanded', 'false')
  expect(
    screen.getByRole('button', { name: 'model-20', pressed: true })
  ).toBeVisible()
  expect(screen.queryByRole('button', { name: 'model-11' })).toBeNull()
  expect(drawn.specs.at(-1)?.data[0].values).toMatchObject([
    { model: 'model-20' },
  ])
  await user.click(screen.getByRole('button', { name: 'All models' }))
  expect(drawn.specs.at(-1)?.data[0].values).toHaveLength(20)
})

test('keeps the remainder visible as a filter and model logos out of button names', async () => {
  const user = userEvent.setup()
  const models = [
    'gpt-4o',
    'claude-opus-4.8',
    'local-1',
    'local-2',
    'local-3',
    'local-4',
    'Others',
  ].map((name) => ({
    name,
    vendor: 'A',
    total: 10,
    remainder: name === 'Others',
  }))
  const points = models.map(({ name, vendor }) => ({
    ...point,
    model: name,
    vendor,
  }))
  render(
    <ModelsSection
      period='week'
      rows={[]}
      history={{ buckets: 1, models, points }}
    />
  )

  const all = screen.getByRole('button', { name: 'All models' })
  const other = screen.getByRole('button', { name: 'Other models' })
  for (const filter of [all, other]) {
    expect(filter).toHaveClass('border-border-strong')
  }
  await user.click(screen.getByRole('button', { name: 'Show all models' }))
  for (const name of ['gpt-4o', 'claude-opus-4.8', 'local-1']) {
    const button = screen.getByRole('button', { name })
    await waitFor(() =>
      expect(button.querySelector('[aria-hidden="true"] svg')).not.toBeNull()
    )
    expect(button).toHaveAccessibleName(name)
  }
  await user.click(other)
  expect(other).toHaveAttribute('aria-pressed', 'true')
  expect(all).toHaveAttribute('aria-pressed', 'false')
  expect(drawn.specs.at(-1)?.data[0].values).toMatchObject([
    { model: 'Other models', tokens: 10 },
  ])
  await user.click(all)
  expect(drawn.specs.at(-1)?.data[0].values).toHaveLength(7)
})

test('phone rankings show the list first and open the chart without dropping the list', async (ctx) => {
  const match = window.matchMedia
  const spy = vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...match(query),
    matches: query === PHONE_LAYOUT_QUERY,
  }))
  ctx.onTestFinished(() => spy.mockRestore())
  const user = userEvent.setup()
  render(
    <ModelsSection
      period='week'
      rows={[]}
      history={{
        buckets: 1,
        points: ['alpha', 'beta'].map((model) => ({
          ...point,
          model,
          vendor: 'A',
        })),
        models: ['alpha', 'beta'].map((name) => ({
          name,
          vendor: 'A',
          total: 10,
        })),
      }}
    />
  )
  expect(screen.getByText('No models match the selected filters')).toBeVisible()
  expect(
    screen.queryByRole('group', { name: 'Top Models' })
  ).not.toBeInTheDocument()
  const toggle = screen.getByRole('button', {
    name: 'Token usage over time',
    expanded: false,
  })
  await user.click(toggle)
  expect(screen.getByRole('group', { name: 'Top Models' })).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Show all models' })).toBeNull()
  expect(screen.getByText('No models match the selected filters')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'beta' }))
  await user.click(toggle)
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByRole('button', { name: 'beta' })).toBeNull()
  await user.click(toggle)
  expect(screen.getByRole('button', { name: 'beta' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
})

test('draws the Top Models chart with the leading model in the accent and no duplicate canvas legend', async () => {
  render(
    <ModelsSection
      period='week'
      rows={[]}
      history={{
        buckets: 1,
        points: [{ ...point, model: 'alpha', vendor: 'A' }],
        models: [{ name: 'alpha', vendor: 'A', total: 10 }],
      }}
    />
  )

  await waitFor(() => expect(drawn.specs.length).toBeGreaterThan(0))
  const spec = drawn.specs.at(-1)
  expect(spec?.legends).toMatchObject({ visible: false })
  expect(spec?.color?.range?.[0]).toBe(accent)
  expect(spec?.theme).toBe('supermind-light')
})

test('previewing a model in the legend targets its bar in every period without filtering the chart', async () => {
  const user = userEvent.setup()
  const days = [
    point,
    { ...point, ts: '2026-12-09T00:00:00Z', label: 'Dec 9' },
    { ...point, ts: '2026-12-10T00:00:00Z', label: 'Dec 10' },
  ]
  const models = ['alpha', 'beta'].map((name) => ({
    name,
    vendor: 'A',
    total: 30,
  }))
  render(
    <ModelsSection
      period='week'
      rows={[]}
      history={{
        buckets: 3,
        models,
        points: days.flatMap((day) =>
          models.map(({ name, vendor }) => ({ ...day, model: name, vendor }))
        ),
      }}
    />
  )
  const legendItem = screen.getByRole('button', { name: 'beta' })
  await user.hover(legendItem)
  expect(drawn.setSelected).toHaveBeenLastCalledWith(
    days.map(({ ts }) => expect.objectContaining({ model: 'beta', ts }))
  )
  expect(screen.getByRole('button', { name: 'All models' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await user.unhover(legendItem)
  expect(drawn.setSelected).toHaveBeenLastCalledWith(null)
  act(() => drawn.tap?.({ datum: { model: 'beta' } }))
  expect(drawn.hideTooltip).toHaveBeenCalledOnce()
  expect(legendItem).toHaveAttribute('aria-pressed', 'true')
})

test('changing interface language updates token totals and UTC bucket labels', async () => {
  const tokens = 1_405_000
  const history = {
    buckets: 1,
    points: [{ ...point, model: 'alpha', vendor: 'A', tokens }],
    models: [{ name: 'alpha', vendor: 'A', total: tokens }],
  }
  render(<ModelsSection history={history} rows={[]} period='week' />)
  expect(screen.getByText('1.41M')).toBeVisible()
  expect(screen.getByText(/UTC/)).toBeVisible()
  expect(drawn.specs.at(-1)?.data[0].values[0].label).toBe('Dec 8')

  i18next.addResourceBundle('ru', 'translation', { Tokens: 'Токены' })
  await act(async () => {
    await i18next.changeLanguage('ru')
  })
  expect(screen.getByText(/1,41\sмлн/)).toBeVisible()
  expect(drawn.specs.at(-1)?.data[0].values[0].label).toMatch(/8\sдек/)

  await act(async () => {
    await i18next.changeLanguage('invalid_language')
  })
  expect(
    screen.getByText(
      new Intl.NumberFormat(undefined, {
        notation: 'compact',
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(tokens)
    )
  ).toBeVisible()
})

test('names the server’s vendor placeholders in the reader’s language in the Market Share tooltip', async () => {
  i18next.addResourceBundle('ru', 'translation', {
    Other: 'Другое',
    Unknown: 'Неизвестно',
  })
  await i18next.changeLanguage('ru')
  render(
    <MarketShareSection
      period='week'
      rows={[]}
      history={{
        buckets: 1,
        points: [
          { ...point, vendor: 'OpenAI', share: 0.5 },
          { ...point, vendor: 'Unknown', share: 0.3 },
          { ...point, vendor: 'Others', share: 0.2 },
        ],
        vendors: [
          { name: 'OpenAI', total: 5, share: 0.5 },
          { name: 'Unknown', total: 3, share: 0.3 },
          { name: 'Others', remainder: true, total: 2, share: 0.2 },
        ],
      }}
    />
  )

  await waitFor(() => expect(drawn.specs.length).toBeGreaterThan(0))
  expect(screen.getByText('10')).toBeVisible()
  const name = drawn.specs.at(-1)?.tooltip.dimension.content[0].key
  expect(
    ['OpenAI', 'Unknown', 'Others'].map((vendor) => name?.({ vendor }))
  ).toEqual(['OpenAI', 'Неизвестно', 'Другое'])
})

test.each(['model', 'vendor'] as const)(
  'moves focus between %s segments within one period and restores the ordinary rows',
  async (field) => {
    const remainder = field === 'model' ? 'Other models' : 'Other'
    const points = [
      { ...point, model: 'A', vendor: 'A', share: 0.9, tokens: 90 },
      { ...point, model: 'Others', vendor: 'Others', share: 0.1, tokens: 10 },
    ]
    const names = points.map((p) => ({
      name: p.model,
      remainder: p.model === 'Others',
      vendor: p.vendor,
      total: p.tokens,
      share: p.share,
    }))
    render(
      field === 'model' ? (
        <ModelsSection
          period='week'
          rows={[]}
          history={{ buckets: 1, points, models: names }}
        />
      ) : (
        <MarketShareSection
          period='week'
          rows={[]}
          history={{ buckets: 1, points, vendors: names }}
        />
      )
    )
    await waitFor(() => expect(drawn.specs.length).toBeGreaterThan(0))
    const spec = drawn.specs.at(-1)
    if (!spec) throw new Error('Chart did not render')
    expect(spec).toMatchObject({
      barMaxWidth: 96,
      bar: { style: { stroke: 'rgba(8, 8, 8, 1.00)', lineWidth: 1 } },
    })
    const { tooltip } = spec
    expect(tooltip.mark.visible).toBe(false)
    const data = spec.data[0].values
    const rows = data.map((datum) => ({
      key: tooltip.dimension.content[0].key(datum),
      value: tooltip.dimension.content[0].value(datum),
      datum,
    }))
    const content = tooltip.dimension.updateContent(rows)
    const showTooltip = vi.fn()
    const move = (datum?: object) => {
      tooltip.updateElement(
        undefined,
        { content, data },
        {
          tooltipSpec: tooltip,
          changePositionOnly: true,
          tooltip: { tooltipHandler: { showTooltip } },
          ...(datum && { mark: { name: 'bar' }, datum }),
        }
      )
      return showTooltip.mock.lastCall?.[2].activeTooltipSpec.content
    }
    const emphasis = { fontWeight: 700, fill: 'var(--chart-1-text)' }
    expect(move(data[1])).toMatchObject([
      { key: 'Total:', value: '100' },
      {
        key: remainder,
        value: field === 'model' ? '10' : '10% · 10',
        keyStyle: emphasis,
        valueStyle: emphasis,
      },
      { key: 'A' },
    ])
    expect(move(data[0])[1]).toMatchObject({ key: 'A', keyStyle: emphasis })
    expect(move()).toMatchObject([
      { key: 'Total:' },
      { key: 'A', keyStyle: { fontWeight: 'inherit' } },
      { key: remainder, keyStyle: { fontWeight: 'inherit' } },
    ])
    expect(tooltip.dimension.updateContent([rows[1]])).toMatchObject([
      { key: 'Total:', value: '10' },
      { key: remainder },
    ])
  }
)
