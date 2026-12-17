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
export type SampleLanguage = 'curl' | 'python' | 'typescript' | 'javascript'

export type SampleEndpoint = {
  type: string
  path: string
  method: string
}

// A catalog entry can override the default route or method. A known label
// alone is not enough to decide which request body and credentials to use.
function sampleBody(endpoint: SampleEndpoint, model: string) {
  const prompt = 'Explain gravity in one sentence.'
  const messages = [{ role: 'user', content: prompt }]
  switch (`${endpoint.type} ${endpoint.path}`) {
    case 'openai /v1/chat/completions':
      return { model, messages }
    case 'openai-response /v1/responses':
      return { model, input: prompt }
    case 'anthropic /v1/messages':
      return { model, max_tokens: 1024, messages }
    case 'gemini /v1beta/models/{model}:generateContent':
    case 'gemini /v1/models/{model}:generateContent':
      // The gateway reads the first colon as the RPC method separator.
      if (model.includes(':')) return null
      return { contents: [{ parts: [{ text: prompt }] }] }
    case 'image-generation /v1/images/generations':
      return { model, prompt: 'A koi pond at sunset.' }
    case 'embeddings /v1/embeddings':
      return { model, input: 'The food was delicious.' }
    case 'jina-rerank /v1/rerank':
      return {
        model,
        query: 'What is deep learning?',
        documents: [
          'Deep learning is a subset of machine learning.',
          'The weather is sunny today.',
        ],
        top_n: 2,
      }
    default:
      return null
  }
}

// Keep data literal even when a model name contains a single quote.
function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`
}

export function buildApiSample(
  language: SampleLanguage,
  endpoint: SampleEndpoint,
  url: string,
  model: string
): string | null {
  if (endpoint.method !== 'POST') return null
  const body = sampleBody(endpoint, model)
  if (!body) return null

  let header = 'Authorization'
  const extraHeaders: Record<string, string> = {}
  if (endpoint.type === 'anthropic') {
    header = 'x-api-key'
    extraHeaders['anthropic-version'] = '2023-06-01'
  } else if (endpoint.type === 'gemini') {
    header = 'x-goog-api-key'
  }

  const bearer = header === 'Authorization'
  const json = JSON.stringify(body, null, language === 'python' ? 4 : 2)
  if (language === 'curl') {
    return [
      `curl ${shellQuote(url)} \\`,
      `  -H "${header}: ${bearer ? 'Bearer ' : ''}$API_KEY" \\`,
      ...Object.entries(extraHeaders).map(
        ([name, value]) => `  -H "${name}: ${value}" \\`
      ),
      '  -H "Content-Type: application/json" \\',
      `  -d ${shellQuote(json.replaceAll('\n', '\n  '))}`,
    ].join('\n')
  }

  const key = language === 'python' ? 'os.environ["API_KEY"]' : 'apiKey'
  const headers = [
    `"${header}": ${bearer ? '"Bearer " + ' : ''}${key},`,
    ...Object.entries(extraHeaders).map(
      ([name, value]) => `"${name}": "${value}",`
    ),
  ]
  if (language === 'python') {
    return [
      'import os',
      'import requests',
      '',
      'response = requests.post(',
      `    ${JSON.stringify(url)},`,
      '    headers={',
      ...headers.map((line) => `        ${line}`),
      '    },',
      `    json=${json.replaceAll('\n', '\n    ')},`,
      ')',
      'response.raise_for_status()',
      'print(response.json())',
    ].join('\n')
  }

  const lines = [
    'const apiKey = process.env.API_KEY',
    'if (!apiKey) throw new Error("Missing API_KEY")',
    '',
    `const response = await fetch(${JSON.stringify(url)}, {`,
    '  method: "POST",',
    '  headers: {',
    ...headers.map((line) => `    ${line}`),
    '    "Content-Type": "application/json",',
    '  },',
    `  body: JSON.stringify(${json.replaceAll('\n', '\n  ')}),`,
    '})',
    'if (!response.ok) throw new Error(await response.text())',
  ]
  if (endpoint.type === 'jina-rerank') {
    if (language === 'typescript') {
      lines.push(
        'type RerankResult = { index: number; relevance_score: number }',
        'const data = (await response.json()) as { results: RerankResult[] }'
      )
    } else {
      lines.push('const data = await response.json()')
    }
    lines.push('console.log(data.results)')
  } else if (language === 'typescript') {
    lines.push(
      'const data: unknown = await response.json()',
      'console.log(data)'
    )
  } else {
    lines.push('console.log(await response.json())')
  }
  return lines.join('\n')
}
