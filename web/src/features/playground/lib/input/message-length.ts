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
export const MAX_USER_MESSAGE_CHARACTERS = 20_000

export function countMessageCharacters(text: string): number {
  let count = 0
  for (const _ of text) count++
  return count
}

// The server counts Unicode code points. A code point occupies at most two
// UTF-16 units, so huge clipboard strings never need scanning.
export function isUserMessageTooLong(text: string): boolean {
  if (text.length <= MAX_USER_MESSAGE_CHARACTERS) return false
  if (text.length > 2 * MAX_USER_MESSAGE_CHARACTERS) return true
  return countMessageCharacters(text) > MAX_USER_MESSAGE_CHARACTERS
}

export function isInsertionTooLong(
  inserted: string,
  field?: HTMLTextAreaElement
): boolean {
  // Both textarea and CodeMirror convert Windows line breaks to LF.
  if (inserted.length > 2 * MAX_USER_MESSAGE_CHARACTERS) return true
  const text = inserted.replaceAll('\r\n', '\n')
  if (!field) return isUserMessageTooLong(text)
  return isUserMessageTooLong(
    field.value.slice(0, field.selectionStart) +
      text +
      field.value.slice(field.selectionEnd)
  )
}
