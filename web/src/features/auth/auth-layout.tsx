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
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { DecryptText } from '@/components/decrypt-text'
import { LanguageSwitcher } from '@/components/language-switcher'
import { SiteFooter } from '@/components/layout/components/site-footer'
import { TerminalCaret } from '@/components/terminal-caret'
import { ThemeSwitch } from '@/components/theme-switch'
import { Card } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { useStatus } from '@/hooks/use-status'
import { useSystemConfig } from '@/hooks/use-system-config'
import { resolveApiAddress } from '@/lib/api-address'

type AuthLayoutProps = {
  children: React.ReactNode
}

export function AuthLayout({ children }: AuthLayoutProps) {
  const { t } = useTranslation()
  const { systemName, logo, loading } = useSystemConfig()
  const { status } = useStatus()
  const endpoint = `${resolveApiAddress(status?.server_address)}/v1/chat/completions`

  return (
    <div className='bg-background dot-grid halo flex min-h-svh flex-col lg:[--halo-at:72%_46%]'>
      <header className='bg-card flex items-center justify-between gap-4 border-b px-4 py-3 sm:px-8'>
        <Link
          to='/'
          aria-label={t('{{name}}, go to home', { name: systemName })}
          className='focus-ring inline-flex min-w-0 items-center gap-2.5 rounded-md transition-opacity hover:opacity-80'
        >
          <div className='bg-card relative size-8 shrink-0 overflow-hidden rounded-md border'>
            {loading ? (
              <Skeleton className='absolute inset-0 rounded-none' />
            ) : (
              <img src={logo} alt='' className='size-full object-cover' />
            )}
          </div>
          {loading ? (
            <Skeleton className='h-5 w-28' />
          ) : (
            <span className='truncate text-base font-semibold tracking-tight'>
              {systemName}
            </span>
          )}
        </Link>

        <div className='flex items-center gap-1'>
          <LanguageSwitcher />
          <ThemeSwitch />
        </div>
      </header>

      <main className='mx-auto grid w-full max-w-md flex-1 items-center gap-8 px-4 py-8 lg:max-w-6xl lg:grid-cols-[minmax(0,1fr)_minmax(0,28rem)] lg:gap-16 lg:px-8 xl:gap-24'>
        <aside className='hidden lg:block'>
          <div className='flex max-w-lg flex-col gap-6'>
            <p className='text-signal text-2xs flex items-center gap-3 font-mono font-medium tracking-[0.08em] uppercase before:h-px before:w-8 before:bg-current'>
              {t('API gateway')}
            </p>
            <p className='font-mono text-[3.25rem] leading-[3.5rem] font-semibold tracking-[-0.035em] text-balance'>
              <DecryptText
                text={t('One key. Every model.')}
                sessionKey='supermind:auth-headline-decrypted'
              />
              <TerminalCaret />
            </p>
            <p className='text-muted-foreground max-w-sm text-sm leading-relaxed text-pretty'>
              {t(
                'Every provider behind a single endpoint, with usage tracked down to the request.'
              )}
            </p>
            <figure className='bg-card min-w-0 overflow-hidden rounded-lg border'>
              <figcaption className='bg-muted/60 text-muted-foreground flex h-9 items-center border-b px-4 text-xs font-medium'>
                {t('Example request')}
              </figcaption>
              <pre className='px-4 py-3 font-mono text-xs leading-6 break-all whitespace-pre-wrap'>
                <code>
                  <span aria-hidden='true' className='text-brand'>
                    ${' '}
                  </span>
                  curl <span className='text-(--syntax-link)'>{endpoint}</span>
                  {' \\\n  '}
                  <span className='text-(--syntax-keyword)'>-H</span>{' '}
                  <span className='text-(--syntax-string)'>
                    "Authorization: Bearer $API_KEY"
                  </span>
                  {' \\\n  '}
                  <span className='text-(--syntax-keyword)'>-d</span>{' '}
                  <span className='text-(--syntax-string)'>
                    {`'{"model": "…", "messages": […]}'`}
                  </span>
                </code>
              </pre>
            </figure>
          </div>
        </aside>

        {/* Entry forms use the large control step (40px) instead of the dense
              console's 32px. Buttons take size='lg'; text fields have no size
              prop, and FormControl overwrites data-slot="input", hence the
              element-level selector. */}
        <Card className='corners border-border-strong min-w-0 gap-0 overflow-visible p-5 sm:p-8 [&_input:not([type=checkbox]):not([type=radio])]:h-10'>
          {children}
        </Card>
      </main>

      <SiteFooter />
    </div>
  )
}
