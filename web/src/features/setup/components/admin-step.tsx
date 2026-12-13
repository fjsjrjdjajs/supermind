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
import { ShieldCheckIcon } from '@phosphor-icons/react'
import { useState } from 'react'
import { useWatch, type UseFormReturn } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { PasswordInput } from '@/components/password-input'
import {
  PasswordConfirmationStatus,
  PasswordStrength,
} from '@/components/password-strength'
import { Alert, AlertDescription } from '@/components/ui/alert'
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { validateSetupUsername } from '@/lib/username-policy'

import type { SetupFormValues } from '../types'

interface AdminStepProps {
  form: UseFormReturn<SetupFormValues>
  rootInitialized?: boolean
}

export function AdminStep({ form, rootInitialized }: AdminStepProps) {
  const { t } = useTranslation()
  const [showPasswords, setShowPasswords] = useState(false)
  const passwordValue = useWatch({ control: form.control, name: 'password' })
  const confirmationValue = useWatch({
    control: form.control,
    name: 'confirmPassword',
  })

  const setupTokenField = (
    <FormField
      control={form.control}
      name='setup_token'
      render={({ field }) => (
        <FormItem>
          <FormLabel>{t('Setup token')}</FormLabel>
          <FormControl>
            <Input
              {...field}
              autoComplete='off'
              spellCheck={false}
              onChange={(event) => {
                form.clearErrors('setup_token')
                field.onChange(event)
              }}
            />
          </FormControl>
          <FormDescription>
            {t(
              'The server prints the setup link with this token in its log at startup. SETUP_TOKEN sets it instead.'
            )}
          </FormDescription>
          <FormMessage />
        </FormItem>
      )}
    />
  )

  if (rootInitialized) {
    return (
      <div className='grid gap-4'>
        {setupTokenField}
        <Alert tone='info'>
          <ShieldCheckIcon aria-hidden='true' />
          <AlertDescription>
            {t(
              'The administrator account is already initialized. You can keep your existing credentials and continue to the next step.'
            )}
          </AlertDescription>
        </Alert>
      </div>
    )
  }

  return (
    <div className='grid gap-4'>
      {setupTokenField}
      <FormField
        control={form.control}
        name='username'
        rules={{ validate: validateSetupUsername }}
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t('Administrator username')}</FormLabel>
            <FormControl>
              <Input
                {...field}
                placeholder={t('Choose a username')}
                autoComplete='username'
              />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />

      <FormField
        control={form.control}
        name='password'
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t('Password')}</FormLabel>
            <FormControl describedBy='setup-admin-password-strength'>
              <PasswordInput
                {...field}
                placeholder={t('At least 8 characters')}
                autoComplete='new-password'
                visible={showPasswords}
                onVisibleChange={setShowPasswords}
                onChange={(event) => {
                  form.clearErrors('password')
                  field.onChange(event)
                }}
              />
            </FormControl>
            <PasswordStrength
              id='setup-admin-password-strength'
              value={passwordValue}
            />
            <FormMessage />
          </FormItem>
        )}
      />

      <FormField
        control={form.control}
        name='confirmPassword'
        render={({ field, fieldState }) => (
          <FormItem>
            <FormLabel>{t('Confirm password')}</FormLabel>
            <FormControl describedBy='setup-admin-password-confirmation-status'>
              <PasswordInput
                {...field}
                placeholder={t('Repeat password')}
                autoComplete='new-password'
                visible={showPasswords}
                onVisibleChange={setShowPasswords}
                onChange={(event) => {
                  form.clearErrors('confirmPassword')
                  field.onChange(event)
                }}
              />
            </FormControl>
            <PasswordConfirmationStatus
              id='setup-admin-password-confirmation-status'
              password={passwordValue}
              confirmation={confirmationValue}
              hasFieldError={!!fieldState.error}
            />
            <FormMessage />
          </FormItem>
        )}
      />
    </div>
  )
}
