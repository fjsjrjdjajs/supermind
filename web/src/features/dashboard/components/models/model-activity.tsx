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
import { memo } from 'react'

type ActivityStyle = 'area' | 'line'

interface ModelActivityProps {
  values: number[]
  offsets?: number[]
  current: boolean
  kind: ActivityStyle
}

export const ModelActivity = memo(function ModelActivity({
  values,
  offsets,
  current,
  kind,
}: ModelActivityProps) {
  const peak = values.reduce((max, value) => Math.max(max, value), 0)
  const last = values.length - 1
  const height = (value: number) => (peak > 0 ? (value / peak) * 28 : 0)
  const slot = (index: number) => offsets?.[index] ?? index
  // Keep the SVG small for hourly reports. Only pixel coordinates are rounded.
  const x = (tick: number) =>
    (((tick + 0.5) * 240) / (slot(last) + 1)).toFixed(2)
  const y = (index: number) => (30 - height(values[index])).toFixed(2)
  const segments = values.map((_, i) => {
    const point = `${x(slot(i))} ${y(i)}`
    if (i === 0) return `M${point}`
    const from = slot(i - 1)
    const to = slot(i)
    if (to - from <= 1) return `L${point}`
    return `L${x(from + 1)} 30L${x(to - 1)} 30L${point}`
  })
  const path = segments.join('')
  const solid = current ? segments.slice(0, -1).join('') : path

  return (
    <svg
      aria-hidden='true'
      className='size-full'
      viewBox='0 0 240 32'
      preserveAspectRatio='none'
      fill='currentColor'
    >
      <path
        d='M0 30H240'
        stroke='currentColor'
        strokeOpacity={0.2}
        vectorEffect='non-scaling-stroke'
      />
      {kind === 'area' && <path d={`${path}V30H${x(0)}Z`} fillOpacity={0.16} />}
      <path
        d={solid}
        stroke='currentColor'
        fill='none'
        strokeWidth={1.6}
        strokeLinejoin='round'
        vectorEffect='non-scaling-stroke'
      />
      {current && (
        <path
          d={`M${x(slot(last - 1))} ${y(last - 1)}${segments[last]}`}
          stroke='currentColor'
          strokeWidth={1.6}
          strokeDasharray='3 3'
          fill='none'
          vectorEffect='non-scaling-stroke'
        />
      )}
    </svg>
  )
})
