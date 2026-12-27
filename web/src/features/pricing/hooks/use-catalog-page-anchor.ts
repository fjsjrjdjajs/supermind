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
import { useLayoutEffect, useRef } from 'react'

export function useCatalogPageAnchor(
  page: number,
  setPage?: (page: number) => void
) {
  const list = useRef<HTMLDivElement>(null)
  const requested = useRef<number | null>(null)
  const requestPage = (next: number) => {
    requested.current = next
    setPage?.(next)
  }

  useLayoutEffect(() => {
    // Filtering also resets the table page. Keep the search field in view.
    if (requested.current === page) {
      list.current?.scrollIntoView?.({ block: 'start', inline: 'nearest' })
    }
    requested.current = null
  }, [page])
  return { list, requestPage }
}
