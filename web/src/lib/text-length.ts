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
// Count Unicode code points like Go's utf8.RuneCountInString without allocating an array.
export function countCharacters(text: string): number {
  let count = 0
  for (const _ of text) count++
  return count
}

// Match strings.TrimSpace on the gateway. JS trim() drops a BOM but
// keeps U+0085, so it can report a different length for pasted labels.
export function trimUnicodeSpace(text: string) {
  const space = /\p{White_Space}/u
  let start = 0
  let end = text.length
  while (start < end && space.test(text[start])) start++
  while (end > start && space.test(text[end - 1])) end--
  return text.slice(start, end)
}

export interface TextLimit {
  value?: string
  max: number
  /** An unchanged, previously accepted value may be kept on edit. */
  original?: string | null
}

export function textLengthState({ value = '', max, original }: TextLimit) {
  const current = countCharacters(value)
  return { current, max, overLimit: current > max && value !== original }
}

export type TextLengthState = ReturnType<typeof textLengthState>
