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
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { CanceledError } from 'axios'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { updateUserSettings } from '../api'
import { NotificationTab } from '../components/tabs/notification-tab'
import { useProfile } from '../hooks'
import type { UserProfile } from '../types'

const profile: UserProfile = {
  id: 1,
  username: 'alice',
  display_name: 'Alice',
  role: 1,
  group: 'default',
  quota: 1000000,
  used_quota: 0,
  request_count: 0,
  status: 1,
  aff_count: 0,
  aff_quota: 0,
  aff_history_quota: 0,
  created_time: 0,
}
const settings = {
  notify_type: 'webhook',
  quota_warning_threshold: 1200,
  notification_email: '',
  webhook_url: 'https://example.com/notify',
  webhook_secret: 'webhook-secret',
  upstream_model_update_notify_enabled: true,
}

afterEach(() => vi.restoreAllMocks())

/** The body a PUT sends over the wire: undefined fields are left out. */
function sentBody(put: { mock: { calls: unknown[][] } }): unknown {
  // oxlint-disable-next-line unicorn/prefer-structured-clone -- structuredClone keeps undefined fields
  return JSON.parse(JSON.stringify(put.mock.calls[0][1]))
}

describe('user settings saves across profile and security', () => {
  it('saving one setting sends the latest complete notification settings', async () => {
    const get = vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        data: { ...profile, setting: JSON.stringify(settings) },
      },
    })
    const put = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true } })
    await updateUserSettings({ upstream_model_update_notify_enabled: false })
    expect(get).toHaveBeenCalledWith('/api/user/self')
    expect(put).toHaveBeenCalledWith('/api/user/setting', {
      ...settings,
      upstream_model_update_notify_enabled: false,
      changed_fields: ['upstream_model_update_notify_enabled'],
    })
  })

  it('saving a setting for a user with no settings supplies the defaults and leaves unchosen switches unset', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: { ...profile, role: ROLE.SUPER_ADMIN } },
    })
    const put = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true } })
    await updateUserSettings({ upstream_model_update_notify_enabled: true })
    expect(put.mock.calls[0][0]).toBe('/api/user/setting')
    expect(sentBody(put)).toEqual({
      notify_type: 'email',
      quota_warning_threshold: 0,
      notification_email: '',
      webhook_url: '',
      webhook_secret: '',
      upstream_model_update_notify_enabled: true,
      changed_fields: ['upstream_model_update_notify_enabled'],
    })
  })

  it('alternating saves retains the latest values from each page', async () => {
    let saved = { ...settings }
    vi.spyOn(api, 'get').mockImplementation(async () => ({
      data: {
        success: true,
        data: { ...profile, setting: JSON.stringify(saved) },
      },
    }))
    vi.spyOn(api, 'put').mockImplementation(async (_url, body) => {
      const { changed_fields, ...next } = body as typeof settings & {
        changed_fields: string[]
      }
      expect(changed_fields).toHaveLength(1)
      saved = next
      return { data: { success: true } }
    })
    await updateUserSettings({ upstream_model_update_notify_enabled: false })
    await updateUserSettings({ quota_warning_threshold: 2500 })
    await updateUserSettings({ upstream_model_update_notify_enabled: true })
    expect(saved).toEqual({
      ...settings,
      quota_warning_threshold: 2500,
    })
  })

  it('a rejected profile read prevents the settings write', async () => {
    vi.spyOn(api, 'get').mockRejectedValue(new Error('offline'))
    const put = vi.spyOn(api, 'put')
    await expect(
      updateUserSettings({ upstream_model_update_notify_enabled: false })
    ).rejects.toThrow('offline')
    expect(put).not.toHaveBeenCalled()
  })

  it('an unsuccessful profile response prevents the settings write', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: false, message: 'Unavailable' },
    })
    const put = vi.spyOn(api, 'put')
    expect(
      await updateUserSettings({ upstream_model_update_notify_enabled: false })
    ).toEqual({
      success: false,
      message: 'Unavailable',
    })
    expect(put).not.toHaveBeenCalled()
  })

  it('an unsuccessful settings write is returned to the caller', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: profile },
    })
    vi.spyOn(api, 'put').mockResolvedValue({
      data: { success: false, message: 'Save failed' },
    })
    expect(
      await updateUserSettings({ upstream_model_update_notify_enabled: true })
    ).toEqual({
      success: false,
      message: 'Save failed',
    })
  })

  it('keeps the original webhook pair together when the destination changes in another tab', async () => {
    const remote = { ...settings, webhook_url: 'https://other.invalid/new' }
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        data: { ...profile, setting: JSON.stringify(remote) },
      },
    })
    const put = vi.spyOn(api, 'put').mockRejectedValue({
      response: {
        status: 409,
        data: { success: false, message: 'Destination changed' },
      },
    })
    const onUpdate = vi.fn()
    const tab = (value: typeof settings) => (
      <NotificationTab
        profile={{ ...profile, setting: JSON.stringify(value) }}
        onUpdate={onUpdate}
        quotaRemindEnabled
        quotaRemindThreshold={1000}
      />
    )
    const view = render(tab(settings))
    fireEvent.change(screen.getByLabelText('Webhook Secret'), {
      target: { value: 'draft' },
    })
    view.rerender(tab(remote))
    expect(screen.getByLabelText('Webhook URL')).toHaveValue(
      settings.webhook_url
    )
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(put).toHaveBeenCalledOnce())
    expect(sentBody(put)).toMatchObject({
      expected_delivery: {
        notify_type: 'webhook',
        webhook_url: settings.webhook_url,
        webhook_secret: settings.webhook_secret,
      },
      webhook_url: settings.webhook_url,
      webhook_secret: 'draft',
      changed_fields: ['webhook_secret'],
    })
    expect(screen.getByLabelText('Webhook Secret')).toHaveValue('draft')
    expect(onUpdate).not.toHaveBeenCalled()
  })

  it('saving a stale notification form keeps the notification edits', async () => {
    const onUpdate = vi.fn()
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        data: {
          ...profile,
          setting: JSON.stringify(settings),
        },
      },
    })
    const put = vi
      .spyOn(api, 'put')
      .mockResolvedValue({ data: { success: true } })
    render(
      <NotificationTab
        profile={{ ...profile, setting: JSON.stringify(settings) }}
        onUpdate={onUpdate}
        quotaRemindEnabled
        quotaRemindThreshold={1000}
      />
    )
    fireEvent.change(
      screen.getByRole('spinbutton', { name: 'Reminder threshold (USD)' }),
      { target: { value: '0.0054' } }
    )
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onUpdate).toHaveBeenCalled())
    expect(put).toHaveBeenCalledWith('/api/user/setting', {
      ...settings,
      quota_warning_threshold: 2700,
      changed_fields: ['quota_warning_threshold'],
    })
  })
})

function LoadedNotifications() {
  const { loading, profile: current, refreshProfile } = useProfile()
  return loading ? null : (
    <NotificationTab
      profile={current}
      onUpdate={refreshProfile}
      quotaRemindEnabled
      quotaRemindThreshold={1000}
    />
  )
}

describe('notifications a user receives', () => {
  it('explains unavailable email without changing the saved method or the draft', () => {
    const props = {
      profile,
      onUpdate: vi.fn(),
      quotaRemindEnabled: true,
      quotaRemindThreshold: 1000,
    }
    const put = vi.spyOn(api, 'put')
    const view = render(<NotificationTab {...props} />)
    const email = screen.getByLabelText('Notification Email')
    expect(email).toHaveAccessibleDescription(
      'Leave empty to use account email'
    )
    fireEvent.change(email, { target: { value: 'notice@example.invalid' } })

    view.rerender(
      <NotificationTab {...props} emailDeliveryConfigured={false} />
    )
    expect(email).toHaveAccessibleDescription(
      /Email delivery is not configured.*Webhook/
    )
    fireEvent.click(screen.getByText('Webhook'))
    expect(screen.getByLabelText('Webhook URL')).toBeVisible()
    expect(screen.queryByText(/Email delivery is not configured/)).toBeNull()
    fireEvent.click(screen.getByText('Email'))
    expect(screen.getByLabelText('Notification Email')).toHaveValue(
      'notice@example.invalid'
    )

    view.rerender(<NotificationTab {...props} emailDeliveryConfigured />)
    expect(
      screen.getByLabelText('Notification Email')
    ).toHaveAccessibleDescription('Leave empty to use account email')
    expect(put).not.toHaveBeenCalled()
  })

  it('lets the user retry a failed initial profile read before editing settings', async () => {
    const get = vi
      .spyOn(api, 'get')
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({
        data: {
          success: true,
          data: {
            ...profile,
            setting: JSON.stringify({
              notification_email: 'owner@example.invalid',
            }),
          },
        },
      })
    const put = vi.spyOn(api, 'put')
    render(<LoadedNotifications />)
    const retry = await screen.findByRole('button', { name: 'Retry' })
    expect(
      screen.queryByLabelText('Notification Email')
    ).not.toBeInTheDocument()
    fireEvent.click(retry)
    expect(await screen.findByLabelText('Notification Email')).toHaveValue(
      'owner@example.invalid'
    )
    expect(get).toHaveBeenCalledTimes(2)
    expect(put).not.toHaveBeenCalled()
  })

  it('does not send an old account draft when the account changes during the read before PUT', async () => {
    const original = useAuthStore.getState()
    try {
      original.auth.setUser(profile)
      let finishRead!: () => void
      vi.spyOn(api, 'get').mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishRead = () =>
              resolve({ data: { success: true, data: profile } })
          })
      )
      const put = vi
        .spyOn(api, 'put')
        .mockResolvedValue({ data: { success: true } })
      const onUpdate = renderNotificationTab(ROLE.USER, {
        notify_type: 'email',
      })
      fireEvent.change(screen.getByLabelText('Notification Email'), {
        target: { value: 'draft@example.invalid' },
      })
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
      await act(async () => {
        original.auth.setUser({ ...profile, id: 2 })
        finishRead()
      })
      expect(put).not.toHaveBeenCalled()
      expect(onUpdate).not.toHaveBeenCalled()
    } finally {
      useAuthStore.setState(original)
    }
  })

  it('cancels a save when the same account signs back in during the profile read', async () => {
    const original = useAuthStore.getState()
    try {
      original.auth.setUser(profile)
      vi.spyOn(api, 'get').mockResolvedValue({
        data: { success: true, data: profile },
      })
      const put = vi
        .spyOn(api, 'put')
        .mockResolvedValue({ data: { success: true } })
      const pending = updateUserSettings({
        notification_email: 'draft@example.invalid',
      })
      original.auth.reset()
      original.auth.setUser(profile)
      await expect(pending).rejects.toBeInstanceOf(CanceledError)
      expect(put).not.toHaveBeenCalled()
    } finally {
      useAuthStore.setState(original)
    }
  })

  it.each(['second@example.invalid', 'old@example.invalid'])(
    'keeps %s entered during a save and merges fresh settings into the next write',
    async (nextEmail) => {
      const initial = {
        ...settings,
        notify_type: 'email',
        notification_email: 'old@example.invalid',
        webhook_url: '',
        webhook_secret: '',
        channel_notify_enabled: false,
      }
      let remote = { ...initial, channel_notify_enabled: true }
      vi.spyOn(api, 'get').mockImplementation(async () => ({
        data: {
          success: true,
          data: { ...profile, setting: JSON.stringify(remote) },
        },
      }))
      const ok = { data: { success: true } }
      let finish!: () => void
      const put = vi
        .spyOn(api, 'put')
        .mockResolvedValue(ok)
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              finish = () => resolve(ok)
            })
        )
      const onUpdate = vi.fn()
      const tab = (setting: typeof initial, id = profile.id) => (
        <NotificationTab
          profile={{
            ...profile,
            role: ROLE.ADMIN,
            id,
            setting: JSON.stringify(setting),
          }}
          onUpdate={onUpdate}
          quotaRemindEnabled
          quotaRemindThreshold={1000}
        />
      )
      const view = render(tab(initial))
      const email = screen.getByLabelText('Notification Email')
      const threshold = screen.getByRole('spinbutton')
      const submit = () =>
        fireEvent.click(screen.getByRole('button', { name: 'Save' }))
      fireEvent.change(email, { target: { value: 'first@example.invalid' } })
      submit()
      await waitFor(() => expect(put).toHaveBeenCalledTimes(1))
      fireEvent.change(email, { target: { value: nextEmail } })
      fireEvent.change(threshold, { target: { value: '0.006' } })
      fireEvent.click(screen.getByText('Webhook'))
      finish()
      await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(1))
      remote = { ...remote, notification_email: 'first@example.invalid' }
      view.rerender(tab(remote))
      expect(screen.getByLabelText('Webhook URL')).toHaveValue('')
      expect(
        screen.getByRole('switch', { name: 'Channel notifications' })
      ).toBeChecked()
      expect(threshold).toHaveValue(0.006)
      fireEvent.click(screen.getByText('Email'))
      expect(screen.getByLabelText('Notification Email')).toHaveValue(nextEmail)
      expect(put.mock.calls[0][1]).toMatchObject(remote)
      remote = { ...remote, channel_notify_enabled: false }
      submit()
      await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(2))
      expect(put.mock.calls[1][1]).toMatchObject({
        ...remote,
        notification_email: nextEmail,
        quota_warning_threshold: 3000,
      })
      fireEvent.change(screen.getByLabelText('Notification Email'), {
        target: { value: 'draft@example.invalid' },
      })
      view.rerender(tab(initial, 2))
      expect(screen.getByLabelText('Notification Email')).toHaveValue(
        initial.notification_email
      )
    }
  )

  it.each(['email', 'webhook'])(
    'keeps deliberately restored %s fields while switching delivery methods',
    async (method) => {
      const byEmail = {
        notify_type: 'email',
        notification_email: 'owner@example.invalid',
        webhook_url: '',
        webhook_secret: '',
      }
      const byWebhook = {
        notify_type: 'webhook',
        notification_email: '',
        webhook_url: 'https://hooks.example.invalid/local',
        webhook_secret: 'test-value',
      }
      const email = method === 'email'
      const original = email ? byEmail : byWebhook
      let current = original
      vi.spyOn(api, 'get').mockImplementation(async () => ({
        data: {
          success: true,
          data: { ...profile, setting: JSON.stringify(current) },
        },
      }))
      let finish!: () => void
      const ok = { data: { success: true } }
      const put = vi
        .spyOn(api, 'put')
        .mockResolvedValue(ok)
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              finish = () => resolve(ok)
            })
        )
      render(<LoadedNotifications />)
      const save = () => screen.getByRole('button', { name: 'Save' })
      const change = (key: string, value: string) =>
        fireEvent.change(screen.getByLabelText(key), { target: { value } })
      fireEvent.click(await screen.findByText(email ? 'Webhook' : 'Email'))
      if (email) change('Webhook URL', byWebhook.webhook_url)
      else change('Notification Email', byEmail.notification_email)
      fireEvent.click(save())
      await waitFor(() => expect(put).toHaveBeenCalledOnce())
      fireEvent.click(screen.getByText(email ? 'Email' : 'Webhook'))
      if (email) {
        change('Notification Email', 'different@example.invalid')
        change('Notification Email', byEmail.notification_email)
      } else {
        change('Webhook URL', 'https://other.invalid/')
        change('Webhook URL', byWebhook.webhook_url)
        change('Webhook Secret', '')
        change('Webhook Secret', byWebhook.webhook_secret)
      }
      current = email ? byWebhook : byEmail
      finish()
      await screen.findByRole('button', { name: 'Save' })
      if (email) {
        expect(screen.getByLabelText('Notification Email')).toHaveValue(
          byEmail.notification_email
        )
      } else {
        expect(screen.getByLabelText('Webhook URL')).toHaveValue(
          byWebhook.webhook_url
        )
        expect(screen.getByLabelText('Webhook Secret')).toHaveValue(
          byWebhook.webhook_secret
        )
      }
      fireEvent.click(save())
      await waitFor(() => expect(put).toHaveBeenCalledTimes(2))
      expect(put.mock.calls[1][1]).toMatchObject(
        email
          ? {
              notify_type: 'email',
              notification_email: byEmail.notification_email,
            }
          : {
              notify_type: 'webhook',
              webhook_url: byWebhook.webhook_url,
              webhook_secret: byWebhook.webhook_secret,
            }
      )
    }
  )

  it('keeps an explicit email clear after a rejected switch to webhook', async () => {
    const initial = {
      notify_type: 'email',
      notification_email: 'previous@example.invalid',
    }
    const put = mockSave(ROLE.USER, initial)
    let reject!: () => void
    put.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          reject = () =>
            resolve({ data: { success: false, message: 'Save failed' } })
        })
    )
    const onUpdate = renderNotificationTab(ROLE.USER, initial)
    fireEvent.click(screen.getByText('Webhook'))
    fireEvent.change(screen.getByLabelText('Webhook URL'), {
      target: { value: 'https://hooks.example.invalid/failed' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(put).toHaveBeenCalledOnce())
    fireEvent.click(screen.getByText('Email'))
    fireEvent.change(screen.getByLabelText('Notification Email'), {
      target: { value: '' },
    })
    reject()
    await screen.findByRole('button', { name: 'Save' })
    expect(screen.getByLabelText('Notification Email')).toHaveValue('')
    await save(onUpdate)
    expect(put.mock.calls[1][1]).toMatchObject({
      notify_type: 'email',
      notification_email: '',
    })
  })

  it('does not show cleared email data if the refresh after a method change fails', async () => {
    const initial = {
      notify_type: 'email',
      notification_email: 'saved@example.invalid',
    }
    const data = {
      success: true,
      data: { ...profile, setting: JSON.stringify(initial) },
    }
    vi.spyOn(api, 'get')
      .mockResolvedValueOnce({ data })
      .mockResolvedValueOnce({ data })
      .mockRejectedValueOnce(new Error('offline'))
    vi.spyOn(api, 'put').mockResolvedValue({ data: { success: true } })
    render(<LoadedNotifications />)
    fireEvent.click(await screen.findByText('Webhook'))
    fireEvent.change(screen.getByLabelText('Webhook URL'), {
      target: { value: 'https://hooks.example.invalid/' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByRole('button', { name: 'Save' })
    fireEvent.click(screen.getByText('Email'))
    expect(screen.getByLabelText('Notification Email')).toHaveValue('')
  })

  it('keeps an edit between a successful PUT and the ensuing profile refresh', async () => {
    const savedEmail = 'saved@example.invalid'
    const put = mockSave(ROLE.USER, { notify_type: 'email' })
    let finishRefresh!: () => void
    const onUpdate = vi.fn().mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishRefresh = resolve
        })
    )
    const props = {
      profile,
      onUpdate,
      quotaRemindEnabled: true,
      quotaRemindThreshold: 1000,
    }
    const view = render(<NotificationTab {...props} />)
    const email = screen.getByLabelText('Notification Email')
    fireEvent.change(email, { target: { value: savedEmail } })
    await save(onUpdate)
    expect(email).toHaveValue(savedEmail)
    fireEvent.change(email, { target: { value: '' } })
    view.rerender(
      <NotificationTab
        {...props}
        profile={{
          ...profile,
          setting: JSON.stringify({
            notification_email: savedEmail,
            quota_warning_threshold: 1500,
          }),
        }}
      />
    )
    finishRefresh()
    await screen.findByRole('button', { name: 'Save' })
    expect(email).toHaveValue('')
    expect(screen.getByRole('spinbutton')).toHaveValue(0.003)
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(2))
    expect(put.mock.calls[1][1]).toMatchObject({ notification_email: '' })
  })

  it('discards the previous account draft and its pending save callback', async () => {
    const put = mockSave(ROLE.USER, { notify_type: 'email' })
    let finish!: () => void
    put.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ data: { success: true } })
        })
    )
    const onUpdate = vi.fn()
    const props = {
      profile,
      onUpdate,
      quotaRemindEnabled: true,
      quotaRemindThreshold: 1000,
    }
    const view = render(<NotificationTab {...props} />)
    const email = screen.getByLabelText('Notification Email')
    fireEvent.change(email, { target: { value: 'old@example.invalid' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(put).toHaveBeenCalledTimes(1))
    fireEvent.change(email, { target: { value: 'draft@example.invalid' } })
    view.rerender(
      <NotificationTab {...props} profile={{ ...profile, id: 2 }} />
    )
    await act(async () => finish())
    expect(onUpdate).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Notification Email')).toHaveValue('')
  })

  it('retries a rejected write with its original and subsequent edits', async () => {
    const put = mockSave(ROLE.USER, { notify_type: 'email' })
    let fail!: () => void
    put.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          fail = () =>
            resolve({ data: { success: false, message: 'Save failed' } })
        })
    )
    const onUpdate = renderNotificationTab(ROLE.USER, { notify_type: 'email' })
    fireEvent.click(screen.getByText('Webhook'))
    const url = screen.getByLabelText('Webhook URL')
    fireEvent.change(url, { target: { value: 'https://first.invalid' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(put).toHaveBeenCalledTimes(1))
    fireEvent.change(url, { target: { value: 'https://retry.invalid' } })
    fail()
    await screen.findByRole('button', { name: 'Save' })
    expect(onUpdate).not.toHaveBeenCalled()
    expect(url).toHaveValue('https://retry.invalid')
    await save(onUpdate)
    expect(put).toHaveBeenCalledTimes(2)
    expect(put.mock.calls[1][1]).toMatchObject({
      notify_type: 'webhook',
      webhook_url: 'https://retry.invalid',
    })
  })

  function renderNotificationTab(
    role: number,
    setting: Record<string, unknown>,
    quotaRemindEnabled = true
  ) {
    const onUpdate = vi.fn()
    render(
      <NotificationTab
        profile={{ ...profile, role, setting: JSON.stringify(setting) }}
        onUpdate={onUpdate}
        quotaRemindEnabled={quotaRemindEnabled}
        quotaRemindThreshold={1000}
      />
    )
    return onUpdate
  }

  function mockSave(role: number, setting: Record<string, unknown>) {
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        success: true,
        data: { ...profile, role, setting: JSON.stringify(setting) },
      },
    })
    return vi.spyOn(api, 'put').mockResolvedValue({ data: { success: true } })
  }

  async function save(onUpdate: () => void) {
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onUpdate).toHaveBeenCalled())
  }

  it.each([
    { name: 'user', role: ROLE.USER, channel: undefined },
    { name: 'admin', role: ROLE.ADMIN, channel: false },
    { name: 'root', role: ROLE.SUPER_ADMIN, channel: true },
  ])(
    'a $name who never chose sees the reminder on and the channel switch as $channel',
    (row) => {
      renderNotificationTab(row.role, { notify_type: 'email' })
      expect(
        screen.getByRole('switch', { name: 'Low balance reminder' })
      ).toBeChecked()
      const channel = screen.queryByRole('switch', {
        name: 'Channel notifications',
      })
      const upstream = screen.queryByRole('switch', {
        name: 'Upstream Model Updates',
      })
      if (row.channel === undefined) {
        expect(channel).not.toBeInTheDocument()
        expect(upstream).not.toBeInTheDocument()
        return
      }
      expect(channel?.getAttribute('aria-checked')).toBe(String(row.channel))
      expect(channel).toHaveAccessibleDescription(
        /^Only available for admins\./
      )
      expect(upstream).toHaveAccessibleDescription(
        /^Only available for admins\./
      )
      expect(upstream).not.toBeChecked()
    }
  )

  it('keeps delivery fields beside the notification preferences when space allows', () => {
    renderNotificationTab(ROLE.ADMIN, { notify_type: 'email' })
    const method = screen.getByText('Notification Method')
    const grid = method.closest('.grid')
    expect(grid).toHaveClass(
      'grid-cols-1',
      '@3xl/notifications:grid-cols-[2fr_3fr]'
    )
    expect(grid).toContainElement(
      screen.getByRole('switch', { name: 'Channel notifications' })
    )
    fireEvent.click(screen.getByText('Webhook'))
    expect(grid).toContainElement(screen.getByLabelText('Webhook URL'))
  })

  it('a user on a site with reminders off sees one line instead of notification settings', () => {
    renderNotificationTab(ROLE.USER, { notify_type: 'email' }, false)
    expect(
      screen.getByText('No notifications are available to you right now')
    ).toBeInTheDocument()
    expect(screen.queryByText('Notification Method')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
    expect(
      screen.queryByRole('switch', { name: 'Low balance reminder' })
    ).not.toBeInTheDocument()
  })

  it('an admin on a site with reminders off keeps only the administrator notifications', () => {
    renderNotificationTab(ROLE.ADMIN, { notify_type: 'email' }, false)
    expect(
      screen.queryByRole('switch', { name: 'Low balance reminder' })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('switch', { name: 'Channel notifications' })
    ).toBeInTheDocument()
    expect(screen.getByText('Notification Method')).toBeInTheDocument()
  })

  it('shows an example without overriding the account email fallback', async () => {
    const put = mockSave(ROLE.USER, { notify_type: 'email' })
    const onUpdate = renderNotificationTab(ROLE.USER, { notify_type: 'email' })
    const email = screen.getByRole('textbox', { name: 'Notification Email' })
    expect(email).toHaveAttribute('placeholder', 'name@example.com')
    expect(email).toHaveAccessibleDescription(
      'Leave empty to use account email'
    )
    await save(onUpdate)
    expect(sentBody(put)).toMatchObject({ notification_email: '' })
  })

  it('an empty threshold shows the site default and saves as the site default', async () => {
    const put = mockSave(ROLE.USER, { notify_type: 'email' })
    const onUpdate = renderNotificationTab(ROLE.USER, { notify_type: 'email' })
    const threshold = screen.getByRole('spinbutton', {
      name: 'Reminder threshold (USD)',
    })
    expect(threshold).toHaveValue(null)
    expect(threshold).toHaveAttribute('placeholder', '0.002')
    expect(
      screen.getByText('Leave empty to use the site default ($0.002)')
    ).toBeInTheDocument()
    await save(onUpdate)
    expect(sentBody(put)).toMatchObject({ quota_warning_threshold: 0 })
  })

  it('an untouched threshold is saved as stored, in quota units', async () => {
    const setting = { notify_type: 'email', quota_warning_threshold: 1234 }
    const put = mockSave(ROLE.USER, setting)
    const onUpdate = renderNotificationTab(ROLE.USER, setting)
    expect(
      screen.getByRole('spinbutton', { name: 'Reminder threshold (USD)' })
    ).toHaveValue(0.002468)
    await save(onUpdate)
    expect(sentBody(put)).toMatchObject({ quota_warning_threshold: 1234 })
  })

  it('turning the reminder off hides its threshold and saves the switch', async () => {
    const put = mockSave(ROLE.USER, { notify_type: 'email' })
    const onUpdate = renderNotificationTab(ROLE.USER, { notify_type: 'email' })
    fireEvent.click(
      screen.getByRole('switch', { name: 'Low balance reminder' })
    )
    expect(
      screen.queryByRole('spinbutton', { name: 'Reminder threshold (USD)' })
    ).not.toBeInTheDocument()
    await save(onUpdate)
    expect(sentBody(put)).toMatchObject({ quota_warning_enabled: false })
  })

  it('switches root never touched stay unset when it saves', async () => {
    const put = mockSave(ROLE.SUPER_ADMIN, { notify_type: 'email' })
    const onUpdate = renderNotificationTab(ROLE.SUPER_ADMIN, {
      notify_type: 'email',
    })
    await save(onUpdate)
    expect(sentBody(put)).not.toHaveProperty('channel_notify_enabled')
    expect(sentBody(put)).not.toHaveProperty('quota_warning_enabled')
  })

  it('an admin turning channel notifications on saves the switch', async () => {
    const put = mockSave(ROLE.ADMIN, { notify_type: 'email' })
    const onUpdate = renderNotificationTab(ROLE.ADMIN, { notify_type: 'email' })
    fireEvent.click(
      screen.getByRole('switch', { name: 'Channel notifications' })
    )
    await save(onUpdate)
    expect(sentBody(put)).toMatchObject({ channel_notify_enabled: true })
  })
})
