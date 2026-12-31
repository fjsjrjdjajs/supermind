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
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { toIntlLocale } from '@/i18n/languages'
import { formatWalletAmount } from '@/lib/format'

import { formatCreemPrice } from '../../lib/format'
import { isEligibleCreemProduct } from '../../lib/payment'
import type { CreemProduct } from '../../types'

interface CreemConfirmDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
  product: CreemProduct | null
  processing: boolean
}

export function CreemConfirmDialog({
  open,
  onOpenChange,
  onConfirm,
  product,
  processing,
}: CreemConfirmDialogProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)

  if (!product) return null

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('Confirm Creem Purchase')}
      description={t('Review your purchase details before proceeding.')}
      contentClassName='max-sm:w-[calc(100vw-1.5rem)] sm:max-w-[425px]'
      footerClassName='grid grid-cols-[auto_minmax(0,1fr)] gap-2 sm:flex'
      contentHeight='auto'
      bodyClassName='space-y-4'
      footer={
        <>
          <Button
            variant='outline'
            onClick={() => onOpenChange(false)}
            disabled={processing}
          >
            {t('Cancel')}
          </Button>
          <Button
            className='h-auto min-h-8 whitespace-normal'
            onClick={onConfirm}
            disabled={processing || !isEligibleCreemProduct(product)}
          >
            {processing && <CircleNotchIcon className='size-4 animate-spin' />}
            {t('Confirm Payment')}
          </Button>
        </>
      }
    >
      <div className='space-y-3 py-3 sm:space-y-4 sm:py-4'>
        <div className='flex items-center justify-between gap-3'>
          <span className='text-muted-foreground'>{t('Product')}</span>
          <span className='min-w-0 text-right font-medium wrap-anywhere'>
            {product.name}
          </span>
        </div>
        <div className='flex items-center justify-between'>
          <span className='text-muted-foreground'>{t('Price')}</span>
          <span className='text-foreground font-medium'>
            {formatCreemPrice(product.price, product.currency)}
          </span>
        </div>
        <div className='flex flex-wrap items-center justify-between gap-x-3 gap-y-1'>
          <span className='text-muted-foreground'>{t('Added to balance')}</span>
          <span className='font-medium tabular-nums'>
            {formatWalletAmount(product.quota, locale, 6)}
          </span>
        </div>
      </div>
    </Dialog>
  )
}
