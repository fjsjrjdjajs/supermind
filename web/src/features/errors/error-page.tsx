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
import { Link, useCanGoBack, useRouter } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { TerminalCaret } from '@/components/terminal-caret'
import { Button, buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export interface ErrorViewProps {
  embedded?: boolean
}

interface ErrorPageProps extends ErrorViewProps {
  status?: number
  title: string
  description: ReactNode
  children?: ReactNode
  className?: string
}

export function ErrorPage(props: ErrorPageProps) {
  const Container = props.embedded ? 'section' : 'main'
  const Title = props.status === undefined ? 'h1' : 'h2'
  return (
    <Container
      className={cn(
        'halo flex flex-col items-center px-4 py-10 short-viewport:py-3',
        props.embedded
          ? 'min-h-0 flex-1 overflow-y-auto'
          : 'dot-grid min-h-svh',
        props.className
      )}
    >
      <div className='short-viewport:gap-2 my-auto flex w-full max-w-md shrink-0 flex-col gap-3 text-center wrap-anywhere'>
        {props.status !== undefined && (
          <h1 className='short-viewport:mb-0 short-viewport:text-5xl mb-2 font-mono text-7xl leading-none font-semibold tracking-[-0.04em] tabular-nums sm:text-8xl'>
            {props.status}
            <TerminalCaret />
          </h1>
        )}
        <Title className='text-2xl font-semibold tracking-tight text-balance'>
          {props.title}
        </Title>
        <p className='text-muted-foreground text-sm leading-relaxed text-balance'>
          {props.description}
        </p>
        {props.children && (
          <div className='short-viewport:mt-1 mt-3 flex flex-wrap justify-center gap-2'>
            {props.children}
          </div>
        )}
      </div>
    </Container>
  )
}

export function ErrorPageActions({ retry = false }: { retry?: boolean }) {
  const { t } = useTranslation()
  const { history } = useRouter()
  const canGoBack = useCanGoBack()
  return (
    <>
      {canGoBack && (
        <Button variant='outline' onClick={() => history.back()}>
          {t('Go Back')}
        </Button>
      )}
      {retry ? (
        <Button onClick={() => window.location.reload()}>{t('Retry')}</Button>
      ) : (
        <Link to='/' className={cn(buttonVariants())}>
          {t('Back to Home')}
        </Link>
      )}
    </>
  )
}
