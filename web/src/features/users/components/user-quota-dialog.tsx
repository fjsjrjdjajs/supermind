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
import { FieldError } from '@/components/ui/field'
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
  const currencyLabel = getCurrencyLabel()
  const tokensOnly = currencyMeta.kind === 'tokens'

  const amountValue = Number(amount)
  const quotaValue = parseQuotaFromDollars(amountValue)
  const limit = getWalletOperationQuotaLimit()
  const change =
    mode === 'override' ? Math.abs(quotaValue - props.currentQuota) : quotaValue
  const hasAmount = amount.trim() !== ''
  let amountError = ''
  if (hasAmount) {
    if (mode !== 'override' && amountValue <= 0) {
      amountError = t('Amount must be greater than 0')
    } else if (tokensOnly && !Number.isInteger(amountValue)) {
      amountError = t('Amount must be a whole number')
    } else if (
      !Number.isFinite(amountValue) ||
      !Number.isSafeInteger(quotaValue) ||
      change > limit ||
      (mode !== 'override' && amountValue > quotaUnitsToDollars(limit))
    ) {
      amountError = t('The maximum amount per operation is {{amount}}.', {
        amount: formatWalletOperationLimit(locale),
      })
    } else if (quotaValue === 0 && amountValue !== 0) {
      amountError = t('This amount rounds to zero. Enter a larger amount.')
    }
  }
  const validAmount = hasAmount && !amountError

  const getPreviewText = () => {
    const current = props.currentQuota
    const balance = `${t('Current Balance')}: ${formatWalletAmount(current, locale, 6)}`
    if (!validAmount) return balance
    const value = formatWalletAmount(quotaValue, locale, 6)
    if (mode === 'override') return `${balance} → ${value}`
    const after = mode === 'add' ? current + quotaValue : current - quotaValue
    const sign = mode === 'add' ? '+' : '−'
    return `${balance} ${sign}${value} = ${formatWalletAmount(after, locale, 6)}`
  }

  const handleConfirm = async () => {
    if (!validAmount || submitting.current) return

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
      description={t('Select an operation mode and enter the amount')}
      contentHeight='auto'
      bodyClassName='space-y-4'
      footer={
        <>
          <Button variant='outline' onClick={handleCancel} disabled={loading}>
            {t('Cancel')}
          </Button>
          <Button onClick={handleConfirm} disabled={loading || !validAmount}>
            {loading ? t('Processing...') : t('Confirm')}
          </Button>
        </>
      }
    >
      <div className='space-y-4'>
        <div className='text-muted-foreground text-sm wrap-anywhere tabular-nums'>
          {getPreviewText()}
        </div>

        <div className='space-y-2'>
          <Label>{t('Mode')}</Label>
          <div className='flex flex-wrap gap-1'>
            {(['add', 'subtract', 'override'] as const).map((m) => (
              <Button
                key={m}
                disabled={loading}
                type='button'
                variant='outline'
                size='sm'
                className={cn(
                  'max-sm:px-2',
                  mode === m &&
                    'bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground'
                )}
                onClick={() => {
                  setMode(m)
                  setAmount('')
                }}
              >
                {m === 'add' && t('Add')}
                {!(m === 'add') && m === 'subtract' && t('Subtract')}
                {!(m === 'add') && !(m === 'subtract') && t('Override')}
              </Button>
            ))}
          </div>
        </div>

        <div className='space-y-2'>
          <Label htmlFor={amountId}>
            {t('Amount')} ({currencyLabel})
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
            disabled={loading}
            onChange={(e) => setAmount(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                void handleConfirm()
              }
            }}
          />
          {amountError && (
            <FieldError id={`${amountId}-error`}>{amountError}</FieldError>
          )}
        </div>
      </div>
    </Dialog>
  )
}
