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
import { toast } from 'sonner'

import {
  getServerErrorMessage,
  getServerErrorSources,
  isServerErrorCancelled,
} from './server-error-message'

const reportedErrors = new WeakSet<object>()

/** Also used when a failure has already been presented inline. */
export function markServerErrorHandled(error: unknown): void {
  for (const source of getServerErrorSources(error)) reportedErrors.add(source)
}

/** Settles an event handler's promise whose failure was already shown to
 * the user; any other rejection is rethrown so it stays visible. */
export function ignoreHandledServerError(result: unknown): void {
  if (!(result instanceof Promise)) return
  result.catch((error: unknown) => {
    if (isServerErrorCancelled(error)) return
    const sources = getServerErrorSources(error)
    if (!sources.some((source) => reportedErrors.has(source))) throw error
  })
}

export function handleServerError(
  error: unknown,
  fallbackMessage?: string,
  presentation?: { title: string; description?: string }
): void {
  if (isServerErrorCancelled(error)) return
  const sources = getServerErrorSources(error)
  const reported = sources.some((source) => reportedErrors.has(source))
  markServerErrorHandled(error)
  if (reported) return
  const message =
    presentation?.title || getServerErrorMessage(error, fallbackMessage)
  // Failures with the same text share one toast. When the server goes down,
  // every open query and retry fails at once; stacking a toast for each
  // repeats one fact many times. The toast id makes a repeat replace it.
  const description = presentation?.description
  toast.error(message, {
    id: `server-error:${message}\u001f${description ?? ''}`,
    description,
  })
}
