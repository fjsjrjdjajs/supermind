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
import type { TFunction } from 'i18next'
import { z } from 'zod'

import { getCurrencyDisplay } from '@/lib/currency'
import {
  formatWalletOperationLimit,
  getWalletOperationQuotaLimit,
  parseQuotaFromDollars,
  quotaUnitsToDollars,
  quotaUnitsToEditableAmount,
} from '@/lib/format'

import {
  REDEMPTION_VALIDATION,
  getRedemptionFormErrorMessages,
} from '../constants'
import type { RedemptionFormData, Redemption } from '../types'

type LoadedAmount = { quota: number; displayedAmount: number }

function redemptionQuota(amount: number, original?: LoadedAmount | null) {
  // Renaming must preserve the exact credit even if the display was rounded
  // or the site's exchange rate changed while the drawer was open.
  return original && amount === original.displayedAmount
    ? original.quota
    : parseQuotaFromDollars(amount)
}

export function getRedemptionFormSchema(
  t: TFunction,
  {
    original,
    locale,
    allowGeneratedName = false,
  }: {
    original?: LoadedAmount | null
    locale?: Intl.LocalesArgument
    allowGeneratedName?: boolean
  } = {}
) {
  const msg = getRedemptionFormErrorMessages(t)
  return z
    .object({
      // The server trims the name and counts its characters, not UTF-16 units.
      name: z
        .string()
        .trim()
        .refine((name) => {
          if (!name && allowGeneratedName) return true
          const length = [...name].length
          return (
            length >= REDEMPTION_VALIDATION.NAME_MIN_LENGTH &&
            length <= REDEMPTION_VALIDATION.NAME_MAX_LENGTH
          )
        }, msg.NAME_LENGTH_INVALID),
      quota_dollars: z.number(),
      expired_time: z.date().nullable(),
      count: z
        .number()
        .int(msg.COUNT_INVALID)
        .min(REDEMPTION_VALIDATION.COUNT_MIN, msg.COUNT_INVALID)
        .max(REDEMPTION_VALIDATION.COUNT_MAX, msg.COUNT_INVALID)
        .optional(),
    })
    .superRefine(({ quota_dollars: amount, count = 1 }, ctx) => {
      const quota = redemptionQuota(amount, original)
      const limit = getWalletOperationQuotaLimit()
      if (quota <= 0) {
        ctx.addIssue({
          path: ['quota_dollars'],
          code: 'custom',
          message:
            amount > 0
              ? t('This amount rounds to zero. Enter a larger amount.')
              : t('Amount must be greater than 0'),
        })
      } else if (
        getCurrencyDisplay().meta.kind === 'tokens' &&
        !Number.isInteger(amount)
      ) {
        ctx.addIssue({
          path: ['quota_dollars'],
          code: 'custom',
          message: t('Amount must be a whole number'),
        })
      } else if (
        !Number.isSafeInteger(quota) ||
        quota > limit ||
        (amount !== original?.displayedAmount &&
          amount > quotaUnitsToDollars(limit))
      ) {
        ctx.addIssue({
          path: ['quota_dollars'],
          code: 'custom',
          message: t('Enter an amount no greater than {{amount}}.', {
            amount: formatWalletOperationLimit(locale),
          }),
        })
      } else if (
        count > 1 &&
        count <= REDEMPTION_VALIDATION.COUNT_MAX &&
        quota > Math.floor(limit / count)
      ) {
        ctx.addIssue({
          path: ['count'],
          code: 'custom',
          message: t('The total for all codes cannot exceed {{amount}}.', {
            amount: formatWalletOperationLimit(locale),
          }),
        })
      }
    })
}

export type RedemptionFormValues = {
  name: string
  quota_dollars: number
  expired_time: Date | null
  count?: number
}

// ============================================================================
// Form Defaults
// ============================================================================

export const REDEMPTION_FORM_DEFAULT_VALUES: RedemptionFormValues = {
  name: '',
  quota_dollars: 10,
  expired_time: null,
  count: 1,
}

// ============================================================================
// Form Data Transformation
// ============================================================================

/**
 * Transform form data to API payload
 */
export function transformFormDataToPayload(
  data: RedemptionFormValues,
  original?: LoadedAmount | null
): RedemptionFormData {
  return {
    name: data.name,
    quota: redemptionQuota(data.quota_dollars, original),
    expired_time: data.expired_time
      ? Math.floor(data.expired_time.getTime() / 1000)
      : 0,
    count: data.count || 1,
  }
}

/**
 * Transform redemption data to form defaults
 */
export function transformRedemptionToFormDefaults(
  redemption: Redemption
): RedemptionFormValues {
  return {
    name: redemption.name,
    // Rounding a legacy amount to cents can make it look valid even when it
    // exceeds the current limit by a single wallet unit.
    quota_dollars:
      redemption.quota > getWalletOperationQuotaLimit()
        ? quotaUnitsToDollars(redemption.quota)
        : quotaUnitsToEditableAmount(redemption.quota),
    expired_time:
      redemption.expired_time > 0
        ? new Date(redemption.expired_time * 1000)
        : null,
    count: 1,
  }
}
