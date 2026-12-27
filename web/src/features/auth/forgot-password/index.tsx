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

import { Alert, AlertDescription } from '@/components/ui/alert'
import { useStatus } from '@/hooks/use-status'

import { AuthLayout } from '../auth-layout'
import { ForgotPasswordForm } from './components/forgot-password-form'

export function ForgotPassword() {
  const { t } = useTranslation()
  const { status } = useStatus()
  // Sign-in hides the link when the site cannot send mail; a page opened from
  // a bookmark said a reset email was sent although none could be.
  const emailUnavailable = status?.email_delivery_configured === false
  return (
    <AuthLayout>
      <div className='flex w-full flex-col gap-6'>
        <div className='flex flex-col gap-2'>
          <h1 className='text-2xl font-semibold tracking-tight'>
            {t('Forgot password')}
          </h1>
          {!emailUnavailable && (
            <p className='text-muted-foreground text-sm'>
              {t(
                'Enter your registered email and we will send you a link to reset your password.'
              )}
            </p>
          )}
          <p className='text-muted-foreground text-sm'>
            {t("Don't have an account?")}{' '}
            <Link
              to='/sign-up'
              className='hover:text-signal font-medium underline underline-offset-4'
            >
              {t('Sign up')}
            </Link>
            .
          </p>
        </div>

        {emailUnavailable ? (
          <Alert>
            <AlertDescription>
              {t(
                'This site cannot send email, so a password cannot be reset here. Ask the site administrator to reset it.'
              )}
            </AlertDescription>
          </Alert>
        ) : (
          <ForgotPasswordForm />
        )}
      </div>
    </AuthLayout>
  )
}
