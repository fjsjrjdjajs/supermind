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
import i18next from 'i18next'
import { useState, useCallback, useRef } from 'react'
import { toast } from 'sonner'

import { handleServerError } from '@/lib/handle-server-error'

import {
  calculateAmount,
  calculateStripeAmount,
  calculateWaffoAmount,
  calculateWaffoPancakeAmount,
  requestPayment,
  requestStripePayment,
  isApiSuccess,
} from '../api'
import {
  getPaymentErrorTranslation,
  isValidTopupAmount,
  isStripePayment,
  isWaffoPayment,
  isWaffoPancakePayment,
  submitPaymentForm,
} from '../lib'
import type { AmountRequest, AmountResponse } from '../types'

// ============================================================================
// Payment Hook
// ============================================================================

type AmountCalculator = (request: AmountRequest) => Promise<AmountResponse>

export interface PaymentAmountCalculators {
  regular: AmountCalculator
  stripe: AmountCalculator
  waffo: AmountCalculator
  waffoPancake: AmountCalculator
}

const defaultPaymentAmountCalculators: PaymentAmountCalculators = {
  regular: calculateAmount,
  stripe: calculateStripeAmount,
  waffo: calculateWaffoAmount,
  waffoPancake: calculateWaffoPancakeAmount,
}

interface PaymentQuote {
  amount: number
  quotedMoney?: string
  originalAmount?: number
}

export async function requestPaymentAmount(
  topupAmount: number,
  paymentType: string,
  calculators: PaymentAmountCalculators = defaultPaymentAmountCalculators
): Promise<PaymentQuote> {
  let calculator = calculators.regular
  if (isStripePayment(paymentType)) {
    calculator = calculators.stripe
  } else if (isWaffoPayment(paymentType)) {
    calculator = calculators.waffo
  } else if (isWaffoPancakePayment(paymentType)) {
    calculator = calculators.waffoPancake
  }

  const response = await calculator({ amount: topupAmount })
  const amount = Number(response.data)
  if (!isApiSuccess(response) || !Number.isFinite(amount) || amount <= 0) {
    throw new Error(
      getPaymentErrorTranslation(response) ||
        i18next.t('Payment request failed')
    )
  }
  const original = Number(response.original_amount)
  return {
    amount,
    quotedMoney: response.data,
    originalAmount:
      Number.isFinite(original) && original > 0 ? original : undefined,
  }
}

export function usePayment() {
  const [quote, setQuote] = useState<PaymentQuote | null>(null)
  const [calculating, setCalculating] = useState(false)
  const [processing, setProcessing] = useState(false)
  const latestQuote = useRef(0)
  const [confirmDialogOpen, setConfirmDialogOpen] = useState(false)

  // Both edits and opening the confirmation request a price. A late reply
  // must not change the displayed charge or open an obsolete confirmation.
  const calculatePaymentAmount = useCallback(
    async (topupAmount: number, paymentType: string, confirming = false) => {
      const request = ++latestQuote.current
      if (!isValidTopupAmount(topupAmount)) {
        setQuote({ amount: 0 })
        setCalculating(false)
        setConfirmDialogOpen(false)
        return
      }
      setCalculating(true)
      try {
        const next = await requestPaymentAmount(topupAmount, paymentType)
        if (request !== latestQuote.current) return
        setQuote(next)
        if (confirming) setConfirmDialogOpen(true)
      } catch (error) {
        if (request !== latestQuote.current) return
        setQuote({ amount: 0 })
        if (confirming) {
          handleServerError(error, i18next.t('Payment request failed'))
        }
      } finally {
        if (request === latestQuote.current) setCalculating(false)
      }
    },
    []
  )

  // Process payment
  const processPayment = useCallback(
    async (topupAmount: number, paymentType: string) => {
      try {
        setProcessing(true)

        const isStripe = isStripePayment(paymentType)
        const amount = Math.floor(topupAmount)

        const response = isStripe
          ? await requestStripePayment({
              amount,
              payment_method: 'stripe',
            })
          : await requestPayment({
              amount,
              payment_method: paymentType,
              expected_money: quote?.quotedMoney,
            })

        if (!isApiSuccess(response)) {
          handleServerError(response, i18next.t('Payment request failed'))
          if (!isStripe) {
            // A rejected Epay order can mean the price changed during review.
            // Refresh only the preview and require a new confirmation.
            setConfirmDialogOpen(false)
            void calculatePaymentAmount(topupAmount, paymentType)
          }
          return false
        }

        // Handle Stripe payment
        if (isStripe && response.data?.pay_link) {
          window.open(response.data.pay_link as string, '_blank')
          toast.success(i18next.t('Redirecting to payment page...'))
          return true
        }

        // Handle non-Stripe payment
        if (!isStripe && response.data) {
          const url = (response as unknown as { url?: string }).url
          if (url) {
            submitPaymentForm(url, response.data)
            toast.success(i18next.t('Redirecting to payment page...'))
            return true
          }
        }

        return false
      } catch (error) {
        handleServerError(error, i18next.t('Payment request failed'))
        return false
      } finally {
        setProcessing(false)
      }
    },
    [calculatePaymentAmount, quote?.quotedMoney]
  )

  return {
    amount: quote?.amount ?? 0,
    originalAmount: quote?.originalAmount,
    calculating: calculating || quote === null,
    processing,
    calculatePaymentAmount,
    processPayment,
    confirmDialogOpen,
    setConfirmDialogOpen,
  }
}
