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
import { useNavigate, useRouter } from '@tanstack/react-router'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { isServerUnreachable } from '@/lib/server-error-message'

import { ErrorPage } from './error-page'

type GeneralErrorProps = React.HTMLAttributes<HTMLDivElement> & {
  minimal?: boolean
  httpStatus?: number
  error?: unknown
}

const GATEWAY_STATUSES = new Set([502, 503, 504])

function getHttpStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) return undefined
  const response = (error as Record<string, unknown>).response
  if (typeof response !== 'object' || response === null) return undefined
  const status = (response as Record<string, unknown>).status
  return typeof status === 'number' ? status : undefined
}

export function GeneralError({
  className,
  minimal = false,
  httpStatus,
  error,
}: GeneralErrorProps) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { history } = useRouter()
  useEffect(() => {
    if (
      !(error instanceof Error) ||
      (error.name !== 'ChunkLoadError' &&
        !/^Loading (CSS )?chunk .+ failed\./.test(error.message))
    ) {
      return
    }

    // Recover only when the failed route is displayed, never on intent preload.
    // Keep the marker across reloads so a persistent failure shows this page.
    try {
      const key = `tanstack_router_reload:${error.message}`
      if (sessionStorage.getItem(key)) return
      sessionStorage.setItem(key, '1')
    } catch {
      // Without a persistent marker, reloading could loop indefinitely.
      return
    }
    window.location.reload()
  }, [error])

  const status = httpStatus ?? getHttpStatus(error)
  const isRateLimited = status === 429
  // A proxy in front of a stopped server answers 502–504; without a proxy the
  // request fails with no response at all.
  const isUnreachable =
    (status !== undefined && GATEWAY_STATUSES.has(status)) ||
    isServerUnreachable(error)
  let title = `${t('Oops! Something went wrong')} ${`:')`}`
  let description = `${t('We apologize for the inconvenience.')} ${t('Please try again later.')}`
  if (isRateLimited) {
    title = t('Too many requests')
    description = `${t('We apologize for the inconvenience.')} ${t('Please wait a moment before trying again.')}`
  } else if (isUnreachable) {
    title = t('Cannot reach the server')
    description = t(
      'The server is not responding. Check your connection and try again.'
    )
  }

  return (
    <ErrorPage
      className={className}
      status={minimal ? undefined : status}
      title={title}
      description={description}
    >
      {!minimal && (
        <>
          <Button variant='outline' onClick={() => history.go(-1)}>
            {t('Go Back')}
          </Button>
          {isUnreachable ? (
            <Button onClick={() => window.location.reload()}>
              {t('Retry')}
            </Button>
          ) : (
            <Button onClick={() => navigate({ to: '/' })}>
              {t('Back to Home')}
            </Button>
          )}
        </>
      )}
    </ErrorPage>
  )
}
