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
import i18next from 'i18next'
import { useForm, type Resolver } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { z } from 'zod'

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
import { getWalletOperationQuotaLimit } from '@/lib/format'

import {
  SettingsForm,
  SettingsSwitchContent,
  SettingsSwitchItem,
} from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useResetForm } from '../hooks/use-reset-form'
import { useUpdateOption } from '../hooks/use-update-option'
import type { CheckinChanges } from '../types'
import { validateWalletSetting } from '../utils/wallet-setting'

const reward = z.union([z.literal(''), z.coerce.number()])
const schema = z
  .object({
    enabled: z.boolean(),
    minQuota: reward,
    maxQuota: reward,
  })
  .superRefine((values, ctx) => {
    if (!values.enabled) return
    const limit = getWalletOperationQuotaLimit()
    for (const key of ['minQuota', 'maxQuota'] as const) {
      const value = values[key]
      if (value === '') {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: i18next.t('Enter a whole number'),
        })
      } else {
        validateWalletSetting(ctx, key, value, limit)
      }
    }
    if (
      values.minQuota !== '' &&
      values.maxQuota !== '' &&
      values.minQuota > values.maxQuota
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['minQuota'],
        message: i18next.t(
          'The minimum check-in reward cannot exceed the maximum.'
        ),
      })
    }
  })

type Values = z.infer<typeof schema>

export function CheckinSettingsSection({
  defaultValues,
}: {
  defaultValues: {
    enabled: boolean
    minQuota: number
    maxQuota: number
  }
}) {
  const { t } = useTranslation()
  const updateOption = useUpdateOption()

  const form = useForm<Values>({
    resolver: zodResolver(schema) as unknown as Resolver<Values>,
    defaultValues: {
      enabled: defaultValues.enabled,
      minQuota: defaultValues.minQuota,
      maxQuota: defaultValues.maxQuota,
    },
  })

  useResetForm(form, defaultValues)
  const { dirtyFields, isDirty, isSubmitting } = form.formState
  const enabled = form.watch('enabled')

  async function onSubmit(values: Values) {
    const changes: CheckinChanges = {}
    if (values.enabled) {
      if (
        dirtyFields.minQuota &&
        values.minQuota !== '' &&
        values.minQuota !== defaultValues.minQuota
      ) {
        changes.min_quota = values.minQuota
      }
      if (
        dirtyFields.maxQuota &&
        values.maxQuota !== '' &&
        values.maxQuota !== defaultValues.maxQuota
      ) {
        changes.max_quota = values.maxQuota
      }
    }
    if (dirtyFields.enabled && values.enabled !== defaultValues.enabled) {
      changes.enabled = values.enabled
    }

    const entries = Object.entries(changes)
    if (entries.length === 0) {
      toast.info(t('No changes to save'))
      return
    }

    const [field, value] = entries[0]
    await updateOption.saveOptions([
      entries.length === 1
        ? { key: `checkin_setting.${field}`, value: String(value) }
        : { key: 'checkin_setting.rewards', value: changes },
    ])
    form.reset(
      values.enabled ? form.getValues() : { ...defaultValues, enabled: false }
    )
  }

  return (
    <SettingsSection title={t('Check-in Settings')}>
      <Form {...form}>
        <SettingsForm
          inert={updateOption.isPending || isSubmitting}
          onSubmit={form.handleSubmit(onSubmit)}
          autoComplete='off'
        >
          <SettingsPageFormActions
            onSave={form.handleSubmit(onSubmit)}
            isSaving={updateOption.isPending || isSubmitting}
            isSaveDisabled={!isDirty}
            saveLabel='Save check-in settings'
          />
          <FormField
            control={form.control}
            name='enabled'
            render={({ field }) => (
              <SettingsSwitchItem>
                <SettingsSwitchContent>
                  <FormLabel>{t('Enable check-in feature')}</FormLabel>
                  <FormDescription>
                    {t(
                      'Allow users to check in daily for a random reward added to their balance'
                    )}
                  </FormDescription>
                </SettingsSwitchContent>
                <FormControl>
                  <Switch
                    checked={field.value}
                    onCheckedChange={field.onChange}
                    disabled={updateOption.isPending || isSubmitting}
                  />
                </FormControl>
              </SettingsSwitchItem>
            )}
          />

          {enabled && (
            <div className='grid gap-6 sm:grid-cols-2'>
              <FormField
                control={form.control}
                name='minQuota'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>
                      {t('Minimum check-in reward (quota units)')}
                    </FormLabel>
                    <FormControl>
                      <Input
                        type='number'
                        min={0}
                        placeholder={t('1000')}
                        {...field}
                      />
                    </FormControl>
                    <FormDescription>
                      {t('Smallest reward a check-in adds to the balance')}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name='maxQuota'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>
                      {t('Maximum check-in reward (quota units)')}
                    </FormLabel>
                    <FormControl>
                      <Input
                        type='number'
                        min={0}
                        placeholder={t('10000')}
                        {...field}
                      />
                    </FormControl>
                    <FormDescription>
                      {t('Largest reward a check-in adds to the balance')}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
          )}
        </SettingsForm>
      </Form>
    </SettingsSection>
  )
}
