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
import { EnvelopeIcon, PaperPlaneTiltIcon } from '@phosphor-icons/react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { createOAuthAuthorization } from '@/features/auth/api'
import {
  openOAuthPopup,
  type OAuthPopupExchange,
} from '@/features/auth/lib/oauth-popup'
import { SecureVerificationDialog } from '@/features/auth/secure-verification'
import type {
  UserProfile,
  BindingItem,
  AccountSecurityResult,
} from '@/features/profile/types'
import { useDialogs } from '@/hooks/use-dialog'
import { useStatus } from '@/hooks/use-status'
import { api } from '@/lib/api'
import {
  AuthOperationError,
  authRequestOptions,
  authResult,
} from '@/lib/secure-verification'

import { useAccountSecurity } from '../hooks/use-account-security'
import { EmailBindDialog } from './dialogs/email-bind-dialog'

// ============================================================================
// Account Bindings Tab Component
// ============================================================================

interface AccountBindingsProps {
  profile: UserProfile | null
  onUpdate: () => void
}

type DialogKey = 'email'

type PreparedOAuthBinding = AccountSecurityResult & {
  provider: string
  state: string
  url: string
}

export function AccountBindings({ profile, onUpdate }: AccountBindingsProps) {
  const { t } = useTranslation()
  const dialogs = useDialogs<DialogKey>()
  const { status, loading } = useStatus()
  const security = useAccountSecurity()
  const [preparedBinding, setPreparedBinding] =
    useState<PreparedOAuthBinding | null>(null)
  const bindingsLocked =
    security.pending || Boolean(preparedBinding) || dialogs.hasAnyOpen

  const startOAuthBinding = async (provider: string) => {
    const prepared = await security.run(async (signal) => {
      const proof = await security.verify(
        { scope: 'account.binding.bind', context: { provider } },
        signal
      )
      const authorization = await createOAuthAuthorization(
        provider,
        'bind',
        undefined,
        signal,
        proof
      )
      return {
        provider,
        state: authorization.state,
        url: authorization.authorizationUrl ?? '',
        notification_warning: false,
      }
    })
    if (prepared) setPreparedBinding(prepared)
  }

  // A separate user click opens the provider popup. Opening it after an async
  // verification response would otherwise be blocked by browsers such as Safari.
  const completeOAuthBinding = async () => {
    if (!preparedBinding) return
    const prepared = preparedBinding
    setPreparedBinding(null)
    const result = await security.run(async (signal) => {
      let exchange: OAuthPopupExchange | undefined
      try {
        exchange = await openOAuthPopup({
          provider: prepared.provider,
          intent: 'bind',
          signal,
          prepare: async () => ({ state: prepared.state, url: prepared.url }),
        })
        const callback = exchange.callback
        const outcome = await authResult<AccountSecurityResult>(
          api.get(`/api/oauth/${prepared.provider}`, {
            ...authRequestOptions,
            singleUseAuthorization: true,
            disableDuplicate: true,
            signal: exchange.signal,
            params: {
              state: callback.state,
              code: callback.code,
              error: callback.error,
              error_description: callback.errorDescription,
            },
          })
        )
        exchange.signal.throwIfAborted()
        exchange.finish({ success: true })
        return outcome
      } catch (error) {
        const failure = AuthOperationError.from(
          exchange?.signal.aborted ? exchange.signal.reason : error
        )
        exchange?.finish({ success: false, message: failure.message })
        throw failure
      }
    })
    if (result) {
      toast.success(t('Binding successful!'))
      onUpdate()
    }
  }

  const closeDialogs = dialogs.closeAll
  useEffect(() => {
    setPreparedBinding(null)
    closeDialogs()
  }, [security.sessionKey, closeDialogs])

  if (!profile || !status || loading) return null

  const emailDeliveryConfigured = Boolean(status.email_delivery_configured)
  const bindings: BindingItem[] = [
    {
      id: 'email',
      label: t('Email'),
      icon: EnvelopeIcon,
      value: profile.email,
      isBound: Boolean(profile.email),
      // A bound address stays visible even when mail delivery is off.
      isEnabled: emailDeliveryConfigured || Boolean(profile.email),
      onBind: () => dialogs.open('email'),
    },
    {
      id: 'telegram',
      label: t('Telegram'),
      icon: PaperPlaneTiltIcon,
      value: (profile as unknown as Record<string, unknown>).telegram_id as
        | string
        | undefined,
      isBound: Boolean(
        (profile as unknown as Record<string, unknown>).telegram_id
      ),
      isEnabled: status?.telegram_oauth || false,
      onBind: () => void startOAuthBinding('telegram'),
    },
  ].filter((binding) => binding.isEnabled)

  if (bindings.length === 0) return null

  return (
    <Card size='sm'>
      <CardHeader>
        <CardTitle>{t('Account Bindings')}</CardTitle>
      </CardHeader>
      <CardContent>
        <ul
          aria-label={t('Account Bindings')}
          className='grid grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] gap-2'
        >
          {bindings.map((binding) => {
            let actionLabel = t('Bind')
            if (binding.isBound && binding.id === 'email') {
              actionLabel = t('Change')
            } else if (binding.isBound) {
              actionLabel = t('Bound')
            }

            return (
              <li
                key={binding.id}
                className='flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-md border px-2.5 py-2'
              >
                <div className='flex min-w-0 flex-1 basis-44 items-center gap-2'>
                  <div className='bg-muted shrink-0 rounded-md p-1.5'>
                    <binding.icon className='size-4' />
                  </div>
                  <div className='min-w-0'>
                    <div className='flex flex-wrap items-center gap-1.5'>
                      <p
                        className='text-sm font-medium wrap-anywhere'
                        title={binding.label}
                      >
                        {binding.label}
                      </p>
                      {binding.isBound && (
                        <StatusBadge
                          label={t('Bound')}
                          variant='success'
                          copyable={false}
                        />
                      )}
                    </div>
                    <p className='text-muted-foreground text-xs wrap-anywhere'>
                      {binding.value || t('Not bound')}
                    </p>
                  </div>
                </div>
                <Button
                  variant='outline'
                  size='sm'
                  className='shrink-0'
                  onClick={binding.onBind}
                  disabled={
                    bindingsLocked ||
                    (binding.isBound && binding.id !== 'email') ||
                    (binding.id === 'email' && !emailDeliveryConfigured)
                  }
                >
                  {actionLabel}
                </Button>
              </li>
            )
          })}
        </ul>

        {security.showVerification && (
          <SecureVerificationDialog {...security.verificationDialogProps} />
        )}
        <ConfirmDialog
          open={preparedBinding !== null}
          onOpenChange={(open) => {
            if (!open) setPreparedBinding(null)
          }}
          title={t('Continue account binding')}
          desc={t(
            'Your identity has been verified. Continue to the provider to finish linking your account.'
          )}
          handleConfirm={() => void completeOAuthBinding()}
          confirmText={t('Continue')}
        />

        {/* Email Bind Dialog */}
        <EmailBindDialog
          open={dialogs.isOpen('email')}
          onOpenChange={(open) =>
            open ? dialogs.open('email') : dialogs.close('email')
          }
          currentEmail={profile.email}
          onSuccess={onUpdate}
        />
      </CardContent>
    </Card>
  )
}
