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
  const fitSizes =
    table.options.enableColumnResizing === true &&
    columns.some(
      (column) => column.columnDef.meta?.detailPriority !== undefined
    )
  const responsive =
    enabled &&
    (fitSizes ||
      (table.options.enableColumnResizing !== true &&
        columns.some((column) => column.columnDef.meta?.detailsBelow)))
  const [disclosureWidth, setDisclosureWidth] = useState(36)
  const [width, setWidth] = useState(Infinity)

  useLayoutEffect(() => {
    const pane = frame.current
    if (!responsive || !pane) return
    const viewport =
      (fitSizes &&
        pane.querySelector<HTMLElement>('[data-slot="data-table-scroll"]')) ||
      pane
    const measure = () => {
      const pixels = viewport.clientWidth
      if (!pixels) return
      // Match the units used to size columns, including a larger browser font.
      const rem =
        Number.parseFloat(
          getComputedStyle(pane.ownerDocument.documentElement).fontSize
        ) || 16
      if (fitSizes) setDisclosureWidth(2.25 * rem)
      setWidth(unit === 'rem' ? pixels / rem : pixels)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(viewport)
    return () => observer.disconnect()
  }, [responsive, unit, fitSizes])

  const { columnSizing, columnSizingInfo } = table.getState()
  const details = useMemo(() => {
    if (!responsive) return noDetailColumns
    if (fitSizes) {
      // Keep the header under the pointer until the resize gesture finishes.
      const startSizes = new Map(columnSizingInfo.columnSizingStart)
      const candidates = new Map<number, { ids: string[]; width: number }>()
      let required = 0
      let total = 0
      for (const column of columns) {
        const { meta, minSize, maxSize } = column.columnDef
        const saved = columnSizing[column.id]
        const size =
          startSizes.get(column.id) ??
          (saved === undefined
            ? column.getSize()
            : Math.min(maxSize ?? Infinity, Math.max(minSize ?? 0, saved)))
        total += size
        if (
          meta?.detailPriority === undefined ||
          (column.getCanSort() && !meta.hasToolbarSort)
        ) {
          required += size
          continue
        }
        const group = candidates.get(meta.detailPriority) ?? {
          ids: [],
          width: 0,
        }
        group.ids.push(column.id)
        group.width += size
        candidates.set(meta.detailPriority, group)
      }
      if (total <= width) return noDetailColumns
      let remaining = width - required - disclosureWidth
      const hidden = new Set<string>()
      for (const [, group] of [...candidates].sort(([a], [b]) => b - a)) {
        if (group.width <= remaining) {
          remaining -= group.width
          continue
        }
        for (const id of group.ids) hidden.add(id)
      }
      return hidden.size ? hidden : noDetailColumns
    }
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
  }, [
    columns,
    responsive,
    width,
    disclosureWidth,
    fitSizes,
    columnSizing,
    columnSizingInfo.columnSizingStart,
  ])

  return { frame, details }
}
