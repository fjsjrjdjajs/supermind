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
import { EyeIcon, EyeSlashIcon } from '@phosphor-icons/react'
import * as React from 'react'
import { useTranslation } from 'react-i18next'

import { cn } from '@/lib/utils'

import { Button } from './ui/button'
import { Input } from './ui/input'

type PasswordInputProps = Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  'type'
> & {
  ref?: React.Ref<HTMLInputElement>
  // Share one visibility state between several password fields on the same form.
  visible?: boolean
  onVisibleChange?: (visible: boolean) => void
}

export function PasswordInput({
  className,
  disabled,
  ref,
  visible,
  onVisibleChange,
  ...props
}: PasswordInputProps) {
  const { t } = useTranslation()
  const [localVisible, setLocalVisible] = React.useState(false)
  const showPassword = visible ?? localVisible
  const visibilityLabel = showPassword ? t('Hide password') : t('Show password')

  return (
    <div className={cn('relative rounded-md', className)}>
      <Input
        className='pe-9'
        type={showPassword ? 'text' : 'password'}
        ref={ref}
        disabled={disabled}
        {...props}
      />
      <Button
        type='button'
        size='icon'
        variant='ghost'
        disabled={disabled}
        // Centered with inset + margin, not -translate-y-1/2: Button's :active
        // press sets translate-y and would drop the button out from under the
        // pointer, swallowing the click.
        className='text-muted-foreground absolute inset-y-0 end-1 my-auto size-6 rounded-md'
        onClick={() => {
          const next = !showPassword
          if (visible === undefined) {
            setLocalVisible(next)
          }
          onVisibleChange?.(next)
        }}
        aria-label={visibilityLabel}
      >
        {showPassword ? (
          <EyeIcon size={18} aria-hidden='true' />
        ) : (
          <EyeSlashIcon size={18} aria-hidden='true' />
        )}
      </Button>
    </div>
  )
}
