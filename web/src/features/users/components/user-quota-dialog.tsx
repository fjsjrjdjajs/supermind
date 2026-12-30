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
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import {
  FieldDescription,
  FieldError,
  FieldLegend,
  FieldSet,
} from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toIntlLocale } from '@/i18n/languages'
import { getCurrencyDisplay, getCurrencyLabel } from '@/lib/currency'
import {
  formatWalletAmount,
  formatWalletOperationLimit,
  getWalletOperationQuotaLimit,
  parseQuotaFromDollars,
  quotaUnitsToDollars,
  quotaUnitsToEditableAmount,
} from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { cn } from '@/lib/utils'

import { adjustUserQuota } from '../api'
import type { QuotaAdjustMode } from '../types'

interface UserQuotaDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  userId: number
  currentQuota: number
  balanceRefresh?: {
    state: 'ready' | 'loading' | 'error'
    reload: () => void
  }
  onSuccess: () => void
}

export function UserQuotaDialog(props: UserQuotaDialogProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const amountId = useId()
  const [mode, setMode] = useState<QuotaAdjustMode>('add')
  const [amount, setAmount] = useState('')
  const [loading, setLoading] = useState(false)
  const submitting = useRef(false)

  const { meta: currencyMeta } = getCurrencyDisplay()
  const tokensOnly = currencyMeta.kind === 'tokens'
  const currencyLabel = tokensOnly ? t('Tokens') : getCurrencyLabel()
  const amountLabel = {
    add: t('Amount to add'),
    subtract: t('Amount to subtract'),
    override: t('New balance'),
  }[mode]

  const current = props.currentQuota
  const balanceState = props.balanceRefresh?.state ?? 'ready'
  const busy = loading || balanceState !== 'ready'
  const amountValue = Number(amount)
  const quotaValue = parseQuotaFromDollars(amountValue)
  const limit = getWalletOperationQuotaLimit()
  const minBalance = Math.max(Number.MIN_SAFE_INTEGER, current - limit)
  const maxBalance = Math.min(Number.MAX_SAFE_INTEGER, current + limit)
  const maxChange = {
    add: maxBalance - current,
    subtract: current - minBalance,
    override: limit,
  }[mode]
  const change =
    mode === 'override' ? Math.abs(quotaValue - current) : quotaValue
  const displayAmount = (units: number) =>
    formatWalletAmount(units, locale, 6).replaceAll(' ', '\u00a0')
  let limitMessage = t('The maximum amount per operation is {{amount}}.', {
    amount:
      maxChange === limit
        ? formatWalletOperationLimit(locale)
        : displayAmount(maxChange),
  })
  if (maxChange === 0 && mode !== 'override') {
    limitMessage =
      mode === 'add'
        ? t('The balance cannot be increased further.')
        : t('The balance cannot be reduced further.')
  }
  // Near the wallet bounds a decimal input can round to a different unit.
  const showRange =
    mode === 'override' &&
    [minBalance, maxBalance].every(
      (units) =>
        parseQuotaFromDollars(quotaUnitsToEditableAmount(units)) === units
    )
  const hint = showRange
    ? t('You can set a balance between {{min}} and {{max}}.', {
        min: displayAmount(minBalance),
        max: displayAmount(maxBalance),
      })
    : limitMessage
  const hasAmount = amount.trim() !== ''
  let amountError = ''
  let errorDetail = ''
  if (hasAmount) {
    if (mode !== 'override' && amountValue <= 0) {
      amountError = t('Amount must be greater than 0')
    } else if (tokensOnly && !Number.isInteger(amountValue)) {
      amountError = t('Amount must be a whole number')
    } else if (
      !Number.isFinite(amountValue) ||
      !Number.isSafeInteger(quotaValue) ||
      !Number.isSafeInteger(change)
    ) {
      amountError = limitMessage
    } else if (mode === 'override' && change > limit) {
      const difference = displayAmount(change)
      amountError =
        quotaValue < current
          ? t('This would deduct {{amount}}.', { amount: difference })
          : t('This would add {{amount}}.', { amount: difference })
      errorDetail = limitMessage
    } else if (
      mode !== 'override' &&
      (change > maxChange || amountValue > quotaUnitsToDollars(limit))
    ) {
      amountError = limitMessage
      if (maxChange > 0 && change > maxChange) {
        errorDetail = t('That is {{amount}} over the limit.', {
          amount: displayAmount(change - maxChange),
        })
      }
    } else if (quotaValue === 0 && amountValue !== 0) {
      amountError = t('This amount rounds to zero. Enter a larger amount.')
    }
  }
  const validAmount = hasAmount && !amountError

  const getPreviewText = () => {
    if (balanceState === 'loading') return t('Loading...')
    if (balanceState === 'error') return t('Failed to load')
    const balance = `${t('Current Balance')}: ${displayAmount(current)}`
    if (!validAmount) return balance
    const value = displayAmount(quotaValue)
    if (mode === 'override') return `${balance} →\u00a0${value}`
    const after = mode === 'add' ? current + quotaValue : current - quotaValue
    const sign = mode === 'add' ? '+' : '−'
    return `${balance} ${sign}${value} =\u00a0${displayAmount(after)}`
  }

  const handleConfirm = async () => {
    if (!validAmount || busy || submitting.current) return

    submitting.current = true
    setLoading(true)
    try {
      const result = await adjustUserQuota({
        id: props.userId,
        action: 'add_quota',
        mode,
        value: quotaValue,
      })
      if (result.success) {
        toast.success(t('Balance adjusted successfully'))
        setAmount('')
        setMode('add')
        props.onOpenChange(false)
        props.onSuccess()
      } else {
        handleServerError(result, t('Failed to adjust balance'))
        // The server checks the live balance, which another request may have changed.
        if (
          'message_key' in result &&
          (result.message_key ===
            'The maximum amount per operation is {{amount}}.' ||
            result.message_key === 'Wallet quota limit exceeded')
        ) {
          props.balanceRefresh?.reload()
        }
      }
    } catch (e: unknown) {
      handleServerError(e, t('Failed to adjust balance'))
    } finally {
      submitting.current = false
      setLoading(false)
    }
  }

  const handleCancel = () => {
    if (submitting.current) return
    setAmount('')
    setMode('add')
    props.onOpenChange(false)
  }

  const placeholder = tokensOnly
    ? t('Enter amount in tokens')
    : t('Enter amount in {{currency}}', { currency: currencyLabel })

  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open) handleCancel()
      }}
      title={t('Adjust Balance')}
      description={getPreviewText()}
      descriptionClassName='wrap-anywhere tabular-nums'
      contentClassName='short-viewport:gap-2 short-viewport:pt-3 sm:max-w-xl'
      contentHeight='auto'
      bodyClassName='short-viewport:space-y-2 space-y-4'
      footerClassName='short-viewport:flex-row short-viewport:justify-end short-viewport:py-2'
      footer={
        <>
          <Button variant='outline' onClick={handleCancel} disabled={loading}>
            {t('Cancel')}
          </Button>
          {balanceState === 'error' ? (
            <Button onClick={props.balanceRefresh?.reload}>{t('Retry')}</Button>
          ) : (
            <Button onClick={handleConfirm} disabled={busy || !validAmount}>
              {loading ? t('Processing...') : t('Confirm')}
            </Button>
          )}
        </>
      }
    >
      <FieldSet>
        <FieldLegend variant='label' className='short-viewport:sr-only'>
          {t('Mode')}
        </FieldLegend>
        <div className='grid grid-cols-3 gap-1'>
          {(['add', 'subtract', 'override'] as const).map((m) => (
            <Button
              key={m}
              disabled={busy}
              aria-pressed={mode === m}
              type='button'
              variant='outline'
              className={cn(
                'max-sm:px-1',
                mode === m &&
                  'bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground'
              )}
              onClick={() => {
                if (m === mode) return
                setMode(m)
                setAmount('')
              }}
            >
              {m === 'add' && t('Add')}
              {m === 'subtract' && t('Subtract')}
              {m === 'override' && t('Override')}
            </Button>
          ))}
        </div>
      </FieldSet>

      <div className='short-viewport:space-y-1 space-y-2'>
        <Label htmlFor={amountId}>
          {amountLabel} ({currencyLabel})
        </Label>
        <Input
          id={amountId}
          aria-invalid={!!amountError}
          aria-describedby={`${amountId}-help`}
          type='number'
          step={tokensOnly ? 1 : 'any'}
          min={mode === 'override' ? undefined : 0}
          placeholder={placeholder}
          value={amount}
          disabled={busy}
          onChange={(e) => setAmount(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              void handleConfirm()
            }
          }}
        />
        <div
          id={`${amountId}-help`}
          className='flex flex-col gap-1 wrap-anywhere tabular-nums'
        >
          {balanceState === 'ready' && amountError && (
            <FieldError className='flex flex-wrap gap-x-1'>
              <span>{amountError}</span>
              {errorDetail && <span>{errorDetail}</span>}
            </FieldError>
          )}
          {balanceState === 'ready' && (showRange || !amountError) && (
            <FieldDescription className='text-balance'>{hint}</FieldDescription>
          )}
        </div>
      </div>
    </Dialog>
  )
}
