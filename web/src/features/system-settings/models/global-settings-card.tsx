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

import { JsonCodeEditor } from '@/components/json-code-editor'
import { StatusBadge } from '@/components/status-badge'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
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
import { Separator } from '@/components/ui/separator'
import { Switch } from '@/components/ui/switch'

import {
  SettingsFieldRow,
  SettingsForm,
  SettingsSwitchContent,
  SettingsSwitchItem,
} from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useSettingsForm } from '../hooks/use-settings-form'
import { useUpdateOption } from '../hooks/use-update-option'
import { modelJsonField } from './utils'

const thinkingBlacklistExample = JSON.stringify(
  ['moonshotai/kimi-k2-thinking', 'kimi-k2-thinking', 're:.*@sha256:.*'],
  null,
  2
)

const chatToResponsesPolicyExample = JSON.stringify(
  {
    enabled: true,
    all_channels: false,
    channel_ids: [1, 2],
    model_patterns: ['^gpt-4o.*$', '^gpt-5.*$'],
  },
  null,
  2
)

const chatToResponsesPolicyAllChannelsExample = JSON.stringify(
  {
    enabled: true,
    all_channels: true,
    model_patterns: ['^gpt-4o.*$', '^gpt-5.*$'],
  },
  null,
  2
)

const policy = z.object({
  enabled: z.boolean().optional(),
  all_channels: z.boolean().optional(),
  channel_ids: z.array(z.number().int()).optional(),
  channel_types: z.array(z.number().int()).optional(),
  model_patterns: z.array(z.string()).optional(),
})

const createSchema = (initial: {
  thinking_model_blacklist: string
  chat_completions_to_responses_policy: string
}) =>
  z.object({
    global: z.object({
      pass_through_request_enabled: z.boolean(),
      thinking_model_blacklist: modelJsonField(
        initial.thinking_model_blacklist,
        z.array(z.string()),
        'Expected a JSON array of model identifiers',
        true
      ),
      chat_completions_to_responses_policy: modelJsonField(
        initial.chat_completions_to_responses_policy,
        policy,
        'Check the policy flags, channel numbers and list of model patterns against the example.',
        true
      ),
    }),
    general_setting: z.object({
      ping_interval_enabled: z.boolean(),
      ping_interval_seconds: z.coerce.number().min(1),
    }),
  })

type GlobalModelSettingsFormValues = z.output<ReturnType<typeof createSchema>>
type GlobalModelSettingsFormInput = z.input<ReturnType<typeof createSchema>>

function globalModelOptionValue(key: string, value: unknown) {
  switch (key) {
    case 'global.thinking_model_blacklist':
      return String(value ?? '').trim() || '[]'
    case 'global.chat_completions_to_responses_policy':
      return String(value ?? '').trim() || '{}'
    case 'general_setting.ping_interval_seconds':
      return Number(value)
    default:
      return Boolean(value)
  }
}

type GlobalSettingsCardProps = {
  defaultValues: GlobalModelSettingsFormValues
}

export function GlobalSettingsCard({ defaultValues }: GlobalSettingsCardProps) {
  const { t } = useTranslation()
  const updateOption = useUpdateOption()

  const { form, handleSubmit, isSubmitting } = useSettingsForm<
    GlobalModelSettingsFormInput,
    GlobalModelSettingsFormValues
  >({
    resolver: zodResolver(createSchema(defaultValues.global)),
    defaultValues,
    compareValues: (left, right, key) =>
      globalModelOptionValue(key, left) === globalModelOptionValue(key, right),
    onSubmit: (_data, changed, onSaved) =>
      updateOption.saveOptions(
        Object.entries(changed).map(([key, value]) => ({
          key,
          value: globalModelOptionValue(key, value),
        })),
        onSaved
      ),
  })

  const pingEnabled = form.watch('general_setting.ping_interval_enabled')

  return (
    <SettingsSection title={t('Global Model Configuration')}>
      <Form {...form}>
        <SettingsForm onSubmit={handleSubmit}>
          <SettingsPageFormActions
            onSave={handleSubmit}
            isSaving={isSubmitting}
          />
          <FormField
            control={form.control}
            name='global.pass_through_request_enabled'
            render={({ field }) => (
              <SettingsSwitchItem>
                <SettingsSwitchContent>
                  <FormLabel>{t('Enable Request Passthrough')}</FormLabel>
                  <FormDescription>
                    {t(
                      'Forward requests directly to upstream providers without any post-processing.'
                    )}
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
            name='global.thinking_model_blacklist'
            render={({ field }) => (
              <FormItem>
                <FormLabel>
                  {t('Models that skip thinking suffix processing')}
                </FormLabel>
                <FormControl>
                  <JsonCodeEditor
                    value={field.value}
                    onChange={(value) => field.onChange(value)}
                    name={field.name}
                    onBlur={field.onBlur}
                    textareaRef={field.ref}
                    placeholder={`${t('Example:')}\n${thinkingBlacklistExample}`}
                    heightClassName='h-32 min-h-32 max-h-32'
                  />
                </FormControl>
                <FormDescription>
                  {t(
                    'Models listed here skip automatic -thinking / -nothinking suffix handling. Matched names are also exempt from @-modifier parsing and 400 validation. Prefix an entry with re: to match the full model name as a Go regular expression, for example re:.*@sha256:.*'
                  )}
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />

          <Separator />

          <div className='min-w-0 space-y-4'>
            <div className='flex flex-wrap items-center gap-2'>
              <h2 className='text-ui font-semibold'>
                {t('ChatCompletions -> Responses Compatibility')}
              </h2>
              <StatusBadge
                label={t('Preview')}
                variant='neutral'
                copyable={false}
              />
            </div>

            <Alert>
              <AlertTitle>{t('Warning')}</AlertTitle>
              <AlertDescription>
                {t(
                  'This feature is experimental. Configuration format and behavior may change.'
                )}
              </AlertDescription>
            </Alert>

            <FormField
              control={form.control}
              name='global.chat_completions_to_responses_policy'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Policy JSON')}</FormLabel>
                  <FormControl>
                    <JsonCodeEditor
                      value={field.value}
                      onChange={(value) => field.onChange(value)}
                      name={field.name}
                      onBlur={field.onBlur}
                      textareaRef={field.ref}
                      placeholder={`${t('Example (specific channels):')}\n${chatToResponsesPolicyExample}\n\n${t('Example (all channels):')}\n${chatToResponsesPolicyAllChannelsExample}`}
                    />
                  </FormControl>
                  <FormDescription>
                    {t('Empty value will be saved as {}.')}
                  </FormDescription>
                  <div className='flex flex-wrap gap-2 @max-sm/settings:*:h-auto @max-sm/settings:*:w-full @max-sm/settings:*:py-1.5 @max-sm/settings:*:whitespace-normal'>
                    <Button
                      type='button'
                      variant='outline'
                      size='sm'
                      onClick={() =>
                        form.setValue(
                          'global.chat_completions_to_responses_policy',
                          chatToResponsesPolicyExample,
                          { shouldDirty: true }
                        )
                      }
                    >
                      {t('Fill example (specific channels)')}
                    </Button>
                    <Button
                      type='button'
                      variant='outline'
                      size='sm'
                      onClick={() =>
                        form.setValue(
                          'global.chat_completions_to_responses_policy',
                          chatToResponsesPolicyAllChannelsExample,
                          { shouldDirty: true }
                        )
                      }
                    >
                      {t('Fill example (all channels)')}
                    </Button>
                  </div>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>

          <Separator />

          <FormField
            control={form.control}
            name='general_setting.ping_interval_enabled'
            render={({ field }) => (
              <SettingsSwitchItem>
                <SettingsSwitchContent>
                  <FormLabel>{t('Keep-alive Ping')}</FormLabel>
                  <FormDescription>
                    {t(
                      'Send keep-alive signals for streaming API requests. Built-in chat keeps its connection active automatically.'
                    )}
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
            name='general_setting.ping_interval_seconds'
            render={({ field }) => (
              <SettingsFieldRow
                label={t('Ping Interval (seconds)')}
                description={t(
                  'Choose an interval shorter than the idle timeout of your proxy.'
                )}
              >
                <Input
                  type='number'
                  min={1}
                  disabled={!pingEnabled}

                  value={
                    field.value === undefined || field.value === null
                      ? ''
                      : String(field.value)
                  }
                  onChange={(event) => field.onChange(event.target.value)}
                  onBlur={field.onBlur}
                  name={field.name}
                  ref={field.ref}
                />
              </SettingsFieldRow>
            )}
          />
        </SettingsForm>
      </Form>
    </SettingsSection>
  )
}
