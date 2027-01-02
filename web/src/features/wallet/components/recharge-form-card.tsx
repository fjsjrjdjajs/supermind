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
import { Trans, useTranslation } from 'react-i18next'

import { DraftNumberInput } from '@/components/draft-number-input'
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
import { toIntlLocale } from '@/i18n/languages'
import { isHttpUrl } from '@/lib/content-format'
import { getCurrencyDisplay } from '@/lib/currency'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import { PAYMENT_TYPES } from '../constants'
import {
  formatCurrency,
  getDefaultPaymentType,
  getDiscountLabel,
  getPaymentIcon,
  getMinTopupAmount,
  topupUnitsUSD,
  getTopupAmountLimit,
  isEligibleCreemProduct,
  isValidTopupAmount,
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
const methodGrid =
  'grid grid-cols-1 gap-2 @xs/funds:grid-cols-2 @lg/funds:grid-cols-3'
const minimumLabel =
  'text-muted-foreground text-2xs max-w-full font-normal wrap-anywhere whitespace-normal tabular-nums'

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
  paymentTypeForAmount?: (amount: number) => string
  priceRatio?: number
  stripeUnitPrice?: number
  onOpenBilling?: () => void
  creemProducts?: CreemProduct[]
  enableCreemTopup?: boolean
  onCreemProductSelect?: (product: CreemProduct) => void
  enableWaffoTopup?: boolean
  waffoPayMethods?: WaffoPayMethod[]
  onWaffoMethodSelect?: (method: WaffoPayMethod, index: number) => void
  enableWaffoPancakeTopup?: boolean
}

export function RechargeFormCard({
  topupInfo,
  presetAmounts: allPresets,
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
  paymentTypeForAmount,
  priceRatio = 0,
  stripeUnitPrice = 0,
  onOpenBilling,
  creemProducts: allCreemProducts,
  enableCreemTopup,
  onCreemProductSelect,
  enableWaffoTopup,
  waffoPayMethods,
  onWaffoMethodSelect,
  enableWaffoPancakeTopup,
}: RechargeFormCardProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const maxTopup = getTopupAmountLimit()
  const tokensOnly = getCurrencyDisplay().meta.kind === 'tokens'
  const unit = tokensOnly ? t('Tokens') : 'USD'
  const minTopup = getMinTopupAmount(topupInfo)
  const presetAmounts = allPresets.filter(
    (preset) => preset.value >= minTopup && isValidTopupAmount(preset.value)
  )
  const creemProducts = allCreemProducts?.filter(isEligibleCreemProduct)
  let amountError = ''
  if (topupAmount > maxTopup) {
    amountError = t('The maximum amount per operation is {{amount}}.', {
      amount: tokensOnly
        ? formatNumber(maxTopup, locale)
        : `${formatNumber(maxTopup, locale)} USD`,
    })
  } else if (!Number.isSafeInteger(topupAmount) || topupAmount <= 0) {
    amountError = t('Enter a positive integer')
  } else if (topupAmount < minTopup) {
    amountError = t('Minimum topup amount: {{amount}}', {
      amount: formatNumber(minTopup, locale),
    })
  } else if (!isValidTopupAmount(topupAmount)) {
    amountError = t('Invalid top-up amount')
  }

  const externalTopup =
    topupLink && isHttpUrl(topupLink) ? new URL(topupLink) : null
  const hasConfigurableTopup =
    topupInfo?.enable_online_topup ||
    topupInfo?.enable_stripe_topup ||
    enableWaffoTopup ||
    enableWaffoPancakeTopup
  const hasAnyTopup =
    hasConfigurableTopup ||
    (enableCreemTopup && !!creemProducts?.length) ||
    !!topupInfo?.platega
  let topUpDescription = t('Add funds with a redemption code')
  if (hasAnyTopup) topUpDescription = t('Choose an amount and payment method')
  else if (externalTopup) {
    topUpDescription = t('Use a code or open the external top-up page.')
  }
  const hasStandardPaymentMethods =
    Array.isArray(topupInfo?.pay_methods) && topupInfo.pay_methods.length > 0
  const hasWaffoPaymentMethods =
    Array.isArray(waffoPayMethods) && waffoPayMethods.length > 0

  return (
    <Card className='@container/funds'>
      <CardHeader className='border-b @max-sm/funds:flex @max-sm/funds:flex-col @lg/funds:px-5'>
        <CardTitle>
          <h2>{t('Add Funds')}</h2>
        </CardTitle>
        <CardDescription>{topUpDescription}</CardDescription>
        {onOpenBilling ? (
          <CardAction className='@max-sm/funds:mt-2 @max-sm/funds:w-full'>
            <Button
              variant='outline'
              size='sm'
              className='@max-sm/funds:w-full'
              onClick={onOpenBilling}
            >
              <ReceiptIcon />
              {t('Order History')}
            </Button>
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent className='flex flex-col gap-5 xl:grow xl:justify-evenly @lg/funds:px-5'>
        {topupInfo?.platega && <PlategaPayment settings={topupInfo.platega} />}
        {/* Online Topup Section */}
        {hasAnyTopup ? (
          <div className='flex flex-col gap-5 empty:hidden'>
            {hasConfigurableTopup && (
              <>
                {presetAmounts.length > 0 && (
                  <div className='flex flex-col gap-2.5'>
                    <Label className={sectionLabel}>
                      {t('Amount')} ({unit})
                    </Label>
                    <div className='grid grid-cols-2 gap-2 @2xl/funds:grid-cols-4'>
                      {presetAmounts.map((preset) => {
                        const paymentType =
                          paymentTypeForAmount?.(preset.value) ??
                          getDefaultPaymentType(topupInfo)
                        const stripe = paymentType === PAYMENT_TYPES.STRIPE
                        const discount = stripe
                          ? 1
                          : preset.discount ||
                            topupInfo?.discount?.[preset.value] ||
                            1
                        // Waffo prices are only available from a live quote.
                        const rate = stripe ? stripeUnitPrice : priceRatio
                        const showEstimate =
                          Number.isFinite(rate) &&
                          rate > 0 &&
                          paymentType !== PAYMENT_TYPES.WAFFO &&
                          paymentType !== PAYMENT_TYPES.WAFFO_PANCAKE
                        const { actualPrice, savedAmount, hasDiscount } =
                          calculatePresetPricing(
                            topupUnitsUSD(preset.value),
                            rate,
                            discount
                          )
                        return (
                          <Button
                            key={preset.value}
                            variant='outline'
                            className={cn(
                              'flex h-auto min-h-10 min-w-0 flex-col items-start px-3 py-2.5 text-left wrap-anywhere whitespace-normal',
                              selectedPreset === preset.value &&
                                'border-brand bg-accent'
                            )}
                            aria-pressed={selectedPreset === preset.value}
                            onClick={() => onSelectPreset(preset)}
                          >
                            <div className='flex w-full flex-wrap items-center justify-between gap-x-1'>
                              <div
                                className={cn(
                                  'font-mono text-base font-semibold wrap-anywhere tabular-nums max-sm:text-sm',
                                  tokensOnly && '@max-xs/funds:text-xs'
                                )}
                              >
                                {formatNumber(preset.value, locale)}
                              </div>
                              {hasDiscount && (
                                <div className='text-success text-xs font-medium'>
                                  {getDiscountLabel(discount, t)}
                                </div>
                              )}
                            </div>
                            {showEstimate && (
                              <div className='text-muted-foreground mt-1.5 w-full text-xs font-normal'>
                                {hasDiscount && savedAmount > 0 ? (
                                  <Trans
                                    t={t}
                                    i18nKey='Pay {{amount}} <savings>• Save {{saved}}</savings>'
                                    values={{
                                      amount: `≈${formatCurrency(actualPrice)}`,
                                      saved: formatCurrency(savedAmount),
                                    }}
                                    components={{
                                      savings: (
                                        <span className='text-success' />
                                      ),
                                    }}
                                  />
                                ) : (
                                  t('Pay {{amount}}', {
                                    amount: `≈${formatCurrency(actualPrice)}`,
                                  })
                                )}
                              </div>
                            )}
                          </Button>
                        )
                      })}
                    </div>
                  </div>
                )}

                <div className='flex flex-col gap-2.5'>
                  <div className='flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1'>
                    <Label htmlFor='topup-amount' className={sectionLabel}>
                      {t('Custom Amount')}
                    </Label>
                    <span
                      id='topup-amount-unit'
                      className='text-muted-foreground text-xs'
                    >
                      {unit}
                    </span>
                  </div>
                  <div className='grid grid-cols-1 items-center gap-2 @sm/funds:grid-cols-[minmax(0,1fr)_auto]'>
                    <DraftNumberInput
                      id='topup-amount'
                      value={topupAmount}
                      onValueChange={onTopupAmountChange}
                      min={minTopup}
                      max={maxTopup}
                      step={1}
                      aria-invalid={!!amountError}
                      aria-describedby={
                        amountError ? 'topup-amount-error' : 'topup-amount-unit'
                      }
                      placeholder={t('Minimum {{amount}}', {
                        amount: minTopup,
                      })}
                      className='font-mono tabular-nums'
                    />
                    <div className='bg-muted/30 flex min-h-8 flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-md border px-3 @sm/funds:min-w-52'>
                      <span className='text-muted-foreground text-xs'>
                        {t('Amount to pay:')}
                      </span>
                      {calculating ? (
                        <Skeleton className='h-5 w-16' />
                      ) : (
                        <span className='font-mono text-sm font-semibold tabular-nums'>
                          {amountError ? '—' : formatCurrency(paymentAmount)}
                        </span>
                      )}
                    </div>
                  </div>
                  {amountError && (
                    <p
                      id='topup-amount-error'
                      className='text-destructive text-xs wrap-anywhere'
                      role='alert'
                    >
                      {amountError}
                    </p>
                  )}
                </div>

                <div className='flex flex-col gap-2.5'>
                  <Label className={sectionLabel}>{t('Payment Method')}</Label>
                  {hasStandardPaymentMethods ? (
                    <div className={methodGrid}>
                      {topupInfo?.pay_methods?.map((method) => {
                        const minTopup = getMinTopupAmount(
                          topupInfo,
                          method.type
                        )
                        const disabled = minTopup > topupAmount
                        const minimum = disabled
                          ? formatNumber(minTopup, locale)
                          : undefined
                        const disabledReason = minimum
                          ? t('Minimum topup amount: {{amount}}', {
                              amount: minimum,
                            })
                          : undefined

                        const button = (
                          <Button
                            key={method.type}
                            variant='outline'
                            onClick={() => onPaymentMethodSelect(method)}
                            disabled={
                              !!amountError || disabled || !!paymentLoading
                            }
                            aria-describedby={
                              amountError ? 'topup-amount-error' : undefined
                            }
                            title={amountError || disabledReason}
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
                              {minimum && (
                                <span className={minimumLabel}>
                                  {t('Minimum {{amount}}', { amount: minimum })}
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
                      <div className={methodGrid}>
                        {waffoPayMethods?.map((method, index) => {
                          const loadingKey = `waffo-${index}`
                          const methodKey = `${method.payMethodType ?? 'unknown'}-${method.payMethodName ?? method.name}`
                          const waffoMin = getMinTopupAmount(
                            topupInfo,
                            PAYMENT_TYPES.WAFFO
                          )
                          const belowMin = waffoMin > topupAmount
                          const minimum = belowMin
                            ? formatNumber(waffoMin, locale)
                            : undefined
                          const disabledReason = minimum
                            ? t('Minimum topup amount: {{amount}}', {
                                amount: minimum,
                              })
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
                              disabled={
                                !!amountError || belowMin || !!paymentLoading
                              }
                              aria-describedby={
                                amountError ? 'topup-amount-error' : undefined
                              }
                              title={amountError || disabledReason}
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
                                {minimum && (
                                  <span className={minimumLabel}>
                                    {t('Minimum {{amount}}', {
                                      amount: minimum,
                                    })}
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
          !externalTopup && (
            <Alert>
              <InfoIcon aria-hidden='true' />
              <AlertDescription>
                {t(
                  'Online top-up is turned off. Redeem a code or contact your administrator.'
                )}
              </AlertDescription>
            </Alert>
          )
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

        {externalTopup && (
          <a
            href={externalTopup.href}
            target='_blank'
            rel='noopener noreferrer'
            className='focus-ring inline-flex max-w-full items-center gap-1.5 self-start rounded-sm text-sm underline-offset-4 hover:underline'
          >
            <span className='wrap-anywhere'>
              {t('Top-Up Link')} · {externalTopup.host}
            </span>
            <ArrowSquareOutIcon
              className='size-4 shrink-0'
              aria-hidden='true'
            />
          </a>
        )}

        {/* Redemption Code Section */}
        <div className='flex flex-col gap-2.5 border-t pt-5'>
          <Label htmlFor='redemption-code' className={sectionLabel}>
            {t('Have a Code?')}
          </Label>
          <form
            className='grid gap-2 @sm/funds:grid-cols-[minmax(0,1fr)_auto]'
            onSubmit={(event) => {
              event.preventDefault()
              if (!redeeming && redemptionCode.trim()) onRedeem()
            }}
          >
            <Input
              id='redemption-code'
              value={redemptionCode}
              onChange={(e) => onRedemptionCodeChange(e.target.value)}
              placeholder={t('Enter your redemption code')}
              className='min-w-0'
            />
            <Button
              type='submit'
              disabled={redeeming || redemptionCode.trim() === ''}
              variant='outline'
            >
              {redeeming && (
                <CircleNotchIcon className='mr-2 size-4 animate-spin' />
              )}
              {t('Redeem')}
            </Button>
          </form>
        </div>
      </CardContent>
    </Card>
  )
}
