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
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormLabel,
} from '@/components/ui/form'
import { Switch } from '@/components/ui/switch'
import {
  SIDEBAR_MODULES_DEFAULT,
  type SidebarModulesAdminConfig,
} from '@/lib/sidebar-modules'

import {
  SettingsControlChildren,
  SettingsForm,
  SettingsSwitchContent,
  SettingsControlGroup,
  SettingsSwitchItem,
} from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useResetForm } from '../hooks/use-reset-form'
import { useUpdateOption } from '../hooks/use-update-option'

type SidebarModulesSectionProps = {
  config: SidebarModulesAdminConfig
}

type SidebarFormValues = SidebarModulesAdminConfig

export function SidebarModulesSection({ config }: SidebarModulesSectionProps) {
  const { t } = useTranslation()
  const updateOption = useUpdateOption()

  const sectionMeta: Record<string, { title: string; description: string }> = {
    chat: {
      title: t('Chat'),
      description: t('Experiment with prompts and models in real time.'),
    },
    // The console section holds the entries of two sidebar groups.
    console: {
      title: t('General and Activity'),
      description: t(
        'Model catalog, API keys, analytics and logs. Task and drawing logs share one menu entry.'
      ),
    },
    personal: {
      title: t('Personal'),
      description: t('Wallet management and personal preferences.'),
    },
    admin: {
      title: t('Admin'),
      description: t('Global configuration and administrative tools.'),
    },
  }

  const moduleMeta: Record<
    string,
    Record<string, { title: string; description: string }>
  > = {
    chat: {},
    console: {
      pricing: {
        title: t('Models'),
        description: t('Model catalog and prices for signed-in users.'),
      },
      rankings: {
        title: t('Rankings'),
        description: t('Most-used models and fastest-growing vendors.'),
      },
      // One switch for the overview and the analytics it links to.
      detail: {
        title: t('Overview and Analytics'),
        description: t('Aggregated usage metrics and trend charts.'),
      },
      token: {
        title: t('API Keys'),
        description: t('Create, revoke, and audit API tokens.'),
      },
      log: {
        title: t('Usage Logs'),
        description: t('Detailed request logs for investigations.'),
      },
      audit: {
        title: t('Audit Logs'),
        description: t('Login, security and access records'),
      },
      midjourney: {
        title: t('Drawing Logs'),
        description: t('Midjourney image tasks submitted through MjProxy.'),
      },
      task: {
        title: t('Task Logs'),
        description: t('Asynchronous video, music and plugin tasks.'),
      },
    },
    personal: {
      topup: {
        title: t('Wallet'),
        description: t('Top up balance and view billing history.'),
      },
      personal: {
        title: t('Profile'),
        description: t('Personal settings and profile management.'),
      },
      security: {
        title: t('Security'),
        description: t('Manage your security settings and account access'),
      },
    },
    admin: {
      channel: {
        title: t('Channels'),
        description: t('Configure upstream providers and routing.'),
      },
      models: {
        title: t('Model metadata'),
        description: t('Manage catalog visibility and pricing.'),
      },
      redemption: {
        title: t('Redemption Codes'),
        description: t('Create and review invite or credit codes.'),
      },
      user: {
        title: t('Users'),
        description: t('Administer user accounts and roles.'),
      },
      subscription: {
        title: t('Subscriptions'),
        description: t('Manage subscription plans and pricing.'),
      },
      system_info: {
        title: t('System Info'),
        description: t('Server status and resource usage.'),
      },
      task_plugins: {
        title: t('Plugins'),
        description: t('Manage plugins and their versions.'),
      },
      request_processing: {
        title: t('Request processing'),
        description: t('Configure and test request processing rules.'),
      },
      setting: {
        title: t('System Settings'),
        description: t('Advanced platform configuration.'),
      },
    },
  }
  const form = useForm<SidebarFormValues>({
    defaultValues: config,
  })

  const { isSubmitting, defaultValues } = form.formState
  useResetForm(form, isSubmitting ? undefined : config)

  const onSubmit = async (values: SidebarFormValues) => {
    const serialized = JSON.stringify(values)
    if (serialized === JSON.stringify(defaultValues)) {
      await updateOption.saveOptions([])
      return
    }
    await updateOption.saveOptions([
      { key: 'SidebarModulesAdmin', value: serialized },
    ])
    const current = form.getValues()
    form.reset(values)
    if (JSON.stringify(current) !== serialized) {
      form.reset(current, { keepDefaultValues: true })
    }
  }

  const resetToDefault = () => {
    const reset = { ...config }
    for (const [section, defaults] of Object.entries(SIDEBAR_MODULES_DEFAULT)) {
      reset[section] = { ...config[section], ...defaults }
    }
    form.reset(reset, { keepDefaultValues: true })
  }

  const playground = form.watch('chat.playground')

  return (
    <SettingsSection title={t('Sidebar modules')}>
      <Form {...form}>
        <SettingsForm onSubmit={form.handleSubmit(onSubmit)}>
          <SettingsPageFormActions
            onSave={form.handleSubmit(onSubmit)}
            onReset={resetToDefault}
            isSaving={updateOption.isPending || isSubmitting}
            resetLabel='Reset to default'
          />
          {Object.entries(sectionMeta).map(([sectionKey, sectionInfo]) => {
            const modules = Object.entries(moduleMeta[sectionKey])
            const isChat = sectionKey === 'chat'
            const enabled = form.watch(`${sectionKey}.enabled`)

            return (
              <SettingsControlGroup
                key={sectionKey}
                className='rounded-none border-0 bg-transparent p-0 not-first:border-t not-first:pt-4'
              >
                <FormField
                  control={form.control}
                  name={`${sectionKey}.enabled`}
                  render={({ field }) => (
                    <SettingsSwitchItem>
                      <SettingsSwitchContent>
                        <FormLabel>{sectionInfo.title}</FormLabel>
                        <FormDescription>
                          {sectionInfo.description}
                        </FormDescription>
                      </SettingsSwitchContent>
                      <FormControl>
                        <Switch
                          checked={
                            Boolean(field.value) && (!isChat || playground)
                          }
                          onCheckedChange={(checked) => {
                            if (isChat) {
                              form.setValue('chat.playground', checked, {
                                shouldDirty: true,
                              })
                            }
                            field.onChange(checked)
                          }}
                        />
                      </FormControl>
                    </SettingsSwitchItem>
                  )}
                />

                {modules.length > 0 && (
                  <SettingsControlChildren className='grid gap-x-8 gap-y-3 @min-[38rem]/settings:grid-cols-2'>
                    {modules.map(([moduleKey, moduleInfo]) => (
                      <FormField
                        key={`${sectionKey}.${moduleKey}`}
                        control={form.control}
                        name={`${sectionKey}.${moduleKey}`}
                        render={({ field }) => (
                          <SettingsSwitchItem>
                            <SettingsSwitchContent className='self-start'>
                              <FormLabel>{moduleInfo.title}</FormLabel>
                              <FormDescription>
                                {moduleInfo.description}
                              </FormDescription>
                            </SettingsSwitchContent>
                            <FormControl>
                              <Switch
                                checked={Boolean(field.value)}
                                onCheckedChange={field.onChange}
                                disabled={!enabled}
                              />
                            </FormControl>
                          </SettingsSwitchItem>
                        )}
                      />
                    ))}
                  </SettingsControlChildren>
                )}
              </SettingsControlGroup>
            )
          })}
        </SettingsForm>
      </Form>
    </SettingsSection>
  )
}
