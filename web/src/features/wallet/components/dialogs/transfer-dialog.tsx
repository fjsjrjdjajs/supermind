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
import { CircleNotchIcon } from '@phosphor-icons/react'
import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { DraftNumberInput } from '@/components/draft-number-input'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { toIntlLocale } from '@/i18n/languages'
import {
  formatWalletAmount,
  formatWalletOperationLimit,
  getWalletOperationQuotaLimit,
  parseQuotaFromDollars,
  quotaUnitsToDollars,
} from '@/lib/format'
import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

interface TransferDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: (amount: number) => Promise<boolean>
  availableQuota: number
  transferring: boolean
}

export function TransferDialog({
  open,
  onOpenChange,
  onConfirm,
  availableQuota,
  transferring,
}: TransferDialogProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const currencyConfig = useSystemConfigStore((state) => state.config.currency)
  const minimumQuota = Math.ceil(
    currencyConfig.quotaPerUnit > 0
      ? currencyConfig.quotaPerUnit
      : DEFAULT_CURRENCY_CONFIG.quotaPerUnit
  )
  const minimumAmount = quotaUnitsToDollars(minimumQuota)
  const operationLimit = getWalletOperationQuotaLimit()
  const maximumAmount = quotaUnitsToDollars(
    Math.min(availableQuota, operationLimit)
  )
  const [amount, setAmount] = useState(minimumAmount)
  const transferQuota = parseQuotaFromDollars(amount)
  const overLimit =
    transferQuota > operationLimit ||
    amount > quotaUnitsToDollars(operationLimit)
  const canTransfer =
    !overLimit &&
    amount >= minimumAmount &&
    amount <= maximumAmount &&
    Number.isSafeInteger(transferQuota) &&
    (currencyConfig.quotaDisplayType !== 'TOKENS' ||
      Number.isSafeInteger(amount)) &&
    transferQuota >= minimumQuota &&
    transferQuota <= availableQuota
  let hint = `${t('Minimum:')} ${formatWalletAmount(minimumQuota, locale)}`
  if (overLimit) {
    hint = t('The maximum amount per operation is {{amount}}.', {
      amount: formatWalletOperationLimit(locale),
    })
  } else if (transferQuota > availableQuota) {
    hint = t('Not enough referral rewards for this transfer')
  } else if (
    currencyConfig.quotaDisplayType === 'TOKENS' &&
    !Number.isSafeInteger(amount)
  ) {
    hint = t('Enter a positive integer')
  }

  useEffect(() => {
    if (open) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setAmount(minimumAmount)
    }
  }, [minimumAmount, open])

  const handleConfirm = async () => {
    if (!canTransfer) return

    const success = await onConfirm(transferQuota)
    if (success) {
      onOpenChange(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('Transfer Rewards')}
      description={t('Move affiliate rewards to your main balance')}
      contentClassName='max-sm:w-[calc(100vw-1.5rem)] sm:max-w-md'
      titleClassName='text-xl font-semibold'
      footerClassName='grid grid-cols-2 gap-2 sm:flex'
      contentHeight='auto'
      bodyClassName='space-y-4'
      footer={
        <>
          <Button
            variant='outline'
            onClick={() => onOpenChange(false)}
            disabled={transferring}
          >
            {t('Cancel')}
          </Button>
          <Button
            onClick={handleConfirm}
            disabled={transferring || !canTransfer}
          >
            {transferring && (
              <CircleNotchIcon className='mr-2 size-4 animate-spin' />
            )}
            {t('Transfer')}
          </Button>
        </>
      }
    >
      <div className='space-y-4 py-3 sm:space-y-6 sm:py-4'>
        <div className='space-y-2'>
          <Label className='text-muted-foreground text-xs font-medium tracking-wider uppercase'>
            {t('Available Rewards')}
          </Label>
          <div className='text-2xl font-semibold wrap-anywhere tabular-nums'>
            {formatWalletAmount(availableQuota, locale)}
          </div>
        </div>

        <div className='space-y-3'>
          <Label
            htmlFor='transfer-amount'
            className='text-muted-foreground text-xs font-medium tracking-wider uppercase'
          >
            {t('Transfer Amount')}
          </Label>
          <DraftNumberInput
            id='transfer-amount'
            value={amount}
            onValueChange={setAmount}
            min={minimumAmount}
            max={maximumAmount}
            step={currencyConfig.quotaDisplayType === 'TOKENS' ? 1 : 'any'}
            aria-invalid={!canTransfer}
            aria-describedby='transfer-amount-hint'
            className='font-mono text-lg'
          />
          <p
            id='transfer-amount-hint'
            aria-live='polite'
            className={
              canTransfer
                ? 'text-muted-foreground text-xs'
                : 'text-destructive text-xs wrap-anywhere'
            }
          >
            {hint}
          </p>
        </div>
      </div>
    </Dialog>
  )
}
