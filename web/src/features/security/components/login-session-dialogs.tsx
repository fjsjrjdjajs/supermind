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

import { ConfirmDialog } from '@/components/confirm-dialog'
import type { LoginSession } from '@/stores/auth-store'

import { LoginSessionDetails } from './login-session-item'
import { sessionLabel } from './login-session-utils'

interface LoginSessionDialogsProps {
  finalFocus: () => HTMLElement | null
  revokeTarget: LoginSession | null
  confirmOthers: boolean
  revoking: boolean
  revokingOthers: boolean
  onRevokeTargetChange: (session: LoginSession | null) => void
  onConfirmOthersChange: (open: boolean) => void
  onRevoke: () => void
  onRevokeOthers: () => void
}

export function LoginSessionDialogs({
  revokeTarget,
  finalFocus,
  confirmOthers,
  revoking,
  revokingOthers,
  onRevokeTargetChange,
  onConfirmOthersChange,
  onRevoke,
  onRevokeOthers,
}: LoginSessionDialogsProps) {
  const { t } = useTranslation()

  return (
    <>
      <ConfirmDialog
        open={Boolean(revokeTarget)}
        onOpenChange={(open) => !open && onRevokeTargetChange(null)}
        title={
          revokeTarget?.current
            ? t('Sign out of this session?')
            : t('Revoke session?')
        }
        desc={t(
          'This session will lose access immediately and must sign in again.'
        )}
        confirmText={revokeTarget?.current ? t('Sign out') : t('Revoke')}
        finalFocus={finalFocus}
        destructive
        isLoading={revoking}
        handleConfirm={onRevoke}
      >
        {revokeTarget && (
          <div className='min-w-0 space-y-1 wrap-anywhere'>
            <p className='text-sm font-medium'>
              {sessionLabel(revokeTarget, t)}
            </p>
            <LoginSessionDetails session={revokeTarget} showSignInTime />
          </div>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={confirmOthers}
        onOpenChange={onConfirmOthersChange}
        title={t('Sign out other sessions?')}
        desc={t(
          'All other sessions will be signed out. Your current session will stay active.'
        )}
        confirmText={t('Sign out others')}
        finalFocus={finalFocus}
        destructive
        isLoading={revokingOthers}
        handleConfirm={onRevokeOthers}
      />
    </>
  )
}
