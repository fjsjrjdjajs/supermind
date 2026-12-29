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
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import * as z from 'zod'

import { FieldGroup } from '@/components/ui/field'
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'

import {
  SettingsForm,
  SettingsFormGrid,
  SettingsSwitchContent,
  SettingsSwitchItem,
} from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useSettingsForm } from '../hooks/use-settings-form'
import { useUpdateOption } from '../hooks/use-update-option'

// The server stores ports as strings so ranges such as "8000-9000" survive.
const PORT_ENTRY = /^(\d{1,5})(?:-(\d{1,5}))?$/

const isValidPortList = (value: string) =>
  parsePorts(value).every((entry) => {
    const match = PORT_ENTRY.exec(entry)
    if (!match) return false
    const start = Number(match[1])
    const end = match[2] === undefined ? start : Number(match[2])
    return start >= 1 && end <= 65535 && start <= end
  })

const ssrfSchema = z.object({
  fetch_setting: z.object({
    enable_ssrf_protection: z.boolean(),
    allow_private_ip: z.boolean(),
    domain_filter_mode: z.boolean(),
    ip_filter_mode: z.boolean(),
    domain_list: z.string(),
    ip_list: z.string(),
    allowed_ports: z.string().refine(isValidPortList, {
      message:
        'Enter ports or ranges from 1 to 65535, such as 80,443,8000-9000',
    }),
    apply_ip_filter_for_domain: z.boolean(),
  }),
})

type SSRFFormValues = z.output<typeof ssrfSchema>
type SSRFFormInput = z.input<typeof ssrfSchema>

type SSRFSectionProps = {
  defaultValues: {
    'fetch_setting.enable_ssrf_protection': boolean
    'fetch_setting.allow_private_ip': boolean
    'fetch_setting.domain_filter_mode': boolean
    'fetch_setting.ip_filter_mode': boolean
    'fetch_setting.domain_list': string[]
    'fetch_setting.ip_list': string[]
    // Values saved by older versions may be numbers.
    'fetch_setting.allowed_ports': Array<string | number>
    'fetch_setting.apply_ip_filter_for_domain': boolean
  }
}

const splitLines = (value: string) =>
  value
    .split('\n')
    .map((entry) => entry.trim())
    .filter(Boolean)

function parsePorts(value: string): string[] {
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
}

const buildFormDefaults = (
  defaults: SSRFSectionProps['defaultValues']
): SSRFFormInput => ({
  fetch_setting: {
    enable_ssrf_protection: defaults['fetch_setting.enable_ssrf_protection'],
    allow_private_ip: defaults['fetch_setting.allow_private_ip'],
    domain_filter_mode: defaults['fetch_setting.domain_filter_mode'],
    ip_filter_mode: defaults['fetch_setting.ip_filter_mode'],
    domain_list: defaults['fetch_setting.domain_list'].join('\n'),
    ip_list: defaults['fetch_setting.ip_list'].join('\n'),
    allowed_ports: defaults['fetch_setting.allowed_ports'].join(','),
    apply_ip_filter_for_domain:
      defaults['fetch_setting.apply_ip_filter_for_domain'],
  },
})

function ssrfOptionValue(key: string, value: unknown) {
  switch (key) {
    case 'fetch_setting.domain_list':
    case 'fetch_setting.ip_list':
      return JSON.stringify(splitLines(String(value)))
    case 'fetch_setting.allowed_ports':
      return JSON.stringify(parsePorts(String(value)))
    default:
      return Boolean(value)
  }
}

export function SSRFSection({ defaultValues }: SSRFSectionProps) {
  const { t } = useTranslation()
  const updateOption = useUpdateOption()
  const formDefaults = useMemo(
    () => buildFormDefaults(defaultValues),
    [defaultValues]
  )

  const { form, handleSubmit, isSubmitting } = useSettingsForm<
    SSRFFormInput,
    SSRFFormValues
  >({
    resolver: zodResolver(ssrfSchema),
    defaultValues: formDefaults,
    compareValues: (left, right, key) =>
      ssrfOptionValue(key, left) === ssrfOptionValue(key, right),
    onSubmit: (_data, changed, onSaved) =>
      updateOption.saveOptions(
        Object.entries(changed).map(([key, value]) => ({
          key,
          value: ssrfOptionValue(key, value),
        })),
        onSaved
      ),
  })

  const filters = [
    {
      label: t('Domains'),
      modeName: 'fetch_setting.domain_filter_mode',
      modeLabel: t('Domain Filter Mode'),
      listName: 'fetch_setting.domain_list',
      listLabel: form.watch('fetch_setting.domain_filter_mode')
        ? t('Allowed domains')
        : t('Blocked domains'),
      allowHint: t('Only domains on this list are allowed.'),
      blockHint: t('Domains on this list are blocked.'),
      placeholder: 'example.com\nexample.org',
      description: t('One domain per line'),
    },
    {
      label: t('IP addresses'),
      modeName: 'fetch_setting.ip_filter_mode',
      modeLabel: t('IP Filter Mode'),
      listName: 'fetch_setting.ip_list',
      listLabel: form.watch('fetch_setting.ip_filter_mode')
        ? t('Allowed IP addresses')
        : t('Blocked IP addresses'),
      allowHint: t('Only IP addresses on this list are allowed.'),
      blockHint: t('IP addresses on this list are blocked.'),
      placeholder: '192.168.1.1\n10.0.0.0/8',
      description: t('One IP or CIDR range per line'),
    },
  ] as const
  const modes = [
    { value: 'false', label: t('Blacklist') },
    { value: 'true', label: t('Whitelist') },
  ]

  return (
    <SettingsSection title={t('SSRF Protection')}>
      <Form {...form}>
        <SettingsForm onSubmit={handleSubmit}>
          <SettingsPageFormActions
            onSave={handleSubmit}
            isSaving={isSubmitting}
          />
          <FormField
            control={form.control}
            name='fetch_setting.enable_ssrf_protection'
            render={({ field }) => (
              <SettingsSwitchItem>
                <SettingsSwitchContent>
                  <FormLabel>{t('Enable SSRF Protection')}</FormLabel>
                  <FormDescription>
                    {t('Prevent server-side request forgery attacks')}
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
            name='fetch_setting.allow_private_ip'
            render={({ field }) => (
              <SettingsSwitchItem>
                <SettingsSwitchContent>
                  <FormLabel>{t('Allow Private IPs')}</FormLabel>
                  <FormDescription>
                    {t(
                      'Allow requests to private IP ranges (10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16)'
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

          <SettingsFormGrid>
            {filters.map((filter) => (
              <FieldGroup
                key={filter.modeName}
                role='group'
                aria-label={filter.label}
                className='grid min-w-0 gap-4 @3xl/settings:row-span-2 @3xl/settings:grid-rows-subgrid'
              >
                <FormField
                  control={form.control}
                  name={filter.modeName}
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{filter.modeLabel}</FormLabel>
                      <Select
                        items={modes}
                        onValueChange={(value) =>
                          field.onChange(value === 'true')
                        }
                        value={field.value ? 'true' : 'false'}
                      >
                        <FormControl>
                          <SelectTrigger className='w-full'>
                            <SelectValue />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          <SelectGroup>
                            {modes.map((mode) => (
                              <SelectItem key={mode.value} value={mode.value}>
                                {mode.label}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                      <FormDescription>
                        {field.value ? filter.allowHint : filter.blockHint}
                      </FormDescription>
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name={filter.listName}
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{filter.listLabel}</FormLabel>
                      <FormControl>
                        <Textarea
                          placeholder={filter.placeholder}
                          spellCheck={false}
                          rows={4}
                          {...field}
                        />
                      </FormControl>
                      <FormDescription>{filter.description}</FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </FieldGroup>
            ))}
          </SettingsFormGrid>

          <FormField
            control={form.control}
            name='fetch_setting.allowed_ports'
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('Allowed Ports')}</FormLabel>
                <FormControl>
                  <Textarea
                    placeholder={t('80,443,8080')}
                    rows={1}
                    wrap='soft'
                    spellCheck={false}
                    className='min-h-8 leading-5 wrap-anywhere'
                    {...field}
                  />
                </FormControl>
                <FormDescription>
                  {t(
                    'Comma-separated list of allowed ports (empty = all ports)'
                  )}
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name='fetch_setting.apply_ip_filter_for_domain'
            render={({ field }) => (
              <SettingsSwitchItem>
                <SettingsSwitchContent>
                  <FormLabel>
                    {t('Apply IP Filter to Resolved Domains')}
                  </FormLabel>
                  <FormDescription>
                    {t(
                      'Check resolved IPs against IP filters even when accessing by domain'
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
        </SettingsForm>
      </Form>
    </SettingsSection>
  )
}
