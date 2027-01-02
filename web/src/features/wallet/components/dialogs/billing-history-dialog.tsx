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
  MagnifyingGlassIcon,
  CaretLeftIcon,
  CaretRightIcon,
} from '@phosphor-icons/react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { Dialog } from '@/components/dialog'
import { ErrorState } from '@/components/error-state'
import { StatusBadge } from '@/components/status-badge'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { toIntlLocale } from '@/i18n/languages'
import { formatCurrencyFromUSD } from '@/lib/currency'
import { formatNumber, formatWalletAmount } from '@/lib/format'
import { useAuthStore } from '@/stores/auth-store'

import { useBillingHistory } from '../../hooks/use-billing-history'
import {
  formatOrderPayment,
  getStatusConfig,
  getPaymentMethodName,
  formatTimestamp,
} from '../../lib/billing'
import { PlategaCheck } from '../platega-payment'

interface BillingHistoryDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function BillingHistoryDialog(props: BillingHistoryDialogProps) {
  // Start with a clean history and confirmation dialog after an account or
  // role change. Normal close/reopen keeps the page and search in place.
  const scope = useAuthStore(
    ({ auth: { user } }) => `${user?.id}:${user?.role}`
  )
  return <AccountBillingHistory key={scope} {...props} />
}

function AccountBillingHistory({
  open,
  onOpenChange,
}: BillingHistoryDialogProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const accountId = useAuthStore(({ auth }) => auth.user?.id)
  const {
    records,
    total,
    page,
    pageSize,
    keyword,
    loading,
    loaded,
    failed,
    completing,
    isAdmin,
    handlePageChange,
    handlePageSizeChange,
    handleSearch,
    handleCompleteOrder,
    refresh,
    refreshAfterVerification,
  } = useBillingHistory({ enabled: open })

  const [confirmTradeNo, setConfirmTradeNo] = useState<string | null>(null)

  const pageSizes = [
    { value: '10', label: t('10 / page') },
    { value: '20', label: t('20 / page') },
    { value: '50', label: t('50 / page') },
    { value: '100', label: t('100 / page') },
  ]
  const totalPages = Math.ceil(total / pageSize)

  const handleConfirmComplete = async () => {
    if (confirmTradeNo) {
      const success = await handleCompleteOrder(confirmTradeNo)
      if (success) {
        setConfirmTradeNo(null)
      }
    }
  }

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={onOpenChange}
        title={t('Order History')}
        description={t(
          'View your topup transaction records and payment history'
        )}
        contentClassName='flex max-h-(--dialog-available-height) flex-col max-sm:w-screen max-sm:max-w-none max-sm:rounded-none max-sm:p-4 sm:max-w-4xl'
        contentHeight='auto'
        bodyClassName='space-y-3'
      >
        <div className='min-h-0 space-y-3'>
          {/* Search and Filter Bar */}
          <div className='flex flex-col gap-2 sm:flex-row sm:items-center'>
            <div className='relative min-w-0 sm:flex-1'>
              <MagnifyingGlassIcon className='text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2' />
              <Input
                aria-label={t('Search by order number')}
                placeholder={t('Search by order number')}
                value={keyword}
                onChange={(e) => handleSearch(e.target.value)}
                className='h-9 pl-10'
              />
            </div>
            <Select
              items={pageSizes}
              value={pageSize.toString()}
              onValueChange={(value) =>
                value !== null && handlePageSizeChange(Number.parseInt(value))
              }
            >
              <SelectTrigger
                aria-label={t('Rows per page')}
                className='shrink-0 tabular-nums data-[size=default]:h-9 max-sm:w-full'
              >
                <SelectValue className='min-w-max' />
              </SelectTrigger>
              <SelectContent className='min-w-max' alignItemWithTrigger={false}>
                <SelectGroup>
                  {pageSizes.map(({ value, label }) => (
                    <SelectItem key={value} value={value}>
                      <span className='whitespace-nowrap'>{label}</span>
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>

          {/* Records List: the records or the empty state stay until the
              next answer arrives, so a page, page size or search change
              swaps them in place. There is no skeleton. */}
          <div
            aria-busy={loading}
            className='max-h-[min(54vh,520px)] overflow-y-auto pr-1'
          >
            {/* Until the first answer, a still box as tall as the empty
                state: no skeleton pulse, and no jump when it arrives. */}
            {failed ? (
              <ErrorState
                className='min-h-40'
                title={t('Failed to load billing history')}
                onRetry={loading ? undefined : refresh}
              />
            ) : (
              !loaded && <div className='min-h-40' />
            )}
            {loaded && records.length === 0 && (
              <div className='text-muted-foreground flex min-h-40 flex-col items-center justify-center py-10 text-center'>
                <p className='text-sm font-medium'>
                  {keyword
                    ? t('No matching orders')
                    : t('No billing records found')}
                </p>
                {keyword ? (
                  <Button
                    size='sm'
                    variant='link'
                    onClick={() => handleSearch('')}
                  >
                    {t('Clear search')}
                  </Button>
                ) : (
                  <p className='mt-1 text-xs'>
                    {t('Your transaction history will appear here')}
                  </p>
                )}
              </div>
            )}
            {records.length > 0 && (
              <div className='space-y-3'>
                {records.map((record) => {
                  const statusConfig = getStatusConfig(record.status)
                  const platega = record.payment_provider === 'platega'
                  const underReview = platega && record.status === 'disputed'
                  const payment = formatOrderPayment(
                    record.money,
                    record.payment_currency || (platega ? 'RUB' : undefined),
                    locale
                  )
                  // Creem and Platega store the wallet credit in quota units.
                  // The captured payment has its own currency, even when a
                  // subscription settled without adding money to the wallet.
                  const exactCredit =
                    platega || record.payment_provider === 'creem'
                      ? formatWalletAmount(record.amount, locale, 6)
                      : formatCurrencyFromUSD(record.amount, {
                          locale,
                          digitsLarge: 2,
                          digitsSmall: 2,
                          abbreviate: false,
                        })
                  // Platega's preview rounds the ruble conversion. Keep its
                  // display consistent and expose the exact wallet value too.
                  const credit = platega
                    ? formatWalletAmount(record.amount, locale)
                    : exactCredit
                  let creditLabel = t('Topup Amount')
                  if (record.status === 'success') {
                    creditLabel = t('Balance credit')
                  } else if (
                    record.status === 'refunded' ||
                    record.status === 'partially_refunded' ||
                    record.status === 'refund_review'
                  ) {
                    creditLabel = t('Original credit')
                  }
                  return (
                    <div
                      key={record.id}
                      className='@container/order rounded-lg border p-3 sm:p-4'
                    >
                      <div className='grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1'>
                        <div className='col-span-full flex min-w-0 items-center justify-between gap-2 @min-[31rem]/order:col-span-1 @min-[31rem]/order:justify-start'>
                          <code className='text-foreground min-w-0 font-mono text-xs text-balance break-all @sm/order:text-sm'>
                            {record.trade_no}
                          </code>
                          <CopyButton
                            value={record.trade_no}
                            className='size-6 shrink-0'
                            iconClassName='size-3'
                            aria-label={`${t('Copy order number')}: ${record.trade_no}`}
                          />
                        </div>
                        <div className='text-muted-foreground col-span-full row-start-2 flex flex-wrap items-center gap-2 text-xs @max-[31rem]/order:contents'>
                          <span className='row-start-2'>
                            {formatTimestamp(record.create_time)}
                          </span>
                          {isAdmin && record.user_id != null && (
                            <StatusBadge
                              className='col-span-full row-start-3 h-auto justify-self-start [&>span]:whitespace-normal'
                              label={`${t('User ID')}: ${record.user_id}`}
                              variant='neutral'
                              size='sm'
                              copyText={String(record.user_id)}
                            />
                          )}
                        </div>
                        <StatusBadge
                          className='col-start-2 row-start-2 h-auto max-w-44 justify-self-end @min-[31rem]/order:row-start-1 @min-[31rem]/order:max-w-56 [&>span]:whitespace-normal'
                          label={t(statusConfig.label)}
                          aria-describedby={
                            underReview
                              ? `payment-review-${record.id}`
                              : undefined
                          }
                          variant={statusConfig.variant}
                          showDot
                          copyable={false}
                        />
                      </div>

                      {underReview && (
                        <p
                          id={`payment-review-${record.id}`}
                          className='text-muted-foreground mt-2 text-xs'
                        >
                          {t(
                            'We’re checking this payment automatically. Please don’t pay again.'
                          )}
                        </p>
                      )}

                      <dl className='mt-3 grid grid-cols-2 gap-x-3 gap-y-1 wrap-anywhere sm:mt-4 sm:grid-cols-3 sm:gap-x-4'>
                        <div className='min-w-0 max-sm:col-span-full max-sm:mb-1.5 max-sm:flex max-sm:flex-wrap max-sm:items-baseline max-sm:justify-between max-sm:gap-x-2 sm:row-span-2 sm:grid sm:grid-rows-subgrid'>
                          <dt className='text-muted-foreground text-xs'>
                            {t('Payment Method')}
                          </dt>
                          <dd className='text-sm font-medium'>
                            {getPaymentMethodName(record.payment_method, t)}
                          </dd>
                        </div>
                        <div className='row-span-2 grid min-w-0 grid-rows-subgrid'>
                          <dt className='text-muted-foreground text-xs'>
                            {creditLabel}
                          </dt>
                          <dd
                            className='text-sm font-semibold tabular-nums'
                            title={
                              credit !== exactCredit ? exactCredit : undefined
                            }
                          >
                            {credit}
                          </dd>
                        </div>
                        <div className='row-span-2 grid min-w-0 grid-rows-subgrid'>
                          <dt className='text-muted-foreground text-xs'>
                            {t('Payment')}
                          </dt>
                          <dd className='text-sm font-semibold tabular-nums'>
                            {payment ?? formatNumber(record.money, locale)}
                            {payment === null && (
                              <span className='text-muted-foreground block text-xs font-normal'>
                                {t('Currency not recorded')}
                              </span>
                            )}
                          </dd>
                        </div>
                      </dl>

                      {/* Admin history includes other buyers. Only the owner can
                          ask Platega to verify a pending payment. */}
                      {platega &&
                        (!isAdmin || record.user_id === accountId) &&
                        record.status === 'pending' && (
                          <div className='mt-4 flex justify-end'>
                            <PlategaCheck
                              trade={record.trade_no}
                              refresh={refreshAfterVerification}
                            />
                          </div>
                        )}
                      {isAdmin && !platega && record.status === 'pending' && (
                        <div className='mt-4 flex justify-end'>
                          <Button
                            size='sm'
                            variant='outline'
                            onClick={() => setConfirmTradeNo(record.trade_no)}
                            disabled={completing}
                          >
                            {t('Complete Order')}
                          </Button>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {/* Keyboard focus stays on the page button that was pressed: the
              pagination stays mounted while the next page loads (the hook
              keeps the previous records until then), and with several pages a
              page button at either end stays focusable instead of being
              natively disabled. */}
          {records.length > 0 && (
            <div className='flex flex-col items-center gap-3 border-t pt-4 sm:flex-row sm:items-center sm:justify-between'>
              <div className='text-muted-foreground text-xs sm:text-sm'>
                {t('Showing')} {(page - 1) * pageSize + 1}-
                {Math.min(page * pageSize, total)} {t('of')} {total}
              </div>
              <nav aria-label={t('Page')} className='flex items-center gap-2'>
                <Button
                  variant='outline'
                  size='sm'
                  onClick={() => handlePageChange(page - 1)}
                  disabled={page <= 1}
                  focusableWhenDisabled={totalPages > 1}
                  className='size-8 p-0 data-disabled:pointer-events-none data-disabled:opacity-50'
                  aria-label={t('Go to previous page')}
                >
                  <CaretLeftIcon className='size-4' />
                </Button>
                <div
                  className='text-muted-foreground flex items-center gap-1 text-sm'
                  aria-live='polite'
                  aria-atomic='true'
                >
                  <span className='font-medium'>{page}</span>
                  <span>/</span>
                  <span>{totalPages}</span>
                </div>
                <Button
                  variant='outline'
                  size='sm'
                  onClick={() => handlePageChange(page + 1)}
                  disabled={page >= totalPages}
                  focusableWhenDisabled={totalPages > 1}
                  className='size-8 p-0 data-disabled:pointer-events-none data-disabled:opacity-50'
                  aria-label={t('Go to next page')}
                >
                  <CaretRightIcon className='size-4' />
                </Button>
              </nav>
            </div>
          )}
        </div>
      </Dialog>

      {/* Confirm Complete Order Dialog */}
      <AlertDialog
        open={!!confirmTradeNo}
        onOpenChange={(open) => !open && setConfirmTradeNo(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('Complete Order')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t(
                'Are you sure you want to manually complete this order? The order amount will be added to the user’s balance.'
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={completing}>
              {t('Cancel')}
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handleConfirmComplete}
              disabled={completing}
            >
              {completing ? t('Processing...') : t('Confirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
