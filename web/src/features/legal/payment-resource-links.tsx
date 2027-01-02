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
import { ArrowUpRightIcon } from '@phosphor-icons/react'
import { useTranslation } from 'react-i18next'

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Item, ItemContent, ItemMedia } from '@/components/ui/item'
import { cn } from '@/lib/utils'

import { usePaymentResourceLinks } from './use-payment-resource-links'

export function PaymentResourceLinks() {
  const { t } = useTranslation()
  const links = usePaymentResourceLinks('wallet')
  if (!links.length) return null

  return (
    <Card className='@container'>
      <CardHeader className='@lg:px-5'>
        <CardTitle>
          <h2>{t('Pricing, terms and support')}</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className='@lg:px-5'>
        <nav
          aria-label={t('Pricing, terms and support')}
          className='flex flex-wrap gap-2'
        >
          {links.map(({ label, detail, href, icon: Icon }) => (
            <Item
              key={label}
              variant='outline'
              size='sm'
              render={
                <a
                  href={href}
                  target={href.startsWith('mailto:') ? undefined : '_blank'}
                  rel='noopener noreferrer'
                />
              }
              className={cn(
                'hover:bg-muted min-h-14 min-w-0 flex-1 basis-full flex-nowrap py-2 @md:min-w-min @md:basis-[30%] @min-[68rem]:basis-44',
                detail && '@min-[68rem]:basis-60'
              )}
            >
              <ItemMedia variant='icon'>
                <Icon aria-hidden='true' className='text-muted-foreground' />
              </ItemMedia>
              <ItemContent className='min-w-0 gap-0.5'>
                <span className='text-ui font-medium wrap-break-word'>
                  {label}
                </span>{' '}
                {detail && (
                  <span className='text-muted-foreground text-xs wrap-anywhere'>
                    {detail}
                  </span>
                )}
              </ItemContent>
              <ArrowUpRightIcon
                aria-hidden='true'
                className='text-subtle-foreground size-3.5'
              />
            </Item>
          ))}
        </nav>
      </CardContent>
    </Card>
  )
}
