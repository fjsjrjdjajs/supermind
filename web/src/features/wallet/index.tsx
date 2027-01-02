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
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, useEffect, useCallback, useRef } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { PaymentResourceLinks } from '@/features/legal/payment-resource-links'
import { statusQueryOptions } from '@/lib/status-query'

import { WalletReferrals } from './components/affiliate-rewards-card'
import { BillingHistoryDialog } from './components/dialogs/billing-history-dialog'
import { CreemConfirmDialog } from './components/dialogs/creem-confirm-dialog'
import { PaymentConfirmDialog } from './components/dialogs/payment-confirm-dialog'
import { RechargeFormCard } from './components/recharge-form-card'
import { SubscriptionPlansCard } from './components/subscription-plans-card'
import { WalletStatsCard } from './components/wallet-stats-card'
import { DEFAULT_DISCOUNT_RATE, PAYMENT_TYPES } from './constants'
import {
  useTopupInfo,
  usePayment,
  useRedemption,
  useCreemPayment,
  useWaffoPayment,
  useWaffoPancakePayment,
} from './hooks'
import {
  affiliateCodeQueryOptions,
  getDefaultPaymentType,
  getMinTopupAmount,
  dispatchSelectedPayment,
  selfSubscriptionQueryOptions,
  subscriptionPlansQueryOptions,
  walletUserQueryOptions,
} from './lib'
import type {
  PaymentMethod,
  PresetAmount,
  CreemProduct,
  UserWalletData,
  WaffoPayMethod,
} from './types'

interface WalletProps {
  initialShowHistory?: boolean
}

export function Wallet(props: WalletProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [topupAmount, setTopupAmount] = useState(0)
  const [selectedPreset, setSelectedPreset] = useState<number | null>(null)
  const [selectedPaymentMethod, setSelectedPaymentMethod] =
    useState<PaymentMethod>()
  const [selectedWaffoMethodIndex, setSelectedWaffoMethodIndex] = useState<
    number | null
  >(null)
  const [paymentLoading, setPaymentLoading] = useState<string | null>(null)
  const [billingDialogOpen, setBillingDialogOpen] = useState(false)
  const [redemptionCode, setRedemptionCode] = useState('')
  const [creemDialogOpen, setCreemDialogOpen] = useState(false)
  const [selectedCreemProduct, setSelectedCreemProduct] =
    useState<CreemProduct | null>(null)
  const statusQuery = useQuery(statusQueryOptions)
  const status = statusQuery.data
  const showReferrals = !!status && status.show_wallet_referrals !== false
  const userQuery = useQuery(walletUserQueryOptions)
  const user: UserWalletData | null = userQuery.data ?? null
  const { topupInfo, presetAmounts, query: topupQuery } = useTopupInfo()
  // Requested here so that every read starts at once; the cards read the
  // same cache entries. A hidden referral section never asks for its code.
  const plansQuery = useQuery({
    ...subscriptionPlansQueryOptions,
    refetchOnMount: 'always',
  })
  const subscriptionQuery = useQuery({
    ...selfSubscriptionQueryOptions,
    refetchOnMount: 'always',
  })
  const affiliateQuery = useQuery({
    ...affiliateCodeQueryOptions,
    enabled: showReferrals,
  })

  // Each card's shape depends on its data: the top-up methods that are on,
  // whether there are plans (without them the funding column takes the whole
  // width) and whether referrals show. Shown one by one, the cards pushed each
  // other around, so they wait for the first answer of every read and appear
  // together. A read that failed once stops holding them (its card shows its
  // fallback while it retries), and once shown they never return to loading.
  const firstAnswersPending = [
    statusQuery,
    userQuery,
    topupQuery,
    plansQuery,
    subscriptionQuery,
    affiliateQuery,
  ].some((query) => query.isLoading && query.failureCount === 0)
  const [revealed, setRevealed] = useState(!firstAnswersPending)
  if (!revealed && !firstAnswersPending) setRevealed(true)

  const {
    amount: paymentAmount,
    originalAmount,
    calculating,
    processing,
    calculatePaymentAmount,
    processPayment,
    confirmDialogOpen,
    setConfirmDialogOpen,
  } = usePayment()
  const { redeeming, redeemCode } = useRedemption()
  const { processing: creemProcessing, processCreemPayment } = useCreemPayment()
  const { processing: waffoProcessing, processWaffoPayment } = useWaffoPayment()
  const { processing: pancakeProcessing, processWaffoPancakePayment } =
    useWaffoPancakePayment()

  // Refresh the balance after a payment, redemption or transfer. The cached
  // numbers stay on screen until the new ones arrive.
  const refreshUser = useCallback(
    () =>
      queryClient.invalidateQueries({
        queryKey: walletUserQueryOptions.queryKey,
      }),
    [queryClient]
  )

  useEffect(() => {
    if (props.initialShowHistory) {
      setBillingDialogOpen(true)
      window.history.replaceState({}, '', window.location.pathname)
    }
  }, [props.initialShowHistory])

  // The amount starts at the minimum top-up. It is set while rendering, not
  // in an effect, so the card never paints at 0: there every method shows as
  // below its minimum, which makes the card taller for a frame.
  const [startingAmountSet, setStartingAmountSet] = useState(false)
  if (topupInfo && !statusQuery.isPending && !startingAmountSet) {
    setStartingAmountSet(true)
    setTopupAmount(getMinTopupAmount(topupInfo))
  }

  // Price the starting amount with the default payment type.
  const startingAmountPricedRef = useRef(false)
  useEffect(() => {
    if (
      topupInfo?.platega &&
      !topupInfo.enable_online_topup &&
      !topupInfo.enable_stripe_topup &&
      !topupInfo.enable_waffo_topup &&
      !topupInfo.enable_waffo_pancake_topup
    ) {
      return
    }
    if (
      topupInfo &&
      !statusQuery.isPending &&
      !startingAmountPricedRef.current
    ) {
      startingAmountPricedRef.current = true
      calculatePaymentAmount(
        getMinTopupAmount(topupInfo),
        getDefaultPaymentType(topupInfo)
      )
    }
  }, [topupInfo, statusQuery.isPending, calculatePaymentAmount])

  // Get current payment type (selected or default)
  const getCurrentPaymentType = (amount: number) => {
    const type = selectedPaymentMethod?.type
    return type && amount >= getMinTopupAmount(topupInfo, type)
      ? type
      : getDefaultPaymentType(topupInfo)
  }

  // Handle preset selection
  const handleSelectPreset = (preset: PresetAmount) => {
    setTopupAmount(preset.value)
    setSelectedPreset(preset.value)
    calculatePaymentAmount(preset.value, getCurrentPaymentType(preset.value))
  }

  // Handle topup amount change
  const handleTopupAmountChange = (amount: number) => {
    setTopupAmount(amount)
    setSelectedPreset(null)
    calculatePaymentAmount(amount, getCurrentPaymentType(amount))
  }

  // Handle payment method selection
  const handlePaymentMethodSelect = async (method: PaymentMethod) => {
    setSelectedPaymentMethod(method)
    setSelectedWaffoMethodIndex(null)
    setPaymentLoading(method.type)

    try {
      // Validate minimum topup
      const minTopup = getMinTopupAmount(topupInfo, method.type)
      if (topupAmount < minTopup) {
        return
      }

      // Calculate payment amount and show confirmation dialog
      await calculatePaymentAmount(topupAmount, method.type, true)
    } finally {
      setPaymentLoading(null)
    }
  }

  // Handle payment confirmation
  const handlePaymentConfirm = async () => {
    if (!selectedPaymentMethod) return

    const success = await dispatchSelectedPayment(
      selectedPaymentMethod,
      topupAmount,
      selectedWaffoMethodIndex,
      {
        regular: processPayment,
        waffo: processWaffoPayment,
        waffoPancake: processWaffoPancakePayment,
      }
    )

    if (success) {
      setConfirmDialogOpen(false)
      await refreshUser()
    }
  }

  // Handle redemption
  const handleRedeem = async () => {
    if (!redemptionCode) return

    const success = await redeemCode(redemptionCode)
    if (success) {
      setRedemptionCode((current) =>
        current === redemptionCode ? '' : current
      )
      await refreshUser()
    }
  }

  // Handle Creem product selection
  const handleCreemProductSelect = (product: CreemProduct) => {
    setSelectedCreemProduct(product)
    setCreemDialogOpen(true)
  }

  // Handle Creem payment confirmation
  const handleCreemConfirm = async () => {
    if (!selectedCreemProduct) return

    const success = await processCreemPayment(selectedCreemProduct.productId)
    if (success) {
      setCreemDialogOpen(false)
      setSelectedCreemProduct(null)
      await refreshUser()
    }
  }

  const handleWaffoMethodSelect = async (
    method: WaffoPayMethod,
    index: number
  ) => {
    const loadingKey = `waffo-${index}`
    setSelectedPaymentMethod({
      name: method.name,
      type: PAYMENT_TYPES.WAFFO,
      icon: method.icon,
    })
    setSelectedWaffoMethodIndex(index)
    setPaymentLoading(loadingKey)

    try {
      await calculatePaymentAmount(topupAmount, PAYMENT_TYPES.WAFFO, true)
    } finally {
      setPaymentLoading(null)
    }
  }

  // Get discount rate for current topup amount
  const getDiscountRate = useCallback(() => {
    if (selectedPaymentMethod?.type === PAYMENT_TYPES.STRIPE) {
      return DEFAULT_DISCOUNT_RATE
    }
    return topupInfo?.discount?.[topupAmount] || DEFAULT_DISCOUNT_RATE
  }, [topupInfo, topupAmount, selectedPaymentMethod])

  return (
    <>
      <SectionPageLayout>
        <SectionPageLayout.Title>{t('Wallet')}</SectionPageLayout.Title>
        <SectionPageLayout.Content>
          <div className='flex w-full flex-col gap-4'>
            <WalletStatsCard user={user} loading={!revealed} />

            {revealed && (
              <div className='grid gap-4 xl:grid-cols-2 xl:items-stretch'>
                <div className='flex min-w-0 flex-col gap-4 xl:only:col-span-2'>
                  <div
                    id='wallet-add-funds'
                    className='scroll-mt-4 xl:grid xl:grow xl:grid-cols-1'
                  >
                    <RechargeFormCard
                      topupInfo={topupInfo}
                      presetAmounts={presetAmounts}
                      selectedPreset={selectedPreset}
                      onSelectPreset={handleSelectPreset}
                      topupAmount={topupAmount}
                      onTopupAmountChange={handleTopupAmountChange}
                      paymentAmount={paymentAmount}
                      calculating={calculating}
                      onPaymentMethodSelect={handlePaymentMethodSelect}
                      paymentLoading={paymentLoading}
                      redemptionCode={redemptionCode}
                      onRedemptionCodeChange={setRedemptionCode}
                      onRedeem={handleRedeem}
                      redeeming={redeeming}
                      topupLink={topupInfo?.topup_link}
                      paymentTypeForAmount={getCurrentPaymentType}
                      priceRatio={Number(status?.price)}
                      stripeUnitPrice={Number(status?.stripe_unit_price)}
                      onOpenBilling={() => setBillingDialogOpen(true)}
                      creemProducts={topupInfo?.creem_products}
                      enableCreemTopup={topupInfo?.enable_creem_topup}
                      onCreemProductSelect={handleCreemProductSelect}
                      enableWaffoTopup={topupInfo?.enable_waffo_topup}
                      waffoPayMethods={topupInfo?.waffo_pay_methods}
                      onWaffoMethodSelect={handleWaffoMethodSelect}
                      enableWaffoPancakeTopup={
                        topupInfo?.enable_waffo_pancake_topup
                      }
                    />
                  </div>

                  {showReferrals && (
                    <WalletReferrals user={user} onTransferred={refreshUser} />
                  )}
                </div>

                <SubscriptionPlansCard
                  topupInfo={topupInfo}
                  userQuota={user?.quota}
                  onPurchaseSuccess={refreshUser}
                />
              </div>
            )}
            {revealed && <PaymentResourceLinks />}
          </div>
        </SectionPageLayout.Content>
      </SectionPageLayout>

      <PaymentConfirmDialog
        open={confirmDialogOpen}
        onOpenChange={setConfirmDialogOpen}
        onConfirm={handlePaymentConfirm}
        topupAmount={topupAmount}
        paymentAmount={paymentAmount}
        originalAmount={originalAmount}
        paymentMethod={selectedPaymentMethod}
        calculating={calculating}
        processing={processing || waffoProcessing || pancakeProcessing}
        discountRate={getDiscountRate()}
      />

      <BillingHistoryDialog
        open={billingDialogOpen}
        onOpenChange={setBillingDialogOpen}
      />

      <CreemConfirmDialog
        open={creemDialogOpen}
        onOpenChange={setCreemDialogOpen}
        onConfirm={handleCreemConfirm}
        product={selectedCreemProduct}
        processing={creemProcessing}
      />
    </>
  )
}
