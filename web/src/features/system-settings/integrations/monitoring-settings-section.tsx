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
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

import { FormNavigationGuard } from '../components/form-navigation-guard'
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
import { safeNumberFieldProps } from '../utils/numeric-field'

// Largest whole intervals that fit in a Go time.Duration.
const MAX_DAYS = 106751
const MAX_MINUTES = 153722867

const testIntervalError = 'Enter a whole number from 5 to 1440'
const testIntervalSchema = z
  .number(testIntervalError)
  .int(testIntervalError)
  .min(5, testIntervalError)
  .max(1440, testIntervalError)

const monitoringSchema = z.object({
  perf_metrics_setting: z.object({
    enabled: z.boolean(),
    auto_test_models: z.boolean(),
    model_test_interval: testIntervalSchema,
    flush_interval: z
      .number('Enter a positive integer')
      .int('Enter a positive integer')
      .positive('Enter a positive integer')
      .max(MAX_MINUTES, 'Flush interval is too long'),
    bucket_time: z.enum(['minute', '5min', 'hour']),
    retention_days: z
      .number('Enter a whole number of days, 0 or more')
      .int('Enter a whole number of days, 0 or more')
      .nonnegative('Enter a whole number of days, 0 or more')
      .max(MAX_DAYS, 'Retention period is too long'),
  }),
})

type MonitoringFormValues = z.infer<typeof monitoringSchema>

type FlatMonitoringDefaults = {
  'perf_metrics_setting.enabled': boolean
  'perf_metrics_setting.auto_test_models'?: boolean
  'perf_metrics_setting.model_test_interval'?: number
  'perf_metrics_setting.flush_interval': number
  'perf_metrics_setting.bucket_time': 'minute' | '5min' | 'hour'
  'perf_metrics_setting.retention_days': number
}

type MonitoringSettingsSectionProps = {
  defaultValues: FlatMonitoringDefaults
}

const buildFormDefaults = (
  defaults: MonitoringSettingsSectionProps['defaultValues']
): MonitoringFormValues => ({
  perf_metrics_setting: {
    enabled: defaults['perf_metrics_setting.enabled'],
    auto_test_models:
      defaults['perf_metrics_setting.auto_test_models'] ?? false,
    model_test_interval:
      defaults['perf_metrics_setting.model_test_interval'] ?? 60,
    flush_interval: defaults['perf_metrics_setting.flush_interval'],
    bucket_time: defaults['perf_metrics_setting.bucket_time'],
    retention_days: defaults['perf_metrics_setting.retention_days'],
  },
})

export function MonitoringSettingsSection({
  defaultValues,
}: MonitoringSettingsSectionProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const updateOption = useUpdateOption()
  const { form, handleSubmit, isDirty, isSubmitting } =
    useSettingsForm<MonitoringFormValues>({
      resolver: zodResolver(monitoringSchema),
      defaultValues: buildFormDefaults(defaultValues),
      onSubmit: async (_, changed, onSaved) => {
        // Each option is a separate PUT. Stop tests first and enable them only
        // after the interval and the other requested changes are confirmed.
        const entries = Object.entries(changed)
        const ordered = [
          ...entries.filter(([, value]) => value === false),
          ...entries.filter(([, value]) => typeof value !== 'boolean'),
          ...entries.filter(([, value]) => value === true),
        ]
        await updateOption.saveOptions(
          ordered.map(([key, value]) => ({
            key,
            value: String(value),
          })),
          onSaved
        )
      },
    })
  const perfMetricsEnabled = form.watch('perf_metrics_setting.enabled')
  const interval = form.watch('perf_metrics_setting.model_test_interval')
  const validInterval = testIntervalSchema.safeParse(interval).success

  return (
    <SettingsSection title={t('Model performance metrics')}>
      <FormNavigationGuard when={isDirty || isSubmitting} />
      <Form {...form}>
        <SettingsForm noValidate onSubmit={handleSubmit}>
          <SettingsPageFormActions
            onSave={handleSubmit}
            isSaving={isSubmitting || updateOption.isPending}
          />
          <p className='text-muted-foreground text-xs'>
            {t(
              'Requests and channel tests are shown separately. Test results cover the last 24 hours. The retention setting applies to request metrics.'
            )}
          </p>

          <div className='grid grid-cols-1 items-start gap-4 @4xl/settings:grid-cols-3'>
            <FormField
              control={form.control}
              name='perf_metrics_setting.enabled'
              render={({ field }) => (
                <SettingsSwitchItem className='col-span-full'>
                  <SettingsSwitchContent>
                    <FormLabel>
                      {t('Enable model performance metrics')}
                    </FormLabel>
                  </SettingsSwitchContent>
                  <FormControl>
                    <Switch
                      checked={field.value}
                      onCheckedChange={(checked) => {
                        if (!checked && !validInterval) {
                          form.resetField(
                            'perf_metrics_setting.model_test_interval'
                          )
                        }
                        field.onChange(checked)
                      }}
                    />
                  </FormControl>
                </SettingsSwitchItem>
              )}
            />
            <FormField
              control={form.control}
              name='perf_metrics_setting.flush_interval'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Flush interval (minutes)')}</FormLabel>
                  <FormControl>
                    <Input
                      type='number'
                      min={1}
                      max={MAX_MINUTES}
                      step={1}
                      {...safeNumberFieldProps(field)}
                      disabled={!perfMetricsEnabled}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name='perf_metrics_setting.bucket_time'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Aggregation bucket')}</FormLabel>
                  <Select
                    items={[
                      { value: 'minute', label: t('1 minute') },
                      { value: '5min', label: t('5 minutes') },
                      { value: 'hour', label: t('1 hour') },
                    ]}
                    value={field.value}
                    onValueChange={field.onChange}
                    disabled={!perfMetricsEnabled}
                  >
                    <FormControl>
                      <SelectTrigger className='w-full'>
                        <SelectValue />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent alignItemWithTrigger={false}>
                      <SelectGroup>
                        <SelectItem value='minute'>{t('1 minute')}</SelectItem>
                        <SelectItem value='5min'>{t('5 minutes')}</SelectItem>
                        <SelectItem value='hour'>{t('1 hour')}</SelectItem>
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name='perf_metrics_setting.retention_days'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Retention days')}</FormLabel>
                  <FormControl>
                    <Input
                      type='number'
                      min={0}
                      max={MAX_DAYS}
                      step={1}
                      {...safeNumberFieldProps(field)}
                      disabled={!perfMetricsEnabled}
                    />
                  </FormControl>
                  <FormDescription>
                    {t('0 means data is kept permanently')}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>
          <FormField
            control={form.control}
            name='perf_metrics_setting.auto_test_models'
            render={({ field }) => (
              <SettingsSwitchItem>
                <SettingsSwitchContent>
                  <FormLabel>
                    {t('Automatically test catalog models')}
                  </FormLabel>
                  <FormDescription>
                    {t(
                      'Each run sends one short request per supported text, embedding or rerank model, even without a configured price. Providers may charge for these requests.'
                    )}
                  </FormDescription>
                </SettingsSwitchContent>
                <FormControl>
                  <Switch
                    checked={field.value}
                    onCheckedChange={(checked) => {
                      if (!checked && !validInterval) {
                        form.resetField(
                          'perf_metrics_setting.model_test_interval'
                        )
                      }
                      field.onChange(checked)
                    }}
                    disabled={!perfMetricsEnabled && !field.value}
                  />
                </FormControl>
              </SettingsSwitchItem>
            )}
          />
          <FormField
            control={form.control}
            name='perf_metrics_setting.model_test_interval'
            render={({ field }) => (
              <SettingsFieldRow
                label={t('Model test interval (minutes)')}
                description={
                  validInterval
                    ? t(
                        'The interval starts after each run. Estimated daily requests per model — up to {{number}}.',
                        {
                          number: formatNumber(
                            Math.ceil(1440 / interval),
                            locale
                          ),
                        }
                      )
                    : ''
                }
              >
                <Input
                  type='number'
                  min={5}
                  max={1440}
                  step={1}
                  {...safeNumberFieldProps(field)}
                  disabled={!perfMetricsEnabled}
                />
              </SettingsFieldRow>
            )}
          />
        </SettingsForm>
      </Form>
    </SettingsSection>
  )
}
