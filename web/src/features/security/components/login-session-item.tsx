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
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { toIntlLocale } from '@/i18n/languages'
import dayjs from '@/lib/dayjs'
import {
  formatTimestampRelative,
  formatTimestampToDate,
  isJustNow,
} from '@/lib/format'
import type { LoginSession } from '@/stores/auth-store'

import { loginMethodLabel, sessionLabel } from './login-session-utils'

export interface LoginSessionItemProps {
  session: LoginSession
  grouped?: boolean
  onRevoke: (session: LoginSession, trigger: HTMLButtonElement) => void
}

export function LoginSessionDetails({
  session,
  showSignInTime,
}: {
  session: LoginSession
  showSignInTime?: boolean
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const now = Date.now()
  const lastActiveMs = session.last_active_at * 1000
  // The server clock can run a few seconds ahead of the browser.
  const lastActive = isJustNow(Math.min(lastActiveMs, now), now)
    ? t('Just now')
    : formatTimestampRelative(lastActiveMs, 'milliseconds', locale)

  return (
    <div className='@container/session-info min-w-0'>
      <dl className='[&>dt]:text-muted-foreground mt-1 grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1 text-xs tabular-nums @min-[30rem]/session-info:grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)] [&>dd]:min-w-0 [&>dd]:wrap-anywhere'>
        <dt>{t('IP')}</dt>
        <dd dir='ltr'>{session.ip || t('Unknown')}</dd>
        <dt>{t('Sign-in method')}</dt>
        <dd>{loginMethodLabel(session.login_method, t)}</dd>
        {showSignInTime && (
          <>
            <dt>{t('Signed in')}</dt>
            <dd className='@min-[30rem]/session-info:col-span-3'>
              {formatTimestampToDate(session.created_at)}
            </dd>
          </>
        )}
        <dt>{t('Last active')}</dt>
        <dd>{lastActive}</dd>
        <dt>{t('Expires')}</dt>
        <dd>{dayjs.unix(session.expires_at).format('YYYY-MM-DD HH:mm')}</dd>
      </dl>
    </div>
  )
}

export function LoginSessionItem({
  session,
  grouped,
  onRevoke,
}: LoginSessionItemProps) {
  const { t } = useTranslation()
  return (
    <li className='flex flex-col gap-2 py-3 @min-[24rem]/sessions:flex-row @min-[24rem]/sessions:items-center @min-[24rem]/sessions:gap-3 @min-[24rem]/sessions:py-2'>
      <div className='min-w-0 flex-1 wrap-anywhere'>
        {!grouped && (
          <div className='flex flex-wrap items-center gap-2'>
            <p className='font-medium'>{sessionLabel(session, t)}</p>
            {session.current && <Badge>{t('Current')}</Badge>}
          </div>
        )}
        <LoginSessionDetails session={session} showSignInTime={grouped} />
      </div>
      <Button
        type='button'
        variant='outline'
        size='sm'
        className='@max-[24rem]/sessions:min-h-9'
        onClick={(event) => onRevoke(session, event.currentTarget)}
      >
        {session.current ? t('Sign out') : t('Revoke')}
      </Button>
    </li>
  )
}
