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
import { TranslateIcon } from '@phosphor-icons/react'
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  INTERFACE_LANGUAGE_OPTIONS,
  normalizeInterfaceLanguage,
} from '@/i18n/languages'
import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'

// The language picked last in any language menu. A pick still loading when a
// later one is made must not save itself over it.
let lastPickedLanguage: string | undefined

/**
 * The interface languages as menu items, each with a check on the current
 * one. A signed-in user's choice is also saved to the account.
 */
export function LanguageMenuItems() {
  const { t, i18n } = useTranslation()
  const user = useAuthStore((s) => s.auth.user)
  const currentLanguage = normalizeInterfaceLanguage(i18n.language)
  const handleChangeLanguage = useCallback(
    async (code: string) => {
      lastPickedLanguage = code
      // The language on screen. `i18n` from useTranslation is a snapshot of
      // this render, so read it before the change and not after the await.
      const previousLanguage = i18n.resolvedLanguage ?? 'en'
      await i18n.changeLanguage(code)
      if (lastPickedLanguage !== code) return
      // Each language loads in its own chunk. i18next switches even when that
      // load fails (offline, or a newer deploy removed the chunk) and does not
      // retry it in this page, so return to the language that was working.
      if (!i18n.hasResourceBundle(code, 'translation')) {
        await i18n.changeLanguage(previousLanguage)
        toast.error(
          t('Could not load this language. Reload the page and try again.')
        )
        return
      }
      if (user) {
        try {
          await api.put('/api/user/self', { language: code })
        } catch {
          // Best-effort persistence; don't block the UI on failure
        }
      }
    },
    [i18n, t, user]
  )

  return (
    <DropdownMenuRadioGroup
      aria-label={t('Language')}
      value={currentLanguage}
      onValueChange={handleChangeLanguage}
    >
      {INTERFACE_LANGUAGE_OPTIONS.map((lang) => (
        <DropdownMenuRadioItem key={lang.code} value={lang.code} closeOnClick>
          {lang.label}
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  )
}

export function LanguageSwitcher() {
  const { t } = useTranslation()

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger render={<Button variant='ghost' size='icon' />}>
        <TranslateIcon className='size-[1.2rem]' />
        <span className='sr-only'>{t('Change language')}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align='end'>
        <LanguageMenuItems />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
