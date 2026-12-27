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
import { MoonIcon, SunIcon } from '@phosphor-icons/react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useTheme } from '@/context/theme-provider'

/** Light, dark, and system theme as menu items, with a check on the current one. */
export function ThemeMenuItems() {
  const { t } = useTranslation()
  const { theme, setTheme } = useTheme()

  return (
    <DropdownMenuRadioGroup
      aria-label={t('Theme')}
      value={theme}
      onValueChange={setTheme}
    >
      <DropdownMenuRadioItem value='light' closeOnClick>
        {t('Light')}
      </DropdownMenuRadioItem>
      <DropdownMenuRadioItem value='dark' closeOnClick>
        {t('Dark')}
      </DropdownMenuRadioItem>
      <DropdownMenuRadioItem value='system' closeOnClick>
        {t('System')}
      </DropdownMenuRadioItem>
    </DropdownMenuRadioGroup>
  )
}

export function ThemeSwitch() {
  const { t } = useTranslation()

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger render={<Button variant='ghost' size='icon' />}>
        <SunIcon aria-hidden='true' className='size-[1.2rem] dark:hidden' />
        <MoonIcon
          aria-hidden='true'
          className='hidden size-[1.2rem] dark:block'
        />
        <span className='sr-only'>{t('Toggle theme')}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align='end'>
        <ThemeMenuItems />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
