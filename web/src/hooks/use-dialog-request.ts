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
import { useCallback, useLayoutEffect, useRef } from 'react'

/** Only the last request in the current dialog may update its controls.
 * Closing and reopening the same record also starts a new session. */
export function useDialogRequest(open: boolean, recordId?: number) {
  const latest = useRef<symbol | null>(null)
  useLayoutEffect(() => {
    return () => {
      latest.current = null
    }
  }, [open, recordId])

  return useCallback(() => {
    const request = Symbol()
    latest.current = request
    return () => request === latest.current
  }, [])
}
