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
import { useTranslation } from 'react-i18next'
import * as z from 'zod'

import { DraftNumberInput } from '@/components/draft-number-input'
import { Form, FormField } from '@/components/ui/form'

import {
  SettingsFieldRow,
  SettingsForm,
} from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useSettingsForm } from '../hooks/use-settings-form'
import { useUpdateOption } from '../hooks/use-update-option'

const tokenLimitSchema = z.object({
  token_setting: z.object({
    max_user_tokens: z
      .number({ error: 'Enter a whole number' })
      .int('Enter a whole number')
      .min(1, 'Must be ≥ 1'),
  }),
})

type TokenLimitFormValues = z.output<typeof tokenLimitSchema>

type NormalizedTokenLimitValues = {
  'token_setting.max_user_tokens': number
}

type TokenLimitSectionProps = {
  defaultValues: NormalizedTokenLimitValues
}

const buildFormDefaults = (
  defaults: TokenLimitSectionProps['defaultValues']
): TokenLimitFormValues => ({
  token_setting: {
    max_user_tokens: defaults['token_setting.max_user_tokens'],
  },
})

export function TokenLimitSection({ defaultValues }: TokenLimitSectionProps) {
  const { t } = useTranslation()
  const updateOption = useUpdateOption()
  const { form, handleSubmit, isSubmitting } =
    useSettingsForm<TokenLimitFormValues>({
      resolver: zodResolver(tokenLimitSchema),
      mode: 'onChange',
      defaultValues: buildFormDefaults(defaultValues),
      onSubmit: (values, _changedFields, onSaved) =>
        updateOption.saveOptions(
          [
            {
              key: 'token_setting.max_user_tokens',
              value: values.token_setting.max_user_tokens,
            },
          ],
          onSaved
        ),
    })

  return (
    <SettingsSection title={t('Token Limits')}>
      <Form {...form}>
        <SettingsForm onSubmit={handleSubmit}>
          <SettingsPageFormActions
            onSave={handleSubmit}
            isSaving={isSubmitting}
          />
          <FormField
            control={form.control}
            name='token_setting.max_user_tokens'
            render={({ field }) => (
              <SettingsFieldRow
                label={t('Maximum tokens per user')}
                description={t(
                  'Maximum number of tokens each user can create. Default 1000. Setting too large may affect performance.'
                )}
              >
                <DraftNumberInput
                  min={1}
                  step={1}
                  {...field}
                  onEmpty={() => field.onChange('')}
                  onValueChange={field.onChange}
                />
              </SettingsFieldRow>
            )}
          />
        </SettingsForm>
      </Form>
    </SettingsSection>
  )
}
