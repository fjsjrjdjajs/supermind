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
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { captureRequestSession, clearAuthentication } from '@/lib/api'
import { handleServerError } from '@/lib/handle-server-error'
import { AuthOperationError } from '@/lib/secure-verification'
import { createServerError } from '@/lib/server-error-message'

import { createOAuthAuthorization, logout } from '../api'
import { rememberOAuthLoginRedirect } from '../lib/oauth-callback-mode'
import type { SystemStatus } from '../types'

/**
 * Hook for managing OAuth login
 */
export function useOAuthLogin(
  status: SystemStatus | null,
  redirectTo?: string
) {
  const { t } = useTranslation()
  const [isLoading, setIsLoading] = useState(false)

  const handleTelegramLogin = async () => {
    if (!status?.telegram_oauth_configured) {
      toast.error(
        t(
          'Telegram OAuth is not configured or enabled. Please contact your administrator.'
        )
      )
      return
    }
    setIsLoading(true)
    try {
      const session = captureRequestSession()
      const authorization = await createOAuthAuthorization(
        'telegram',
        'login'
      ).finally(session.checkSession)
      if (!authorization.authorizationUrl) {
        throw new AuthOperationError('Failed to initialize OAuth')
      }
      const response = await logout(session)
      response.session.checkSession()
      if (!response.success) {
        throw createServerError(response, t('Failed to sign out session'))
      }
      clearAuthentication()
      rememberOAuthLoginRedirect(authorization.state, redirectTo)
      window.open(authorization.authorizationUrl, '_self')
    } catch (error) {
      handleServerError(AuthOperationError.from(error))
    } finally {
      setIsLoading(false)
    }
  }

  return {
    isLoading,
    handleTelegramLogin,
  }
}
