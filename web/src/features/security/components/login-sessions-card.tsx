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
import { SignOutIcon, DeviceMobileIcon } from '@phosphor-icons/react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { clearPlaygroundData } from '@/features/playground/lib/storage/storage'
import {
  revokeLoginSession,
  revokeOtherLoginSessions,
} from '@/features/profile/api'
import { captureRequestSession, clearAuthenticatedClientState } from '@/lib/api'
import { handleServerError } from '@/lib/handle-server-error'
import { createServerError } from '@/lib/server-error-message'
import type { LoginSession } from '@/stores/auth-store'

import { loginSessionsQueryOptions } from '../lib/queries'
import { LoginSessionDialogs } from './login-session-dialogs'
import { LoginSessionList } from './login-session-list'

const sessionQueryKey = loginSessionsQueryOptions.queryKey

export function LoginSessionsCard() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [revokeTarget, setRevokeTarget] = useState<LoginSession | null>(null)
  const [confirmOthers, setConfirmOthers] = useState(false)

  const heading = useRef<HTMLHeadingElement>(null)
  const returnFocus = useRef<HTMLElement | null>(null)

  const sessionsQuery = useQuery(loginSessionsQueryOptions)

  const revokeMutation = useMutation({
    mutationFn: async ({
      target,
      session,
    }: {
      target: LoginSession
      session: ReturnType<typeof captureRequestSession>
    }) => {
      session.checkSession()
      const response = await revokeLoginSession(target.sid, session.signal)
      if (response.success && target.current) clearPlaygroundData(session)
      session.checkSession()
      if (!response.success) {
        throw createServerError(response, t('Failed to sign out session'))
      }
    },
    onSuccess: async (_, { target, session }) => {
      session.checkSession()
      returnFocus.current = heading.current
      setRevokeTarget(null)
      if (target.current) {
        clearAuthenticatedClientState(queryClient)
        void navigate({ to: '/sign-in', replace: true })
        return
      }
      toast.success(t('Session signed out'))
      await queryClient.invalidateQueries({ queryKey: sessionQueryKey })
    },
    onError: (error: Error) => handleServerError(error),
  })

  const revokeOthersMutation = useMutation({
    mutationFn: async () => {
      const response = await revokeOtherLoginSessions()
      if (!response.success) {
        throw createServerError(
          response,
          t('Failed to sign out other sessions')
        )
      }
    },
    onSuccess: async () => {
      returnFocus.current = heading.current
      setConfirmOthers(false)
      toast.success(t('Other sessions signed out'))
      await queryClient.invalidateQueries({ queryKey: sessionQueryKey })
    },
    onError: (error: Error) => handleServerError(error),
  })

  const sessions = sessionsQuery.data ?? []
  const hasOtherSessions = sessions.some((session) => !session.current)
  let sessionsContent: ReactNode
  if (sessionsQuery.isLoading) {
    sessionsContent = (
      <div className='flex flex-col gap-3'>
        <Skeleton className='h-20 w-full' />
        <Skeleton className='h-20 w-full' />
      </div>
    )
  } else if (sessionsQuery.isError) {
    sessionsContent = (
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant='icon'>
            <DeviceMobileIcon />
          </EmptyMedia>
          <EmptyTitle>{t('Unable to load login sessions')}</EmptyTitle>
          <EmptyDescription>
            {t('Refresh the list and try again.')}
          </EmptyDescription>
        </EmptyHeader>
        <Button
          type='button'
          variant='outline'
          onClick={() => sessionsQuery.refetch()}
        >
          {t('Retry')}
        </Button>
      </Empty>
    )
  } else if (sessions.length === 0) {
    sessionsContent = (
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant='icon'>
            <DeviceMobileIcon />
          </EmptyMedia>
          <EmptyTitle>{t('No active login sessions')}</EmptyTitle>
        </EmptyHeader>
      </Empty>
    )
  } else {
    sessionsContent = (
      <LoginSessionList
        sessions={sessions}
        onRevoke={(session, trigger) => {
          returnFocus.current = trigger
          setRevokeTarget(session)
        }}
      />
    )
  }

  return (
    <>
      <Card className='@container/sessions'>
        <CardHeader className='@max-lg/sessions:flex @max-lg/sessions:flex-col'>
          <CardTitle>
            <h2 className='focus-ring rounded-sm' tabIndex={-1} ref={heading}>
              {t('Login sessions')}
            </h2>
          </CardTitle>
          <CardDescription>
            {t('Review active sessions and sign out any you don’t recognize.')}
          </CardDescription>
          <CardAction className='@max-lg/sessions:mt-2 @max-xs/sessions:w-full @max-xs/sessions:*:w-full'>
            <Button
              type='button'
              variant='outline'
              size='sm'
              disabled={!hasOtherSessions || revokeOthersMutation.isPending}
              onClick={(event) => {
                returnFocus.current = event.currentTarget
                setConfirmOthers(true)
              }}
            >
              <SignOutIcon data-icon='inline-start' />
              {t('Sign out other sessions')}
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent>{sessionsContent}</CardContent>
      </Card>

      <LoginSessionDialogs
        revokeTarget={revokeTarget}
        confirmOthers={confirmOthers}
        finalFocus={() =>
          returnFocus.current?.isConnected
            ? returnFocus.current
            : heading.current
        }
        revoking={revokeMutation.isPending}
        revokingOthers={revokeOthersMutation.isPending}
        onRevokeTargetChange={setRevokeTarget}
        onConfirmOthersChange={setConfirmOthers}
        onRevoke={() => {
          if (!revokeTarget) return
          revokeMutation.mutate({
            target: revokeTarget,
            session: captureRequestSession(),
          })
        }}
        onRevokeOthers={() => revokeOthersMutation.mutate()}
      />
    </>
  )
}
