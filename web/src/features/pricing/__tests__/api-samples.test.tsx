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
// @vitest-environment-options {"url":"https://console.test"}
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ModelDetailsApi } from '../components/model-details-api'
import type { PricingModel } from '../types'

const server = vi.hoisted(() => ({ address: 'https://gateway.test/' }))
vi.mock('@/hooks/use-status', () => ({
  useStatus: () => ({
    status: { server_address: server.address },
    loading: false,
    error: null,
  }),
}))

afterEach(() => {
  cleanup()
  server.address = 'https://gateway.test/'
})

function pricingModel(
  modelName: string,
  endpointTypes: string[]
): PricingModel {
  return {
    id: 1,
    enable_groups: ['default'],
    model_name: modelName,
    supported_endpoint_types: endpointTypes,
  }
}

function renderApiTab(model: PricingModel) {
  return render(
    <ModelDetailsApi
      model={model}
      endpointMap={{
        openai: { path: '/v1/chat/completions', method: 'POST' },
        'openai-response': { path: '/v1/responses', method: 'POST' },
        anthropic: { path: '/v1/messages', method: 'POST' },
        gemini: {
          path: '/v1beta/models/{model}:generateContent',
          method: 'POST',
        },
        'image-generation': { path: '/v1/images/generations', method: 'POST' },
        'jina-rerank': { path: '/v1/rerank', method: 'POST' },
        embeddings: { path: '/v1/embeddings', method: 'POST' },
      }}
    />
  )
}

function parameterNames(): string[] {
  return screen
    .getAllByRole('row')
    .map((row) => row.querySelector('td:first-child code')?.textContent ?? '')
    .filter(Boolean)
}

it('keeps the configured URL and explains a default server address on a different origin', () => {
  server.address = 'http://localhost:3000/'
  const { container } = renderApiTab(pricingModel('demo', ['openai']))
  expect(
    screen.getByText(/These examples use the default server address/)
  ).toBeVisible()
  expect(container).toHaveTextContent(
    'http://localhost:3000/v1/chat/completions'
  )
})

describe('API tab of a rerank model', () => {
  const rerank = pricingModel('BAAI/bge-reranker-v2-m3', ['jina-rerank'])

  it('shows a rerank request in every sample language', async () => {
    const user = userEvent.setup()
    const { container } = renderApiTab(rerank)

    const samples = [
      ['cURL', 'curl '],
      ['Python', 'requests.post('],
      ['TypeScript', 'results: RerankResult[]'],
      ['JavaScript', 'console.log(data.results)'],
    ]
    for (const [label, marker] of samples) {
      await user.click(screen.getByRole('tab', { name: label }))
      const code = container.textContent ?? ''
      expect(code, label).toContain(marker)
      expect(code, label).toContain('https://gateway.test/v1/rerank')
      expect(code, label).toContain('query')
      expect(code, label).toContain('documents')
      expect(code, label).toMatch(/\bAPI_KEY\b/)
      expect(code, label).toContain('Authorization')
      expect(code, label).not.toContain('embeddings')
      expect(code, label).not.toContain('input')
    }
  })

  it('lists the rerank parameters', () => {
    renderApiTab(rerank)
    const names = parameterNames()
    expect(names).toEqual(
      expect.arrayContaining([
        'query',
        'documents',
        'top_n',
        'return_documents',
      ])
    )
    expect(names).not.toContain('input')
  })

  it('keeps the embedding sample and parameters for an embedding model', () => {
    const { container } = renderApiTab(
      pricingModel('text-embedding-3-small', ['embeddings'])
    )
    expect(container.textContent).toContain(
      'https://gateway.test/v1/embeddings'
    )
    expect(parameterNames()).toContain('input')
  })
})

it('copies the displayed Gemini sample with the gateway URL and a key header in every language', async () => {
  const user = userEvent.setup()
  renderApiTab(pricingModel('gemini-2.5-flash', ['openai', 'gemini']))
  const format = screen.getByRole('tablist', { name: 'API format' })
  expect(format).toHaveClass('flex-wrap')
  await user.click(
    within(format).getByRole('tab', { name: 'OpenAI Chat Completions' })
  )
  await user.keyboard('{ArrowRight}{Enter}')
  expect(
    within(format).getByRole('tab', { name: 'Gemini', selected: true })
  ).toHaveFocus()
  const path = '/v1beta/models/gemini-2.5-flash:generateContent'
  expect(screen.getByText('POST')).toBeVisible()
  expect(screen.getByText(path)).toBeVisible()
  expect(screen.queryByRole('columnheader', { name: 'Default' })).toBeNull()
  expect(screen.queryByRole('columnheader', { name: 'Range' })).toBeNull()
  expect(parameterNames()).toContain('contents')
  expect(parameterNames()).not.toContain('temperature')

  for (const [label, key] of [
    ['cURL', '$API_KEY'],
    ['Python', 'os.environ["API_KEY"]'],
    ['TypeScript', 'process.env.API_KEY'],
    ['JavaScript', 'process.env.API_KEY'],
  ]) {
    await user.click(screen.getByRole('tab', { name: label }))
    const editor = screen.getByRole('textbox', { name: /.+/ })
    const body = editor.closest('.code-block-scroll')
    const copy = screen.getByRole('button', { name: 'Copy code' })
    expect(body).toHaveClass('pl-4')
    expect(body).not.toContainElement(copy)
    await user.click(copy)
    const code = await navigator.clipboard.readText()
    expect(code.split('\n')).toEqual(
      Array.from(
        editor.querySelectorAll('.cm-line'),
        (line) => line.textContent
      )
    )
    expect(code).toContain(`https://gateway.test${path}`)
    expect(code).toContain('x-goog-api-key')
    expect(code).toContain(key)
    expect(code).toContain('contents')
    expect(code).not.toMatch(/\?key=|YOUR_API_KEY|NEW_API_KEY|Authorization/)
  }
})

it('keeps the language when changing formats and uses the selected request body and headers', async () => {
  const user = userEvent.setup()
  renderApiTab(
    pricingModel('alias', [
      'openai',
      'anthropic',
      'openai-response',
      'image-generation',
    ])
  )
  await user.click(screen.getByRole('tab', { name: 'Python' }))
  for (const [label, path, header, field] of [
    [
      'OpenAI Chat Completions',
      '/v1/chat/completions',
      'Authorization',
      'messages',
    ],
    ['Anthropic Messages', '/v1/messages', 'x-api-key', 'max_tokens'],
    ['OpenAI Responses', '/v1/responses', 'Authorization', 'input'],
    ['Image', '/v1/images/generations', 'Authorization', 'prompt'],
  ]) {
    await user.click(screen.getByRole('tab', { name: label }))
    await user.click(screen.getByRole('button', { name: 'Copy code' }))
    const code = await navigator.clipboard.readText()
    expect(code).toContain('os.environ["API_KEY"]')
    expect(code).toContain(`https://gateway.test${path}`)
    expect(code).toContain(header)
    expect(code).toContain(field)
    expect(code).not.toContain('temperature')
    expect(parameterNames()).toContain(field)
  }
})

it('does not offer a Gemini command that would route to a shorter model name', () => {
  renderApiTab(pricingModel('gemini:latest', ['gemini']))
  expect(screen.queryByRole('button', { name: 'Copy code' })).toBeNull()
  expect(screen.getByText('POST')).toBeVisible()
})

it('quotes a model name as data in the copied shell command', async () => {
  const user = userEvent.setup()
  renderApiTab(pricingModel(`team/it's "blue"`, ['openai']))
  await user.click(screen.getByRole('button', { name: 'Copy code' }))
  expect(await navigator.clipboard.readText()).toContain(
    String.raw`team/it'\''s \"blue\"`
  )
})

it.each([
  ['openai', 'GET', '/v1/chat/completions'],
  ['openai', 'POST', '/v1/audio/transcriptions'],
  ['custom', 'POST', '/v1/custom'],
])('shows only the route for unsupported %s %s %s', (type, method, path) => {
  render(
    <ModelDetailsApi
      model={pricingModel('alias', [type])}
      endpointMap={{ [type]: { method, path } }}
    />
  )

  expect(screen.getByText(method)).toBeVisible()
  expect(screen.getByText(path)).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Copy code' })).toBeNull()
  expect(screen.queryByRole('table')).toBeNull()
  expect(screen.queryByRole('textbox')).toBeNull()
})

it('shows defaults and allowed values separately and wraps parameter descriptions', () => {
  renderApiTab(pricingModel('alias', ['embeddings']))
  expect(screen.getByRole('columnheader', { name: 'Default' })).toBeVisible()
  expect(screen.getByRole('columnheader', { name: 'Range' })).toBeVisible()
  expect(screen.queryByText('Supported parameters')).toBeNull()
  const cells = within(
    screen.getByRole('row', { name: /encoding_format/ })
  ).getAllByRole('cell')
  expect(cells[2]).toHaveTextContent(/^float$/)
  expect(cells[3]).toHaveTextContent(/float.*base64/)
  expect(cells[4]).toHaveClass('whitespace-normal')
  expect(cells[4].querySelector('.truncate')).toBeNull()
})

it('uses the path and method of each model sharing one API format', async () => {
  const user = userEvent.setup()
  const standard = pricingModel('atlas/standard', ['openai'])
  const endpointMap = {
    openai: { path: '/v1/chat/completions', method: 'POST' },
  }
  const regional = {
    ...pricingModel('atlas/regional', ['openai']),
    endpoint_overrides: {
      openai: { path: '/north/v2/chat/completions', method: 'PUT' },
    },
  }
  const { rerender } = render(
    <ModelDetailsApi model={regional} endpointMap={endpointMap} />
  )
  expect(screen.getByText('/north/v2/chat/completions')).toBeVisible()
  expect(screen.getByText('PUT')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Copy code' })).toBeNull()

  rerender(<ModelDetailsApi model={standard} endpointMap={endpointMap} />)
  expect(screen.getByText('POST')).toBeVisible()
  for (const name of ['cURL', 'Python', 'TypeScript', 'JavaScript']) {
    await user.click(screen.getByRole('tab', { name }))
    await user.click(screen.getByRole('button', { name: 'Copy code' }))
    const code = await navigator.clipboard.readText()
    expect(code).toContain('https://gateway.test/v1/chat/completions')
    expect(code).toContain('atlas/standard')
    expect(code).not.toContain('/north/')
  }
})
