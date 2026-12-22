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
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

import { expect, test } from 'vitest'

import en from '../locales/en.json'
import ru from '../locales/ru.json'

const SRC = resolve(import.meta.dirname, '../..')

// docs/translation-glossary.md, "Placeholders": a placeholder names what the
// field takes and never ends with an ellipsis. The only exception is a value
// pattern, where "..." stands for the characters the user types.
const VALUE_PATTERNS = new Set(['org-...'])
// Three dots or the ellipsis character at the end: matches "Filter..." and
// "Search…", not "Search" or "org-...-id".
const TRAILING_ELLIPSIS = /(\.\.\.|…)\s*$/
// Where a placeholder prop or variable takes its value: matches
// "placeholder={", "searchPlaceholder:", "props.placeholder ??" and
// "const placeholderText =", not "placeholder ==" or "placeholderData =>".
const PLACEHOLDER_START =
  /\b\w*[pP]laceholder\w*\s*(?:=\s*\{|\?\?|:(?!:)|=(?![=>]))/g
// The key of a t() call: matches "t('Model Name')" and "t(\n  'Search')",
// not "t(key)" or "at('x')".
const TRANSLATION_CALL = /\bt\(\s*'((?:[^'\\]|\\.)*)'/g

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      return entry.name === '__tests__' ? [] : sourceFiles(path)
    }
    // A TypeScript source: matches "toolbar.tsx" and "time.ts", not
    // "toolbar.test.tsx" or "en.json".
    return /(?<!\.test)\.tsx?$/.test(entry.name) ? [path] : []
  })
}

// The expression after a placeholder start: up to the closing brace of a JSX
// attribute, or to the first comma, semicolon or line end outside brackets.
function expressionAt(text: string, start: number, inBraces: boolean): string {
  const rest = text.slice(start)
  let depth = inBraces ? 1 : 0
  const end = [...rest].findIndex((char) => {
    if ('([{'.includes(char)) depth++
    if (')]}'.includes(char)) depth--
    if (depth < 0 || (inBraces && depth === 0)) return true
    return depth === 0 && ',;\n'.includes(char)
  })
  return end === -1 ? rest : rest.slice(0, end)
}

function placeholderKeys(file: string): string[] {
  const text = readFileSync(file, 'utf8')
  return [...text.matchAll(PLACEHOLDER_START)].flatMap((match) => {
    const end = match.index + match[0].length
    const expression = expressionAt(text, end, match[0].endsWith('{'))
    return [...expression.matchAll(TRANSLATION_CALL)].map((call) =>
      call[1].replaceAll("\\'", "'")
    )
  })
}

const placeholders = sourceFiles(SRC).flatMap((file) =>
  placeholderKeys(file).map((key) => ({ file: relative(SRC, file), key }))
)

test('the scan finds the placeholders of the console', () => {
  const keys = placeholders.map((placeholder) => placeholder.key)
  expect(keys).toContain('Search by API key')
  expect(keys).toContain('Model Name')
  expect(keys).toContain('Search by model name, provider, API format, or tag')
})

test.each(['en', 'ru'] as const)(
  'placeholders do not end with an ellipsis (%s)',
  (lng) => {
    const translation: Record<string, string> = (lng === 'en' ? en : ru)
      .translation
    const offences = placeholders
      .filter(({ key }) => !VALUE_PATTERNS.has(key))
      .filter(({ key }) => TRAILING_ELLIPSIS.test(translation[key] ?? key))
      .map(({ file, key }) => `${file}: ${key}`)
    expect(offences).toEqual([])
  }
)
