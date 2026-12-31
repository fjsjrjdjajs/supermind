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
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { toIntlLocale } from '@/i18n/languages'
import { formatWalletAmount } from '@/lib/format'

import { formatCreemPrice } from '../lib/format'
import type { CreemProduct } from '../types'

interface CreemProductsSectionProps {
  products: CreemProduct[]
  onProductSelect: (product: CreemProduct) => void
  loading?: boolean
}

export function CreemProductsSection({
  products,
  onProductSelect,
  loading,
}: CreemProductsSectionProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)

  if (loading) {
    return (
      <div className='grid grid-cols-2 gap-2 @lg/funds:grid-cols-3'>
        {Array.from({ length: 3 }, (_, i) => (
          <Skeleton key={i} className='h-20' />
        ))}
      </div>
    )
  }

  if (!Array.isArray(products) || products.length === 0) {
    return null
  }

  return (
    <div className='grid grid-cols-2 gap-2 @lg/funds:grid-cols-3'>
      {products.map((product) => (
        <Button
          key={product.productId}
          variant='outline'
          className='flex h-auto min-h-16 min-w-0 flex-col items-start gap-1 px-3 py-2.5 text-left wrap-anywhere whitespace-normal'
          onClick={() => onProductSelect(product)}
        >
          <span className='font-medium'>{product.name}</span>
          <span className='text-muted-foreground text-xs font-normal'>
            {t('Added to balance')}:{' '}
            {formatWalletAmount(product.quota, locale, 6)}
          </span>
          <span className='font-mono text-sm font-semibold tabular-nums'>
            {formatCreemPrice(product.price, product.currency)}
          </span>
        </Button>
      ))}
    </div>
  )
}
