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
import { zodResolver } from '@hookform/resolvers/zod'
import { useEffect, useMemo, useRef } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import * as z from 'zod'

import { CopyButton } from '@/components/copy-button'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'

import { FormDirtyIndicator } from '../components/form-dirty-indicator'
import { FormNavigationGuard } from '../components/form-navigation-guard'
import {
  SettingsForm,
  SettingsSwitchContent,
  SettingsSwitchItem,
} from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useResetForm } from '../hooks/use-reset-form'
import { useUpdateOption } from '../hooks/use-update-option'
import { buildOAuthCallbackUrl } from './oauth-callback-url'

const oauthSchema = z.object({
  TelegramOAuthEnabled: z.boolean(),
  telegram: z.object({ client_id: z.string(), client_secret: z.string() }),
})

type OAuthFormValues = z.infer<typeof oauthSchema>

type FlatOAuthDefaults = {
  TelegramOAuthEnabled: boolean
  'telegram.client_id': string
  'telegram.client_secret': string
}

const buildFormDefaults = (defaults: FlatOAuthDefaults): OAuthFormValues => ({
  TelegramOAuthEnabled: defaults.TelegramOAuthEnabled,
  telegram: {
    client_id: defaults['telegram.client_id'] ?? '',
    client_secret: defaults['telegram.client_secret'] ?? '',
  },
})

const normalizeFormValues = (values: OAuthFormValues): FlatOAuthDefaults => ({
  'telegram.client_id': values.telegram.client_id,
  'telegram.client_secret': values.telegram.client_secret,
  TelegramOAuthEnabled: values.TelegramOAuthEnabled,
})

type OAuthSectionProps = {
  defaultValues: FlatOAuthDefaults
  serverAddress: string
}

export function OAuthSection(props: OAuthSectionProps) {
  const { t } = useTranslation()
  const updateOption = useUpdateOption()
  const telegramCallbackUrl = buildOAuthCallbackUrl(
    props.serverAddress,
    'telegram',
    t('Site URL')
  )

  const formDefaults = useMemo(
    () => buildFormDefaults(props.defaultValues),
    [props.defaultValues]
  )

  const form = useForm<OAuthFormValues>({
    resolver: zodResolver(oauthSchema),
    defaultValues: formDefaults,
  })

  const baselineRef = useRef<FlatOAuthDefaults>(props.defaultValues)
  const baselineSerializedRef = useRef<string>(
    JSON.stringify(props.defaultValues)
  )

  useEffect(() => {
    const serialized = JSON.stringify(props.defaultValues)
    if (serialized === baselineSerializedRef.current) return
    baselineRef.current = props.defaultValues
    baselineSerializedRef.current = serialized
  }, [props.defaultValues])

  useResetForm(form, updateOption.isPending ? undefined : formDefaults)

  const onSubmit = async (values: OAuthFormValues) => {
    const normalized = normalizeFormValues(values)
    const changedKeys = (
      Object.keys(normalized) as Array<keyof FlatOAuthDefaults>
    ).filter((key) => normalized[key] !== baselineRef.current[key])

    if (changedKeys.length === 0) {
      toast.info(t('No changes to save'))
      return
    }

    await updateOption.saveOptions(
      changedKeys.map((key) => ({ key, value: normalized[key] }))
    )

    // The server omits the write-only secret from subsequent reads.
    const saved = { ...normalized, 'telegram.client_secret': '' }
    baselineRef.current = saved
    baselineSerializedRef.current = JSON.stringify(saved)
    form.reset(buildFormDefaults(saved))
  }

  const handleReset = () => {
    form.reset(buildFormDefaults(baselineRef.current))
    toast.success(t('Form reset to saved values'))
  }

  return (
    <>
      <FormNavigationGuard when={form.formState.isDirty} />

      <SettingsSection title={t('OAuth Integrations')}>
        <Form {...form}>
          <SettingsForm
            inert={form.formState.isSubmitting || updateOption.isPending}
            onSubmit={form.handleSubmit(onSubmit)}
          >
            <SettingsPageFormActions
              onSave={form.handleSubmit(onSubmit)}
              onReset={handleReset}
              isSaving={form.formState.isSubmitting || updateOption.isPending}
              isResetDisabled={!form.formState.isDirty}
            />
            <FormDirtyIndicator isDirty={form.formState.isDirty} />

            <div className='grid min-w-0 gap-x-5 gap-y-6 lg:grid-cols-2'>
              <Alert className='lg:col-span-2'>
                <AlertTitle>{t('Setup guide')}</AlertTitle>
                <AlertDescription className='space-y-3'>
                  <div>
                    {t(
                      'In BotFather, open Login Widget, register this callback URL, and copy the Client ID and Client Secret. Existing Telegram bindings will continue to work after configuration.'
                    )}
                  </div>
                  <div className='flex min-w-0 flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between'>
                    <span className='text-muted-foreground shrink-0'>
                      {t('Authorization callback URL')}
                    </span>
                    <span className='flex min-w-0 items-center gap-2'>
                      <code className='bg-muted text-foreground min-w-0 rounded px-1.5 py-0.5 text-xs break-all'>
                        {telegramCallbackUrl}
                      </code>
                      <CopyButton
                        value={telegramCallbackUrl}
                        size='icon'
                        className='size-7'
                        tooltip={t('Copy callback URL')}
                        aria-label={t('Copy callback URL')}
                      />
                    </span>
                  </div>
                </AlertDescription>
              </Alert>

              <FormField
                control={form.control}
                name='TelegramOAuthEnabled'
                render={({ field }) => (
                  <SettingsSwitchItem>
                    <SettingsSwitchContent>
                      <FormLabel>{t('Enable Telegram OAuth')}</FormLabel>
                      <FormDescription>
                        {t('Allow users to sign in with Telegram')}
                      </FormDescription>
                    </SettingsSwitchContent>
                    <FormControl>
                      <Switch
                        checked={field.value}
                        onCheckedChange={field.onChange}
                      />
                    </FormControl>
                  </SettingsSwitchItem>
                )}
              />

              <FormField
                control={form.control}
                name='telegram.client_secret'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Client Secret')}</FormLabel>
                    <FormControl>
                      <Input
                        type='password'
                        placeholder={t(
                          'Telegram OAuth Client Secret from BotFather'
                        )}
                        autoComplete='new-password'
                        value={field.value ?? ''}
                        onChange={(event) => field.onChange(event.target.value)}
                        name={field.name}
                        onBlur={field.onBlur}
                        ref={field.ref}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name='telegram.client_id'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Client ID')}</FormLabel>
                    <FormControl>
                      <Input
                        placeholder={t(
                          'Telegram OAuth Client ID from BotFather'
                        )}
                        autoComplete='off'
                        value={field.value ?? ''}
                        onChange={(event) => field.onChange(event.target.value)}
                        name={field.name}
                        onBlur={field.onBlur}
                        ref={field.ref}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
          </SettingsForm>
        </Form>
      </SettingsSection>
    </>
  )
}
