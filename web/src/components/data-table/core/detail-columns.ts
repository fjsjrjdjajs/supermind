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
import type { Table } from '@tanstack/react-table'
import {
  createContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

export const noDetailColumns: ReadonlySet<string> = new Set()
export const DetailColumnsContext = createContext(noDetailColumns)

export function useDetailColumns<TData>(
  table: Table<TData>,
  enabled: boolean,
  unit: 'px' | 'rem' = 'px'
) {
  const frame = useRef<HTMLDivElement>(null)
  const columns = table.getVisibleLeafColumns()
  const responsive =
    enabled &&
    table.options.enableColumnResizing !== true &&
    columns.some((column) => column.columnDef.meta?.detailsBelow)
  const [width, setWidth] = useState(Infinity)

  useLayoutEffect(() => {
    const pane = frame.current
    if (!responsive || !pane) return
    const measure = () => {
      const pixels = pane.clientWidth
      if (!pixels) return
      // Match the units used to size columns, including a larger browser font.
      const unitSize =
        unit === 'rem'
          ? Number.parseFloat(
              getComputedStyle(pane.ownerDocument.documentElement).fontSize
            ) || 16
          : 1
      setWidth(pixels / unitSize)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(pane)
    return () => observer.disconnect()
  }, [responsive, unit])

  const details = useMemo(() => {
    if (!responsive) return noDetailColumns
    const ids = columns
      .filter((column) => {
        const meta = column.columnDef.meta
        return (
          meta?.detailsBelow &&
          width < meta.detailsBelow &&
          (!column.getCanSort() || meta.hasToolbarSort)
        )
      })
      .map((column) => column.id)
    if (!ids.length) return noDetailColumns
    const fields = columns.filter(
      (column) => column.id !== 'select' && column.id !== 'actions'
    )
    return ids.length < fields.length ? new Set(ids) : noDetailColumns
  }, [columns, responsive, width])

  return { frame, details }
}
