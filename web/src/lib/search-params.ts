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
import { defaultParseSearch } from '@tanstack/react-router'

// These are opaque names and identifiers. In an unquoted link the router's
// JSON parser can round a long task ID or turn an invalid channel "1e2" into 100.
const textKeys = new Set([
  'channel',
  'filter',
  'group',
  'model',
  'requestId',
  'token',
  'upstreamRequestId',
  'username',
])

export function parseConsoleSearch(search: string) {
  const values: Record<string, unknown> = defaultParseSearch(search)
  let raw: URLSearchParams | undefined
  for (const [key, value] of Object.entries(values)) {
    if (!textKeys.has(key) || typeof value === 'string') continue
    // Channels and Users share the group key with the logs, but accept a list.
    if (key === 'group' && Array.isArray(value)) continue
    raw ??= new URLSearchParams(search)
    const entries = raw.getAll(key)
    // A single ID may itself look like JSON. Leave repeated parameters to
    // route validation instead of silently choosing the first occurrence.
    if (entries.length === 1) values[key] = entries[0]
  }
  return values
}
