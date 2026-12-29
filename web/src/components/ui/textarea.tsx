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
import * as React from 'react'

import { FIELD_SURFACE } from '@/components/ui/control-styles'
import { cn } from '@/lib/utils'

function Textarea({ className, ...props }: React.ComponentProps<'textarea'>) {
  return (
    <textarea
      data-slot='textarea'
      className={cn(
        FIELD_SURFACE,
        'flex field-sizing-content max-h-96 min-h-16 w-full min-w-0 overflow-y-auto px-2.5 py-1.5 text-base md:text-ui',
        className
      )}
      {...props}
    />
  )
}

export { Textarea }
