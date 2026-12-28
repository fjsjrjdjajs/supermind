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
import {
  CircleNotchIcon,
  EnvelopeIcon,
  WebhooksLogoIcon,
} from '@phosphor-icons/react'
import { useState, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ErrorState } from '@/components/error-state'
import { PasswordInput } from '@/components/password-input'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import {
  SettingsControlChildren,
  SettingsControlGroup,
  SettingsSwitchField,
} from '@/features/system-settings/components/settings-form-layout'
import { getCurrencyDisplay, getCurrencyLabel } from '@/lib/currency'
import {
  formatQuota,
  parseQuotaFromDollars,
  quotaUnitsToDollars,
} from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { ROLE } from '@/lib/roles'
import { createServerError } from '@/lib/server-error-message'

import { updateUserSettings } from '../../api'
import { NOTIFICATION_METHODS } from '../../constants'
import { normalizeUserSettings } from '../../lib/user-settings'
import type { UserProfile, NotifyType } from '../../types'

const NOTIFICATION_ICONS: Record<NotifyType, typeof EnvelopeIcon> = {
  email: EnvelopeIcon,
  webhook: WebhooksLogoIcon,
}

// ============================================================================
// Settings Tab Component
// ============================================================================

interface NotificationTabProps {
  profile: UserProfile | null
  onUpdate: () => void | Promise<void>
  emailDeliveryConfigured?: boolean
  /** Whether the site sends low balance reminders at all */
  quotaRemindEnabled: boolean
  /** The site default reminder threshold, in quota units */
  quotaRemindThreshold: number
}

export function NotificationTab(props: NotificationTabProps) {
  const { t } = useTranslation()
  if (!props.profile) {
    return (
      <ErrorState
        title={t('Failed to load profile')}
        onRetry={props.onUpdate}
      />
    )
  }
  return (
    <NotificationForm
      key={props.profile.id}
      {...props}
      profile={props.profile}
    />
  )
}

function notificationFormValues(profile: UserProfile) {
  const settings = normalizeUserSettings(profile.setting)
  return {
    ...settings,
    quota_warning_threshold: settings.quota_warning_threshold
      ? String(quotaUnitsToDollars(settings.quota_warning_threshold))
      : '',
  }
}

type SettingsDraft = Partial<ReturnType<typeof notificationFormValues>>

function NotificationForm({
  profile,
  onUpdate,
  emailDeliveryConfigured,
  quotaRemindEnabled,
  quotaRemindThreshold,
}: NotificationTabProps & { profile: UserProfile }) {
  const { t } = useTranslation()
  const role = profile.role
  const isAdmin = role >= ROLE.ADMIN
  const [draft, setDraft] = useState<SettingsDraft>({})
  const [submitted, setSubmitted] = useState<SettingsDraft | null>(null)
  const [saved, setSaved] = useState(() => ({
    profile,
    values: notificationFormValues(profile),
  }))
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const deliveryEdited = [
    'notify_type',
    'notification_email',
    'webhook_url',
    'webhook_secret',
  ].some(
    (field) => field in draft || (submitted !== null && field in submitted)
  )
  // A refresh may update independent switches, but must not attach an
  // unsaved secret to a different destination.
  const expectedDelivery = deliveryEdited
    ? {
        notify_type: saved.values.notify_type,
        notification_email: saved.values.notification_email,
        webhook_url: saved.values.webhook_url,
        webhook_secret: saved.values.webhook_secret,
      }
    : undefined
  if (saved.profile !== profile) {
    setSaved({
      profile,
      values: { ...notificationFormValues(profile), ...expectedDelivery },
    })
  }
  const base = { ...saved.values, ...submitted }
  const settings = { ...base, ...draft }
  const loading = submitted !== null

  function updateField<K extends keyof SettingsDraft>(
    field: K,
    value: SettingsDraft[K]
  ) {
    setDraft((previous) => {
      const next = { ...previous, [field]: value }
      if (!loading && value === base[field]) delete next[field]
      return next
    })
  }

  const handleSave = async () => {
    const { quota_warning_threshold, ...otherFields } = draft
    const threshold =
      quota_warning_threshold === undefined
        ? {}
        : {
            quota_warning_threshold: parseQuotaFromDollars(
              Number(quota_warning_threshold)
            ),
          }
    setSubmitted(draft)
    setDraft({})
    try {
      const response = await updateUserSettings(
        {
          ...otherFields,
          ...threshold,
        },
        profile.id,
        expectedDelivery
      )
      if (!response.success) throw createServerError(response)
    } catch (error) {
      if (!mounted.current) return
      setDraft((latest) => ({ ...draft, ...latest }))
      setSubmitted(null)
      handleServerError(error, t('Failed to update settings'))
      return
    }

    if (!mounted.current) return
    setSaved((previous) => {
      const values = { ...previous.values, ...draft }
      if (values.notify_type === 'email') {
        values.notification_email = values.notification_email.trim()
        values.webhook_url = ''
        values.webhook_secret = ''
      } else {
        values.notification_email = ''
      }
      return { ...previous, values }
    })
    toast.success(t('Settings updated successfully'))
    try {
      await onUpdate()
    } catch (error) {
      handleServerError(error, t('Failed to load profile'))
    } finally {
      setSubmitted(null)
    }
  }

  const notifyType = settings.notify_type
  // Switches the user never chose: reminders stay on, and root alone gets
  // channel notifications.
  const quotaWarningEnabled = settings.quota_warning_enabled ?? true
  const channelNotifyEnabled =
    settings.channel_notify_enabled ?? role >= ROLE.SUPER_ADMIN
  const tokensOnly = getCurrencyDisplay().meta.kind === 'tokens'

  return (
    <div className='@container/notifications space-y-4'>
      {!quotaRemindEnabled && !isAdmin && (
        <p className='text-muted-foreground text-sm'>
          {t('No notifications are available to you right now')}
        </p>
      )}

      {(quotaRemindEnabled || isAdmin) && (
        <div className='grid grid-cols-1 items-start gap-4 @3xl/notifications:grid-cols-[2fr_3fr] @3xl/notifications:gap-6'>
          <div className='min-w-0 space-y-4'>
            {/* Notification Type */}
            <div className='space-y-2.5'>
              <Label className='font-semibold'>
                {t('Notification Method')}
              </Label>
              <ToggleGroup
                value={[notifyType]}
                onValueChange={(value) => {
                  const nextValue = value.find((item) => item !== notifyType)
                  if (nextValue) {
                    updateField('notify_type', nextValue as NotifyType)
                  }
                }}
                aria-label={t('Notification Method')}
                variant='outline'
                spacing={0}
                className='grid w-full grid-cols-2 items-stretch'
              >
                {NOTIFICATION_METHODS.map((method) => {
                  const Icon = NOTIFICATION_ICONS[method.value]
                  return (
                    <ToggleGroupItem
                      key={method.value}
                      value={method.value}
                      className='aria-pressed:border-brand/40 aria-pressed:bg-brand-subtle aria-pressed:text-signal h-auto min-h-9 w-full min-w-0 gap-1.5 py-1 whitespace-normal @max-sm/notifications:flex-col @max-sm/notifications:py-2'
                    >
                      <Icon className='size-4' />
                      <span className='text-ui min-w-0 font-medium'>
                        {t(method.label)}
                      </span>
                    </ToggleGroupItem>
                  )
                })}
              </ToggleGroup>
            </div>

            {/* Email Settings */}
            {notifyType === 'email' && (
              <div className='space-y-1.5'>
                <Label htmlFor='notifyEmail'>{t('Notification Email')}</Label>
                <Input
                  id='notifyEmail'
                  placeholder={t('name@example.com')}
                  type='email'
                  className='h-9'
                  value={settings.notification_email}
                  onChange={(e) =>
                    updateField('notification_email', e.target.value)
                  }
                  aria-describedby='notifyEmail-hint'
                />
                <p
                  id='notifyEmail-hint'
                  className='text-muted-foreground text-xs'
                >
                  {emailDeliveryConfigured === false
                    ? t(
                        'Email delivery is not configured on this server. Select Webhook to receive notifications.'
                      )
                    : t('Leave empty to use account email')}
                </p>
              </div>
            )}

            {/* Webhook Settings */}
            {notifyType === 'webhook' && (
              <>
                <div className='space-y-1.5'>
                  <Label htmlFor='webhookUrl'>{t('Webhook URL')}</Label>
                  <Input
                    id='webhookUrl'
                    type='url'
                    className='h-9'
                    value={settings.webhook_url}
                    onChange={(e) => updateField('webhook_url', e.target.value)}
                    placeholder={t('https://example.com/webhook')}
                  />
                </div>
                <div className='space-y-1.5'>
                  <Label htmlFor='webhookSecret'>{t('Webhook Secret')}</Label>
                  <PasswordInput
                    id='webhookSecret'
                    value={settings.webhook_secret}
                    onChange={(e) =>
                      updateField('webhook_secret', e.target.value)
                    }
                    placeholder={t('Enter secret key')}
                  />
                </div>
              </>
            )}
          </div>
          {/* Notifications to receive */}
          <div className='min-w-0 space-y-2.5 @3xl/notifications:border-s @3xl/notifications:ps-6'>
            <h4 className='text-ui font-semibold'>
              {t('Notifications to receive')}
            </h4>
            <SettingsControlGroup className='space-y-0 rounded-none border-0 bg-transparent p-0 [&_p]:max-w-none'>
              {quotaRemindEnabled && (
                <>
                  <SettingsSwitchField
                    controlId='quotaWarningEnabled'
                    label={t('Low balance reminder')}
                    description={t(
                      'Remind me once when my balance drops below the threshold'
                    )}
                    checked={quotaWarningEnabled}
                    onCheckedChange={(checked) =>
                      updateField('quota_warning_enabled', checked)
                    }
                  />
                  {quotaWarningEnabled && (
                    <SettingsControlChildren className='mx-0 mb-3 grid items-center gap-x-3 gap-y-1 border-0 pl-0 @3xl/notifications:grid-cols-[1fr_minmax(6rem,9rem)] @3xl/notifications:[&>p]:col-span-full'>
                      <Label htmlFor='threshold'>
                        {t('Reminder threshold')} ({getCurrencyLabel()})
                      </Label>
                      <Input
                        id='threshold'
                        type='number'
                        className='h-9'
                        min={0}
                        step={tokensOnly ? 1 : 0.000001}
                        value={settings.quota_warning_threshold}
                        onChange={(e) =>
                          updateField('quota_warning_threshold', e.target.value)
                        }
                        placeholder={String(
                          quotaUnitsToDollars(quotaRemindThreshold)
                        )}
                      />
                      <p className='text-muted-foreground text-xs'>
                        {t('Leave empty to use the site default ({{amount}})', {
                          amount: formatQuota(quotaRemindThreshold),
                        })}
                      </p>
                    </SettingsControlChildren>
                  )}
                </>
              )}
              {isAdmin && (
                <>
                  <SettingsSwitchField
                    className='border-t py-3 first:border-t-0'
                    controlId='channelNotify'
                    label={t('Channel notifications')}
                    description={t(
                      'When a channel is disabled or re-enabled automatically, or a test of all channels finishes'
                    )}
                    checked={channelNotifyEnabled}
                    onCheckedChange={(checked) =>
                      updateField('channel_notify_enabled', checked)
                    }
                  />
                  <SettingsSwitchField
                    className='border-t pt-3 pb-0'
                    controlId='upstreamModelUpdateNotify'
                    label={t('Upstream Model Updates')}
                    description={t(
                      'Only available for admins. When enabled, you will receive a summary notification via your selected method when the scheduled model check detects upstream model changes or check failures.'
                    )}
                    checked={settings.upstream_model_update_notify_enabled}
                    onCheckedChange={(checked) =>
                      updateField(
                        'upstream_model_update_notify_enabled',
                        checked
                      )
                    }
                  />
                </>
              )}
            </SettingsControlGroup>
          </div>
        </div>
      )}

      {/* Save Button */}
      <div className='flex justify-end border-t pt-3'>
        <Button onClick={handleSave} disabled={loading}>
          {loading && <CircleNotchIcon className='mr-2 size-4 animate-spin' />}
          {loading ? t('Saving...') : t('Save Settings')}
        </Button>
      </div>
    </div>
  )
}
