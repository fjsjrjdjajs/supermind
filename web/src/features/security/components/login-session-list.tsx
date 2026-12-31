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
import { CaretDownIcon } from '@phosphor-icons/react'
import { useTranslation } from 'react-i18next'

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import type { LoginSession } from '@/stores/auth-store'

import {
  LoginSessionItem,
  type LoginSessionItemProps,
} from './login-session-item'
import { sessionLabel } from './login-session-utils'

export function LoginSessionList({
  sessions,
  onRevoke,
}: {
  sessions: LoginSession[]
  onRevoke: LoginSessionItemProps['onRevoke']
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const groups = new Map<string, LoginSession[]>()
  for (const session of sessions) {
    if (session.current) continue
    const label = sessionLabel(session, t)
    const group = groups.get(label)
    if (group) group.push(session)
    else groups.set(label, [session])
  }

  return (
    <ul className='divide-y'>
      {sessions
        .filter((session) => session.current)
        .map((session) => (
          <LoginSessionItem
            key={session.sid}
            session={session}
            onRevoke={onRevoke}
          />
        ))}
      {Array.from(groups, ([label, group]) => {
        if (group.length === 1) {
          return (
            <LoginSessionItem
              key={label}
              session={group[0]}
              onRevoke={onRevoke}
            />
          )
        }
        return (
          <li key={label}>
            <Collapsible>
              <CollapsibleTrigger className='group hover:bg-muted flex w-full items-center gap-2 rounded-md py-3 text-start'>
                <span className='min-w-0 flex-1 font-medium wrap-anywhere'>
                  {label}
                </span>
                <span className='text-muted-foreground text-xs'>
                  {t('Sessions: {{total}}', {
                    total: formatNumber(group.length, locale),
                  })}
                </span>
                <CaretDownIcon
                  aria-hidden='true'
                  className='size-4 shrink-0 group-aria-expanded:rotate-180'
                />
              </CollapsibleTrigger>
              <CollapsibleContent>
                <ul className='divide-y border-s ps-3'>
                  {group.map((session) => (
                    <LoginSessionItem
                      key={session.sid}
                      session={session}
                      onRevoke={onRevoke}
                      grouped
                    />
                  ))}
                </ul>
              </CollapsibleContent>
            </Collapsible>
          </li>
        )
      })}
    </ul>
  )
}
