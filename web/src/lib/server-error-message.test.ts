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
import { AxiosError } from 'axios'
import i18next from 'i18next'
import { describe, expect, test } from 'vitest'

import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import {
  getServerErrorMessage,
  getServerErrorMessageKey,
  isServerUnreachable,
  serverMessageParams,
  translateServerText,
} from './server-error-message'

describe('server error message mapping', () => {
  test('maps the active-session limit to recovery instructions', () => {
    const message = getServerErrorMessageKey({ code: 'AUTH_SESSION_LIMIT' })

    expect(message ?? '').toMatch(/Sign out other sessions/)
    expect(message ?? '').toMatch(/reset your password/)
  })

  test('maps an Axios-shaped issuance limit to rolling-window guidance', () => {
    const message = getServerErrorMessageKey({
      response: { data: { code: 'AUTH_SESSION_ISSUANCE_LIMIT' } },
    })

    expect(message ?? '').toMatch(/rolling window/)
    expect(getServerErrorMessageKey({ code: 'UNKNOWN_CODE' })).toBe(null)
  })

  test('maps stable Telegram bind errors without exposing server text', () => {
    const expected = {
      TELEGRAM_BIND_DISABLED: 'Telegram binding is disabled.',
      TELEGRAM_BIND_INVALID_REQUEST:
        'The Telegram authorization request is invalid or expired.',
      TELEGRAM_BIND_FLOW_INVALID:
        'This Telegram binding request has expired or has already been used.',
      TELEGRAM_BIND_SESSION_INVALID:
        'The login session that started this Telegram binding is no longer valid.',
      TELEGRAM_BIND_ALREADY_BOUND: 'This Telegram account is already bound.',
      TELEGRAM_BIND_USER_DELETED: 'This user account no longer exists.',
      TELEGRAM_BIND_USER_DISABLED: 'This user account is disabled.',
      TELEGRAM_BIND_INTERNAL_ERROR:
        'Telegram binding failed. Please try again.',
    }

    for (const [code, message] of Object.entries(expected)) {
      expect(getServerErrorMessageKey({ code })).toBe(message)
    }

    expect(
      getServerErrorMessageKey({
        response: {
          data: { code: 'TELEGRAM_BIND_INTERNAL_ERROR', message: 'raw detail' },
        },
      })
    ).toBe(expected.TELEGRAM_BIND_INTERNAL_ERROR)
  })

  test('translates message_key with message_params in the active language', async () => {
    i18next.addResourceBundle('ru', 'translation', {
      'The key limit exceeds the valid range, maximum is {{max}}':
        'Лимит ключа вне допустимого диапазона, максимум {{max}}',
    })
    await i18next.changeLanguage('ru')
    try {
      const data = {
        success: false,
        message: 'The key limit exceeds the valid range, maximum is 100',
        message_key:
          'The key limit exceeds the valid range, maximum is {{max}}',
        message_params: { max: 100 },
      }

      expect(getServerErrorMessage(data)).toBe(
        'Лимит ключа вне допустимого диапазона, максимум 100'
      )
      expect(
        getServerErrorMessage({ isAxiosError: true, response: { data } })
      ).toBe('Лимит ключа вне допустимого диапазона, максимум 100')
    } finally {
      await i18next.changeLanguage('en')
    }
  })

  test('shows an amount sent in message_quotas in the display currency', () => {
    const previousConfig = useSystemConfigStore.getState().config
    useSystemConfigStore.getState().setConfig({
      currency: {
        ...DEFAULT_CURRENCY_CONFIG,
        quotaDisplayType: 'CUSTOM',
        customCurrencySymbol: '¥',
        customCurrencyExchangeRate: 7,
      },
    })
    try {
      expect(
        getServerErrorMessage({
          success: false,
          message:
            'The key limit exceeds the valid range, maximum is ＄1.000000',
          message_key:
            'The key limit exceeds the valid range, maximum is {{max}}',
          message_params: { max: '＄1.000000' },
          message_quotas: { max: 500000 },
        })
      ).toBe('The key limit exceeds the valid range, maximum is ¥ 7')
    } finally {
      useSystemConfigStore.getState().setConfig(previousConfig)
    }
  })

  test('replaces only the params whose raw quota is a number', () => {
    const params = { quota: '＄50.000000', id: 10 }

    expect(
      serverMessageParams(params, { quota: 25000000, id: 'not a quota' })
    ).toEqual({ quota: '$50', id: 10 })
    expect(serverMessageParams(params, undefined)).toBe(params)
  })

  test('renders an untranslated message_key as English text', () => {
    expect(
      getServerErrorMessage({
        success: false,
        message: 'Channel 7 does not exist',
        message_key: 'Channel {{id}} does not exist',
        message_params: { id: 7 },
      })
    ).toBe('Channel 7 does not exist')
  })

  test('translates a backend source key and leaves upstream text as written', async () => {
    i18next.addResourceBundle('ru', 'translation', {
      'Task timed out': 'Истекло время выполнения задачи',
    })
    await i18next.changeLanguage('ru')
    try {
      expect(translateServerText(i18next.t, 'Task timed out')).toBe(
        'Истекло время выполнения задачи'
      )
      const upstream = 'upstream said {{bad}} and $t(Task timed out)'
      expect(translateServerText(i18next.t, upstream)).toBe(upstream)
    } finally {
      await i18next.changeLanguage('en')
    }
  })
})

describe('unreachable server', () => {
  const unreachable =
    'Cannot reach the server. Check your connection and try again.'

  test.each([
    ['Network Error', new AxiosError('Network Error', 'ERR_NETWORK')],
    ['Request aborted', new AxiosError('Request aborted', 'ECONNABORTED')],
    ['a timeout', new AxiosError('timeout of 1ms exceeded', 'ETIMEDOUT')],
    ['a failed fetch', new TypeError('Failed to fetch')],
    [
      'a failed fetch in Firefox',
      new TypeError('NetworkError when attempting to fetch resource.'),
    ],
    ['a failed fetch in Safari', new TypeError('Load failed')],
    [
      'a wrapped failure',
      new Error('Failed to export logs', {
        cause: new TypeError('Failed to fetch'),
      }),
    ],
  ])('replaces %s with a translatable message', (_name, error) => {
    expect(isServerUnreachable(error)).toBe(true)
    expect(getServerErrorMessage(error, 'Failed to export logs')).toBe(
      unreachable
    )
  })

  test.each(['Service temporarily unavailable', 'Service unavailable', ''])(
    'gives generic 503 responses a localized explanation (%s)',
    (message) => {
      expect(
        getServerErrorMessage({ response: { status: 503, data: { message } } })
      ).toBe('Service temporarily unavailable. Please try again later.')
    }
  )

  test('keeps the server message when the server answered', () => {
    const error = new AxiosError('Request failed', 'ERR_BAD_RESPONSE')
    Object.assign(error, {
      response: {
        status: 502,
        data: { success: false, message: 'Upstream down' },
      },
    })
    expect(isServerUnreachable(error)).toBe(false)
    expect(getServerErrorMessage(error)).toBe('Upstream down')
  })

  test('leaves other type errors alone', () => {
    const error = new TypeError('x is not a function')
    expect(isServerUnreachable(error)).toBe(false)
    expect(getServerErrorMessage(error)).toBe('x is not a function')
  })
})
