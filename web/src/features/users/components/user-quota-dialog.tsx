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
import { FieldError, FieldLegend, FieldSet } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toIntlLocale } from '@/i18n/languages'
import { getCurrencyDisplay, getCurrencyLabel } from '@/lib/currency'
import { formatWalletAmount, parseQuotaFromDollars } from '@/lib/format'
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
  const hasAmount = amount.trim() !== ''
  const quotaValue = parseQuotaFromDollars(amount)
  const displayAmount = (units: number) =>
    formatWalletAmount(units, locale, 6).replaceAll(' ', '\u00a0')

  // Manual corrections are independent of checkout limits. The amount and
  // resulting balance must both be representable as exact wallet units.
  let after = quotaValue
  if (mode === 'add') after = current + quotaValue
  if (mode === 'subtract') after = current - quotaValue

  let amountError = ''
  if (hasAmount) {
    if (mode !== 'override' && Number(amount) <= 0) {
      amountError = t('Amount must be greater than 0')
    } else if (tokensOnly && !Number.isInteger(quotaValue)) {
      amountError = t('Amount must be a whole number')
    } else if (
      !Number.isSafeInteger(quotaValue) ||
      !Number.isSafeInteger(current)
    ) {
      amountError = t('Wallet quota limit exceeded')
    } else if (!Number.isSafeInteger(after)) {
      const remaining =
        mode === 'add'
          ? Number.MAX_SAFE_INTEGER - current
          : current - Number.MIN_SAFE_INTEGER
      if (remaining === 0) {
        amountError =
          mode === 'add'
            ? t('The balance cannot be increased further.')
            : t('The balance cannot be reduced further.')
      } else {
        amountError =
          mode === 'add'
            ? t('You can add up to {{amount}} to this balance.', {
                amount: displayAmount(remaining),
              })
            : t('You can subtract up to {{amount}} from this balance.', {
                amount: displayAmount(remaining),
              })
      }
    } else if (quotaValue === 0 && Number(amount) !== 0) {
      amountError = t('This amount rounds to zero. Enter a larger amount.')
    }
  }
  const validAmount = hasAmount && !amountError

  const getBalancePreview = () => {
    if (balanceState === 'loading') return t('Loading...')
    if (balanceState === 'error') return t('Failed to load')
    const balance = `${t('Current Balance')}: ${displayAmount(current)}`
    if (!validAmount) return balance
    const value = displayAmount(quotaValue)
    if (mode === 'override') return `${balance} →\u00a0${value}`
    const sign = mode === 'add' ? '+' : '−'
    return (
      <>
        {balance}{' '}
        <span className='inline-block max-w-full'>
          {sign}
          {value}
        </span>{' '}
        <span className='inline-block max-w-full'>
          = {displayAmount(after)}
        </span>
      </>
    )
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
        ...(mode === 'override' ? { original_quota: current } : {}),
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
            'The balance has changed. Check the new balance and confirm again.' ||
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
      description={getBalancePreview()}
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
          aria-describedby={amountError ? `${amountId}-error` : undefined}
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
        {balanceState === 'ready' && amountError && (
          <FieldError
            id={`${amountId}-error`}
            className='wrap-anywhere tabular-nums'
          >
            {amountError}
          </FieldError>
        )}
      </div>
    </Dialog>
  )
}
