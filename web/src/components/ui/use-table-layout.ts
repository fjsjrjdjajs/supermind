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
import { useLayoutEffect, useRef, type ReactNode } from 'react'

// Take labels from the rendered header. This also covers static tables and
// custom rows with no column metadata, without rendering a second set of controls.
function labelFields(table: HTMLTableElement, header: HTMLTableRowElement) {
  const columns = Array.from(header.cells, (cell) => ({
    label: cell.dataset.columnId === 'select' ? '' : cell.textContent.trim(),
    width: `${cell.offsetWidth}px`,
  }))
  for (const body of table.tBodies) {
    for (const row of body.rows) {
      // A message or expanded row may span the entire table.
      if (row.cells.length !== columns.length) continue
      for (const cell of row.cells) {
        const { label, width } = columns[cell.cellIndex]
        if (cell.style.getPropertyValue('--field-width') !== width) {
          cell.style.setProperty('--field-width', width)
        }
        if (cell.dataset.label !== label) {
          if (label) cell.dataset.label = label
          else delete cell.dataset.label
        }
      }
    }
  }
}

/**
 * Measure the real pane and visible columns. The original controls stay
 * mounted, retaining their current values and keyboard focus across resizes.
 */
export function useTableLayout(children: ReactNode) {
  const ref = useRef<HTMLTableElement>(null)
  useLayoutEffect(() => {
    const table = ref.current
    const pane = table?.parentElement
    if (!table || !pane) return

    let lastWidth = 0
    const fit = () => {
      const width = pane.clientWidth
      if (!width) return
      const stacked = table.dataset.layout === 'stacked'
      // The reflow itself changes both heights. Only a new width or new
      // content should put the browser back into native table layout.
      if (stacked && width === lastWidth) return
      lastWidth = width
      const scrollTop = pane.scrollTop
      if (stacked) delete table.dataset.layout
      const header = table.tHead?.rows[0]
      if (header && table.scrollWidth > pane.clientWidth) {
        labelFields(table, header)
        table.dataset.layout = 'stacked'
        // Measuring the shorter, native rows may have clamped the scroll.
        if (scrollTop) pane.scrollTop = scrollTop
      }
    }

    fit()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(fit)
    observer.observe(pane)
    observer.observe(table)
    return () => observer.disconnect()
  }, [children])
  return ref
}
