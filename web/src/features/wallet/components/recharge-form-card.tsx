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
import {
  ArrowSquareOutIcon,
  InfoIcon,
  CircleNotchIcon,
  ReceiptIcon,
} from '@phosphor-icons/react'
import { useState, useEffect } from 'react'
import { Trans, useTranslation } from 'react-i18next'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import {
  formatCurrency,
  getDiscountLabel,
  getPaymentIcon,
  getMinTopupAmount,
  calculatePresetPricing,
} from '../lib'
import type {
  PaymentMethod,
  PresetAmount,
  TopupInfo,
  CreemProduct,
  WaffoPayMethod,
} from '../types'
import { CreemProductsSection } from './creem-products-section'
import { PlategaPayment } from './platega-payment'

const sectionLabel =
  'text-subtle-foreground text-2xs font-medium tracking-[0.08em] uppercase'

interface RechargeFormCardProps {
  topupInfo: TopupInfo | null
  presetAmounts: PresetAmount[]
  selectedPreset: number | null
  onSelectPreset: (preset: PresetAmount) => void
  topupAmount: number
  onTopupAmountChange: (amount: number) => void
  paymentAmount: number
  calculating: boolean
  onPaymentMethodSelect: (method: PaymentMethod) => void
  paymentLoading: string | null
  redemptionCode: string
  onRedemptionCodeChange: (code: string) => void
  onRedeem: () => void
  redeeming: boolean
  topupLink?: string
  priceRatio?: number
  usdExchangeRate?: number
  onOpenBilling?: () => void
  creemProducts?: CreemProduct[]
  enableCreemTopup?: boolean
  onCreemProductSelect?: (product: CreemProduct) => void
  enableWaffoTopup?: boolean
  waffoPayMethods?: WaffoPayMethod[]
  waffoMinTopup?: number
  onWaffoMethodSelect?: (method: WaffoPayMethod, index: number) => void
  enableWaffoPancakeTopup?: boolean
}

export function RechargeFormCard({
  topupInfo,
  presetAmounts,
  selectedPreset,
  onSelectPreset,
  topupAmount,
  onTopupAmountChange,
  paymentAmount,
  calculating,
  onPaymentMethodSelect,
  paymentLoading,
  redemptionCode,
  onRedemptionCodeChange,
  onRedeem,
  redeeming,
  topupLink,
  priceRatio = 1,
  usdExchangeRate = 1,
  onOpenBilling,
  creemProducts,
  enableCreemTopup,
  onCreemProductSelect,
  enableWaffoTopup,
  waffoPayMethods,
  waffoMinTopup,
  onWaffoMethodSelect,
  enableWaffoPancakeTopup,
}: RechargeFormCardProps) {
  const { t } = useTranslation()
  const [localAmount, setLocalAmount] = useState(topupAmount.toString())

  useEffect(() => {
    // Empty string must survive, otherwise the field can never be cleared
    setLocalAmount((prev) =>
      prev === '' && topupAmount === 0 ? prev : topupAmount.toString()
    )
  }, [topupAmount])

  const handleAmountChange = (value: string) => {
    setLocalAmount(value)
    const numValue = Number.parseInt(value) || 0
    if (numValue >= 0) {
      onTopupAmountChange(numValue)
    }
  }

  const hasConfigurableTopup =
    topupInfo?.enable_online_topup ||
    topupInfo?.enable_stripe_topup ||
    enableWaffoTopup ||
    enableWaffoPancakeTopup
  const hasAnyTopup =
    hasConfigurableTopup || enableCreemTopup || !!topupInfo?.platega
  const hasStandardPaymentMethods =
    Array.isArray(topupInfo?.pay_methods) && topupInfo.pay_methods.length > 0
  const hasWaffoPaymentMethods =
    Array.isArray(waffoPayMethods) && waffoPayMethods.length > 0
  const minTopup = getMinTopupAmount(topupInfo)

  return (
    <Card className='@container/funds'>
      <CardHeader className='border-b @max-sm/funds:flex @max-sm/funds:flex-col @lg/funds:px-5'>
        <CardTitle>
          <h2>{t('Add Funds')}</h2>
        </CardTitle>
        <CardDescription>
          {hasAnyTopup
            ? t('Choose an amount and payment method')
            : t('Add funds with a redemption code')}
        </CardDescription>
        {onOpenBilling ? (
          <CardAction className='@max-sm/funds:mt-2'>
            <Button variant='outline' size='sm' onClick={onOpenBilling}>
              <ReceiptIcon />
              {t('Order History')}
            </Button>
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent className='flex flex-col gap-5 @lg/funds:px-5'>
        {topupInfo?.platega && <PlategaPayment settings={topupInfo.platega} />}
        {/* Online Topup Section */}
        {hasAnyTopup ? (
          <div className='flex flex-col gap-5'>
            {hasConfigurableTopup && (
              <>
                {presetAmounts.length > 0 && (
                  <div className='flex flex-col gap-2.5'>
                    <Label className={sectionLabel}>{t('Amount')}</Label>
                    <div className='grid grid-cols-2 gap-2 @2xl/funds:grid-cols-4'>
                      {presetAmounts.map((preset) => {
                        const discount =
                          preset.discount ||
                          topupInfo?.discount?.[preset.value] ||
                          1.0
                        const {
                          displayValue,
                          actualPrice,
                          savedAmount,
                          hasDiscount,
                        } = calculatePresetPricing(
                          preset.value,
                          priceRatio,
                          discount,
                          usdExchangeRate
                        )
                        return (
                          <Button
                            key={preset.value}
                            variant='outline'
                            className={cn(
                              'flex h-auto min-h-16 flex-col items-start px-3 py-2.5 text-left whitespace-normal',
                              selectedPreset === preset.value &&
                                'border-brand bg-accent'
                            )}
                            aria-pressed={selectedPreset === preset.value}
                            onClick={() => onSelectPreset(preset)}
                          >
                            <div className='flex w-full items-center justify-between'>
                              <div className='font-mono text-base font-semibold tabular-nums'>
                                {formatNumber(displayValue)}
                              </div>
                              {hasDiscount && (
                                <div className='text-success text-xs font-medium'>
                                  {getDiscountLabel(discount, t)}
                                </div>
                              )}
                            </div>
                            <div className='text-muted-foreground mt-1.5 w-full text-xs font-normal'>
                              {hasDiscount && savedAmount > 0 ? (
                                <Trans
                                  t={t}
                                  i18nKey='Pay {{amount}} <savings>• Save {{saved}}</savings>'
                                  values={{
                                    amount: formatCurrency(actualPrice),
                                    saved: formatCurrency(savedAmount),
                                  }}
                                  components={{
                                    savings: <span className='text-success' />,
                                  }}
                                />
                              ) : (
                                t('Pay {{amount}}', {
                                  amount: formatCurrency(actualPrice),
                                })
                              )}
                            </div>
                          </Button>
                        )
                      })}
                    </div>
                  </div>
                )}

                <div className='flex flex-col gap-2.5'>
                  <Label htmlFor='topup-amount' className={sectionLabel}>
                    {t('Custom Amount')}
                  </Label>
                  <div className='grid grid-cols-[minmax(0,1fr)_minmax(110px,0.55fr)] gap-2 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center'>
                    <Input
                      id='topup-amount'
                      type='number'
                      value={localAmount}
                      onChange={(e) => handleAmountChange(e.target.value)}
                      min={minTopup}
                      placeholder={t('Minimum {{amount}}', {
                        amount: minTopup,
                      })}
                      className='font-mono tabular-nums'
                    />
                    <div className='bg-muted/30 flex min-h-8 items-center justify-between gap-2 rounded-md border px-3 lg:min-w-52'>
                      <span className='text-muted-foreground truncate text-xs'>
                        {t('Amount to pay:')}
                      </span>
                      {calculating ? (
                        <Skeleton className='h-5 w-16' />
                      ) : (
                        <span className='font-mono text-sm font-semibold tabular-nums'>
                          {formatCurrency(paymentAmount)}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className='flex flex-col gap-2.5'>
                  <Label className={sectionLabel}>{t('Payment Method')}</Label>
                  {hasStandardPaymentMethods ? (
                    <div className='grid grid-cols-2 gap-2 @lg/funds:grid-cols-3'>
                      {topupInfo?.pay_methods?.map((method) => {
                        const minTopup = Math.max(
                          method.min_topup || 0,
                          getMinTopupAmount(topupInfo)
                        )
                        const disabled = minTopup > topupAmount
                        const disabledReason = disabled
                          ? t('Minimum topup amount: {{amount}}', {
                              amount: minTopup,
                            })
                          : undefined
                        const disabledLabel = disabled
                          ? `${t('Minimum:')} ${minTopup}`
                          : undefined

                        const button = (
                          <Button
                            key={method.type}
                            variant='outline'
                            onClick={() => onPaymentMethodSelect(method)}
                            disabled={disabled || !!paymentLoading}
                            title={disabledReason}
                            aria-label={
                              disabledReason
                                ? `${method.name}. ${disabledReason}`
                                : method.name
                            }
                            className='h-auto min-h-12 min-w-0 justify-start gap-2 px-3 py-2 text-left'
                          >
                            {paymentLoading === method.type ? (
                              <CircleNotchIcon className='size-4 animate-spin' />
                            ) : (
                              getPaymentIcon(
                                method.type,
                                'size-4',
                                method.icon,
                                method.name
                              )
                            )}
                            <span className='flex min-w-0 flex-col items-start gap-0.5'>
                              <span className='max-w-full truncate'>
                                {method.name}
                              </span>
                              {disabledLabel && (
                                <span className='text-muted-foreground text-2xs max-w-full truncate font-normal'>
                                  {disabledLabel}
                                </span>
                              )}
                            </span>
                          </Button>
                        )

                        return disabled ? (
                          <TooltipProvider key={method.type}>
                            <Tooltip>
                              <TooltipTrigger render={button} />
                              <TooltipContent>{disabledReason}</TooltipContent>
                            </Tooltip>
                          </TooltipProvider>
                        ) : (
                          button
                        )
                      })}
                    </div>
                  ) : null}
                  {!hasStandardPaymentMethods && !hasWaffoPaymentMethods && (
                    <Alert>
                      <AlertDescription>
                        {t(
                          'No payment methods available. Please contact administrator.'
                        )}
                      </AlertDescription>
                    </Alert>
                  )}
                </div>

                {enableWaffoTopup &&
                  hasWaffoPaymentMethods &&
                  onWaffoMethodSelect && (
                    <div className='flex flex-col gap-2.5'>
                      <Label className={sectionLabel}>
                        {t('Waffo Payment')}
                      </Label>
                      <div className='grid grid-cols-2 gap-2 @lg/funds:grid-cols-3'>
                        {waffoPayMethods?.map((method, index) => {
                          const loadingKey = `waffo-${index}`
                          const methodKey = `${method.payMethodType ?? 'unknown'}-${method.payMethodName ?? method.name}`
                          const waffoMin = waffoMinTopup || 0
                          const belowMin = waffoMin > topupAmount
                          const disabledReason = belowMin
                            ? t('Minimum topup amount: {{amount}}', {
                                amount: waffoMin,
                              })
                            : undefined
                          const disabledLabel = belowMin
                            ? `${t('Minimum:')} ${waffoMin}`
                            : undefined

                          let methodIcon = getPaymentIcon('waffo')
                          if (paymentLoading === loadingKey) {
                            methodIcon = (
                              <CircleNotchIcon className='size-4 animate-spin' />
                            )
                          } else if (method.icon) {
                            methodIcon = (
                              <img
                                src={method.icon}
                                alt={method.name}
                                className='size-4 object-contain'
                              />
                            )
                          }

                          const button = (
                            <Button
                              key={methodKey}
                              variant='outline'
                              onClick={() => onWaffoMethodSelect(method, index)}
                              disabled={belowMin || !!paymentLoading}
                              title={disabledReason}
                              aria-label={
                                disabledReason
                                  ? `${method.name}. ${disabledReason}`
                                  : method.name
                              }
                              className='h-auto min-h-12 min-w-0 justify-start gap-2 px-3 py-2 text-left'
                            >
                              {methodIcon}
                              <span className='flex min-w-0 flex-col items-start gap-0.5'>
                                <span className='max-w-full truncate'>
                                  {method.name}
                                </span>
                                {disabledLabel && (
                                  <span className='text-muted-foreground text-2xs max-w-full truncate font-normal'>
                                    {disabledLabel}
                                  </span>
                                )}
                              </span>
                            </Button>
                          )

                          return belowMin ? (
                            <TooltipProvider key={methodKey}>
                              <Tooltip>
                                <TooltipTrigger render={button} />
                                <TooltipContent>
                                  {disabledReason}
                                </TooltipContent>
                              </Tooltip>
                            </TooltipProvider>
                          ) : (
                            button
                          )
                        })}
                      </div>
                    </div>
                  )}
              </>
            )}
          </div>
        ) : (
          <Alert>
            <InfoIcon aria-hidden='true' />
            <AlertDescription>
              {t(
                'Online top-up is turned off. Redeem a code or contact your administrator.'
              )}
            </AlertDescription>
          </Alert>
        )}

        {/* Creem Products Section */}
        {enableCreemTopup &&
          Array.isArray(creemProducts) &&
          creemProducts.length > 0 &&
          onCreemProductSelect && (
            <div className='flex flex-col gap-2.5 border-t pt-5'>
              <Label className={sectionLabel}>{t('Creem Payment')}</Label>
              <CreemProductsSection
                products={creemProducts}
                onProductSelect={onCreemProductSelect}
              />
            </div>
          )}

        {/* Redemption Code Section */}
        <div className='flex flex-col gap-2.5 border-t pt-5'>
          <Label htmlFor='redemption-code' className={sectionLabel}>
            {t('Have a Code?')}
          </Label>
          <div className='grid gap-2 @sm/funds:grid-cols-[minmax(0,1fr)_auto]'>
            <Input
              id='redemption-code'
              value={redemptionCode}
              onChange={(e) => onRedemptionCodeChange(e.target.value)}
              placeholder={t('Enter your redemption code')}
              className='min-w-0'
            />
            <Button
              onClick={onRedeem}
              disabled={redeeming || redemptionCode.trim() === ''}
              variant='outline'
            >
              {redeeming && (
                <CircleNotchIcon className='mr-2 size-4 animate-spin' />
              )}
              {t('Redeem')}
            </Button>
          </div>
          {topupLink && (
            <p className='text-muted-foreground text-xs'>
              {t('Need a redemption code?')}{' '}
              <a
                href={topupLink}
                target='_blank'
                rel='noopener noreferrer'
                className='inline-flex items-center gap-1 underline-offset-4 hover:underline'
              >
                {t('Get one here')}
                <ArrowSquareOutIcon className='size-3' />
              </a>
            </p>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
