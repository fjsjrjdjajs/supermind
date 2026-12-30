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
import { CubeIcon } from '@phosphor-icons/react'
import { memo } from 'react'

import { getLobeIcon } from '@/lib/lobe-icon'
import { resolveModelProvider } from '@/lib/model-provider'

interface ModelIconProps {
  name: string
  vendorIcon?: string
  size: number
}

/** Decorative mark beside a model name. Prefer the configured catalog icon. */
export const ModelIcon = memo(function ModelIcon(props: ModelIconProps) {
  const icon = props.vendorIcon || resolveModelProvider(props.name)?.icon
  return (
    <span
      aria-hidden='true'
      className='text-foreground inline-grid shrink-0 place-items-center'
    >
      {icon ? (
        getLobeIcon(icon, props.size)
      ) : (
        <CubeIcon className='text-muted-foreground' size={props.size} />
      )}
    </span>
  )
})
