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
import { onlineManager } from '@tanstack/react-query'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { HtmlContent } from '@/components/html-content'
import { useStatus } from '@/hooks/use-status'
import { toIntlLocale } from '@/i18n/languages'
import { resolveApiAddress } from '@/lib/api-address'
import { formatUptime } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { DocumentationLink } from './site-footer'

type Connection = 'online' | 'offline' | 'unreachable'

const CONNECTION_DOT: Record<Connection, string> = {
  online: 'bg-success motion-safe:animate-pulse',
  offline: 'bg-subtle-foreground',
  unreachable: 'bg-destructive',
}

const MINUTE_MS = 60 * 1000

function subscribeOnline(listener: () => void): () => void {
  return onlineManager.subscribe(listener)
}

function isOnline(): boolean {
  return onlineManager.isOnline()
}

/** The current time, refreshed once a minute: the bar shows nothing finer. */
function useMinuteClock(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), MINUTE_MS)
    return () => window.clearInterval(id)
  }, [])
  return now
}

/** The address without its scheme, as the bar prints it. */
function displayAddress(address: string): string {
  return address.replace(/^[a-z][a-z\d+.-]*:\/\//i, '')
}

/**
 * IDE-style status bar under the workspace. It only shows what the app
 * already knows: whether `/api/status` answered on its last check (and
 * whether the browser is online), the API address to configure clients with,
 * how long the server has been running, and the admin footer text and docs
 * link (System Info settings) on one line between them, so the desktop
 * workspace ends in a single bar.
 */
export function StatusBar(props: { className?: string }) {
  const { t, i18n } = useTranslation()
  const { status, error } = useStatus()
  const online = useSyncExternalStore(subscribeOnline, isOnline, isOnline)
  const now = useMinuteClock()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const footerHtml = useSystemConfigStore((s) => s.config.footerHtml?.trim())
  const docsLink = useSystemConfigStore((s) => s.config.docsLink?.trim())

  let connection: Connection = 'online'
  if (!online) connection = 'offline'
  else if (error) connection = 'unreachable'
  const connectionLabel = {
    online: t('Online'),
    offline: t('Offline'),
    unreachable: t('Unreachable'),
  }[connection]

  const address = resolveApiAddress(status?.server_address)
  const startTime = Number(status?.start_time)
  const uptime =
    Number.isFinite(startTime) && startTime > 0
      ? formatUptime(now / 1000 - startTime, locale)
      : null

  return (
    <footer
      aria-label={t('Status bar')}
      className={cn(
        'bg-background text-subtle-foreground flex h-6.5 shrink-0 items-center gap-3 border-t px-2 font-mono text-2xs',
        props.className
      )}
    >
      <span className='flex items-center gap-1.5 px-1'>
        <span
          aria-hidden='true'
          className={cn('size-1.5 rounded-full', CONNECTION_DOT[connection])}
        />
        <span className='sr-only'>{t('Gateway')}: </span>
        <span className='lowercase'>{connectionLabel}</span>
      </span>
      <CopyButton
        value={address}
        size='xs'
        tooltip={t('Copy API address')}
        aria-label={`${t('Copy API address')}: ${displayAddress(address)}`}
        className='text-subtle-foreground hover:text-foreground text-2xs h-5 min-w-0 px-1 font-normal'
        iconClassName='size-3'
      >
        <span className='truncate'>{displayAddress(address)}</span>
      </CopyButton>
      <div className='flex min-w-0 flex-1 justify-center'>
        {footerHtml && (
          <HtmlContent
            content={footerHtml}
            className='text-subtle-foreground [&_a:hover]:text-foreground text-2xs w-auto min-w-0 truncate font-mono leading-none [&_*]:my-0 [&_*]:inline [&_a]:text-inherit [&_a]:underline-offset-2 [&_img]:h-3 [&_img]:w-auto [&_img]:align-middle'
          />
        )}
      </div>
      {docsLink && <DocumentationLink href={docsLink} />}
      {uptime && (
        <span className='shrink-0 px-1 tabular-nums'>
          <span className='lowercase'>{t('Uptime')}</span> {uptime}
        </span>
      )}
    </footer>
  )
}
