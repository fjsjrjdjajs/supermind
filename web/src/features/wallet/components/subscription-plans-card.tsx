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
import { ArrowsClockwiseIcon } from '@phosphor-icons/react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { LongText } from '@/components/long-text'
import {
  StatusBadge,
  dotColorMap,
  textColorMap,
} from '@/components/status-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { updateBillingPreference } from '@/features/subscriptions/api'
import { SubscriptionPurchaseDialog } from '@/features/subscriptions/components/dialogs/subscription-purchase-dialog'
import { PlanResetPeriod } from '@/features/subscriptions/components/plan-reset-period'
import { formatDuration } from '@/features/subscriptions/lib'
import type {
  PlanRecord,
  UserSubscriptionRecord,
} from '@/features/subscriptions/types'
import { toIntlLocale } from '@/i18n/languages'
import { formatUSD, formatQuotaWithCurrency } from '@/lib/currency'
import {
  formatNumber,
  formatQuota,
  formatTimestampToDate,
  formatUnitCount,
} from '@/lib/format'
import { getGroupLabel } from '@/lib/group-options'
import { handleServerError } from '@/lib/handle-server-error'
import { cn } from '@/lib/utils'

import {
  selfSubscriptionQueryOptions,
  subscriptionPlansQueryOptions,
} from '../lib'
import type { PaymentMethod, TopupInfo } from '../types'

const EMPTY_PLANS: PlanRecord[] = []
const EMPTY_SUBSCRIPTIONS: UserSubscriptionRecord[] = []

interface SubscriptionPlansCardProps {
  topupInfo: TopupInfo | null
  userQuota?: number
  onPurchaseSuccess?: () => void | Promise<void>
}

function getEpayMethods(payMethods: PaymentMethod[] = []): PaymentMethod[] {
  return payMethods.filter(
    (m) => m?.type && m.type !== 'stripe' && m.type !== 'creem'
  )
}

function getBillingPreferenceLabel(
  preference: string,
  t: (key: string) => string
): string {
  switch (preference) {
    case 'subscription_first':
      return t('Subscription First')
    case 'wallet_first':
      return t('Wallet First')
    case 'subscription_only':
      return t('Subscription Only')
    case 'wallet_only':
      return t('Wallet Only')
    default:
      return preference
  }
}

export function SubscriptionPlansCard({
  topupInfo,
  userQuota,
  onPurchaseSuccess,
}: SubscriptionPlansCardProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const queryClient = useQueryClient()

  // The wallet page shows this card once both reads have answered, so there
  // is no loading state here; a failed read leaves its part empty.
  const plansQuery = useQuery(subscriptionPlansQueryOptions)
  const subscriptionQuery = useQuery(selfSubscriptionQueryOptions)
  const plans = plansQuery.data ?? EMPTY_PLANS
  const activeSubscriptions =
    subscriptionQuery.data?.subscriptions ?? EMPTY_SUBSCRIPTIONS
  const allSubscriptions =
    subscriptionQuery.data?.all_subscriptions ?? EMPTY_SUBSCRIPTIONS
  const billingPreference =
    subscriptionQuery.data?.billing_preference || 'subscription_first'
  const refetchSubscriptions = subscriptionQuery.refetch
  // Only the refresh button spins; the read on each visit stays quiet.
  const [refreshing, setRefreshing] = useState(false)

  const [section, setSection] = useState<'history' | 'plans'>('history')

  const [purchaseOpen, setPurchaseOpen] = useState(false)
  const [selectedPlan, setSelectedPlan] = useState<PlanRecord | null>(null)

  const enableStripe = !!topupInfo?.enable_stripe_topup
  const enableCreem = !!topupInfo?.enable_creem_topup
  const enableWaffoPancake = !!topupInfo?.enable_waffo_pancake_topup
  const enableOnlineTopUp = !!topupInfo?.enable_online_topup
  const epayMethods = useMemo(
    () => getEpayMethods(topupInfo?.pay_methods),
    [topupInfo?.pay_methods]
  )

  const handleRefresh = async () => {
    setRefreshing(true)
    try {
      await Promise.all([plansQuery.refetch(), refetchSubscriptions()])
    } finally {
      setRefreshing(false)
    }
  }

  const setBillingPreference = (preference: string) => {
    queryClient.setQueryData(selfSubscriptionQueryOptions.queryKey, (data) =>
      data ? { ...data, billing_preference: preference } : data
    )
  }

  const handlePreferenceChange = async (pref: string) => {
    const previous = billingPreference
    // A read still in flight would put the old preference back.
    await queryClient.cancelQueries({
      queryKey: selfSubscriptionQueryOptions.queryKey,
    })
    setBillingPreference(pref)
    try {
      const res = await updateBillingPreference(pref)
      if (res.success) {
        toast.success(t('Updated successfully'))
        const normalized = res.data?.billing_preference || pref
        setBillingPreference(normalized)
      } else {
        handleServerError(res, t('Update failed'))
        setBillingPreference(previous)
      }
    } catch (error) {
      handleServerError(error, t('Request failed'))
      setBillingPreference(previous)
    }
  }

  const cancelledCount = allSubscriptions.filter(
    (sub) => sub.subscription?.status === 'cancelled'
  ).length
  const expiredCount =
    allSubscriptions.length - activeSubscriptions.length - cancelledCount
  const hasActive = activeSubscriptions.length > 0
  const hasAny = allSubscriptions.length > 0
  // Reserve the same preview for both tabs so switching doesn't move the
  // funding form. A single list can shrink to its natural height.
  const previewRows =
    hasAny && plans.length > 0
      ? Math.max(allSubscriptions.length, plans.length)
      : 0
  const subscriptionListClass = cn(
    'focus-ring visible-scrollbar divide-y overflow-y-auto focus-visible:-outline-offset-2 max-xl:max-h-[clamp(16rem,48dvh,24rem)] xl:min-h-full',
    previewRows === 0 && 'xl:max-h-66',
    previewRows === 1 && 'xl:h-32',
    previewRows === 2 && 'xl:h-56',
    previewRows >= 3 && 'xl:h-66'
  )
  let visibleSection = section
  if (!hasAny) visibleSection = 'plans'
  else if (!plans.length) visibleSection = 'history'
  const disablePref = !hasActive
  // Without an active subscription every preference but subscription_only
  // charges the wallet (service/billing_session.go), so the card says that
  // instead of showing a choice that changes nothing. subscription_only keeps
  // the select: it rejects every request until the user picks a wallet option.
  const showPreference = hasActive || billingPreference === 'subscription_only'

  const planPurchaseCountMap = useMemo(() => {
    const map = new Map<number, number>()
    for (const sub of allSubscriptions) {
      const planId = sub?.subscription?.plan_id
      if (!planId) continue
      map.set(planId, (map.get(planId) || 0) + 1)
    }
    return map
  }, [allSubscriptions])

  const planTitleMap = useMemo(() => {
    const map = new Map<number, string>()
    for (const p of plans) {
      if (p?.plan?.id) {
        map.set(p.plan.id, p.plan.title || '')
      }
    }
    return map
  }, [plans])

  // Keep the accepted quote unchanged, but retire a checkout if the plan
  // disappeared while the customer was in another tab.
  if (purchaseOpen && selectedPlan && !planTitleMap.has(selectedPlan.plan.id)) {
    setPurchaseOpen(false)
    setSelectedPlan(null)
  }

  const getRemainingDays = (sub: UserSubscriptionRecord) => {
    const endTime = sub?.subscription?.end_time || 0
    if (!endTime) return 0
    const now = Date.now() / 1000
    return Math.max(0, Math.ceil((endTime - now) / 86400))
  }

  const getUsagePercent = (sub: UserSubscriptionRecord) => {
    const total = Number(sub?.subscription?.amount_total || 0)
    const used = Number(sub?.subscription?.amount_used || 0)
    if (total <= 0) return 0
    return Math.round((used / total) * 100)
  }

  if (plans.length === 0 && !hasAny && !showPreference) {
    return null
  }

  return (
    <>
      <Card className='@container/plans gap-0 py-0'>
        <CardHeader className='border-b py-4 @lg/plans:px-5'>
          <CardTitle>
            {/* Wallet sections are second-level headings under the page title. */}
            <h2>{t('Subscription Plans')}</h2>
          </CardTitle>
          {plans.length > 0 && (
            <CardDescription>
              {t('Subscribe to a plan for model access')}
            </CardDescription>
          )}
        </CardHeader>

        {/* My subscriptions & billing preference */}
        <div className='border-b p-4 @lg/plans:px-5'>
          <div className='flex flex-wrap items-center justify-between gap-2.5 sm:gap-3'>
            <div className='flex min-w-0 flex-1 flex-wrap items-center gap-2'>
              <span className='flex flex-wrap items-center gap-1.5 text-xs font-medium'>
                <span
                  className={cn(
                    'size-1.5 shrink-0 rounded-full',
                    hasActive ? dotColorMap.success : dotColorMap.neutral
                  )}
                  aria-hidden='true'
                />
                {hasActive ? (
                  <span className={cn(textColorMap.success)}>
                    {t('{{count}} active', {
                      count: activeSubscriptions.length,
                    })}
                  </span>
                ) : (
                  <span className='text-muted-foreground'>
                    {t('No Active')}
                  </span>
                )}
                {expiredCount > 0 && (
                  <>
                    <span className='text-subtle-foreground'>·</span>
                    <span className='text-muted-foreground'>
                      {t('{{count}} expired', { count: expiredCount })}
                    </span>
                  </>
                )}
                {cancelledCount > 0 && (
                  <>
                    <span className='text-subtle-foreground'>·</span>
                    <span className='text-muted-foreground'>
                      {t('{{count}} cancelled', { count: cancelledCount })}
                    </span>
                  </>
                )}
              </span>
            </div>
            <div
              className={cn(
                'flex items-center gap-2',
                showPreference && 'w-full sm:w-auto'
              )}
            >
              {showPreference && (
                <Select
                  items={[
                    {
                      value: 'subscription_first',
                      label: getBillingPreferenceLabel('subscription_first', t),
                    },
                    {
                      value: 'wallet_first',
                      label: getBillingPreferenceLabel('wallet_first', t),
                    },
                    {
                      value: 'subscription_only',
                      label: getBillingPreferenceLabel('subscription_only', t),
                    },
                    {
                      value: 'wallet_only',
                      label: getBillingPreferenceLabel('wallet_only', t),
                    },
                  ]}
                  value={billingPreference}
                  onValueChange={(v) => v !== null && handlePreferenceChange(v)}
                >
                  <SelectTrigger
                    aria-label={t('Billing preference')}
                    className='flex-1 sm:min-w-48 sm:flex-none'
                  >
                    <SelectValue>
                      {getBillingPreferenceLabel(billingPreference, t)}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    <SelectGroup>
                      <SelectItem
                        value='subscription_first'
                        disabled={disablePref}
                      >
                        {getBillingPreferenceLabel('subscription_first', t)}
                      </SelectItem>
                      <SelectItem value='wallet_first'>
                        {getBillingPreferenceLabel('wallet_first', t)}
                      </SelectItem>
                      <SelectItem
                        value='subscription_only'
                        disabled={disablePref}
                      >
                        {getBillingPreferenceLabel('subscription_only', t)}
                      </SelectItem>
                      <SelectItem value='wallet_only'>
                        {getBillingPreferenceLabel('wallet_only', t)}
                      </SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              )}
              <Button
                variant='ghost'
                size='icon'
                onClick={handleRefresh}
                disabled={refreshing}
                aria-label={t('Refresh')}
              >
                <ArrowsClockwiseIcon
                  aria-hidden='true'
                  className={`size-3.5 ${refreshing ? 'animate-spin' : ''}`}
                />
              </Button>
            </div>
          </div>

          {!hasActive && (
            <p
              className={cn(
                'mt-2 text-xs',
                showPreference ? 'text-destructive' : 'text-muted-foreground'
              )}
            >
              {showPreference
                ? t(
                    'Billing is set to subscription only and no subscription is active, so requests are rejected. Choose a wallet option to keep them running.'
                  )
                : t(
                    'Requests are paid from the wallet until a subscription is active.'
                  )}
            </p>
          )}
        </div>

        <Tabs
          value={visibleSection}
          onValueChange={(value) =>
            setSection(value === 'plans' ? 'plans' : 'history')
          }
          className='gap-0 xl:grow'
        >
          <TabsList
            aria-label={t('Subscription Plans')}
            variant='line'
            className='mx-4 mt-2 min-h-8 max-w-[calc(100%-2rem)] group-data-horizontal/tabs:h-auto @lg/plans:mx-5'
          >
            <TabsTrigger
              value='history'
              disabled={!hasAny}
              className='min-w-0 flex-auto whitespace-normal'
            >
              {t('My Subscriptions')}{' '}
              <Badge>{formatNumber(allSubscriptions.length, locale)}</Badge>
            </TabsTrigger>
            <TabsTrigger
              value='plans'
              disabled={!plans.length && hasAny}
              className='min-w-0 flex-auto whitespace-normal'
            >
              {t('Available plans')}{' '}
              <Badge>{formatNumber(plans.length, locale)}</Badge>
            </TabsTrigger>
          </TabsList>
          <TabsContent
            value='history'
            className='mt-2 border-t px-4 @lg/plans:px-5'
          >
            <ul
              aria-label={t('My Subscriptions')}
              tabIndex={0}
              className={subscriptionListClass}
            >
              {allSubscriptions.map((sub) => {
                const subscription = sub.subscription
                const totalAmount = Number(subscription?.amount_total || 0)
                const usedAmount = Number(subscription?.amount_used || 0)
                const remainAmount =
                  totalAmount > 0 ? Math.max(0, totalAmount - usedAmount) : 0
                // Settlement may charge the last request of a period past
                // the plan total; that overage is shown, not hidden.
                const overageAmount =
                  totalAmount > 0 ? Math.max(0, usedAmount - totalAmount) : 0
                const planTitle = planTitleMap.get(subscription?.plan_id) || ''
                const remainDays = getRemainingDays(sub)
                const usagePercent = getUsagePercent(sub)
                const now = Date.now() / 1000
                const isExpired = (subscription?.end_time || 0) < now
                const isCancelled = subscription?.status === 'cancelled'
                const isActive = subscription?.status === 'active' && !isExpired
                const nextResetTime = subscription?.next_reset_time ?? 0
                let statusBadge = (
                  <StatusBadge
                    label={t('Expired')}
                    variant='neutral'
                    copyable={false}
                  />
                )
                if (isActive) {
                  statusBadge = (
                    <StatusBadge
                      label={t('Active')}
                      variant='success'
                      copyable={false}
                    />
                  )
                } else if (isCancelled) {
                  statusBadge = (
                    <StatusBadge
                      label={t('Cancelled')}
                      variant='neutral'
                      copyable={false}
                    />
                  )
                }

                // The tooltip gives the amounts unabbreviated, at the precision
                // of the usage logs.
                const exactAmount = {
                  digitsLarge: 4,
                  digitsSmall: 6,
                  abbreviate: false,
                  locale,
                }

                let endTimeLabel = t('Expired at')
                if (isActive) {
                  endTimeLabel = t('Until')
                } else if (isCancelled) {
                  endTimeLabel = t('Cancelled at')
                }

                return (
                  <li key={subscription?.id} className='py-3 text-xs'>
                    <div className='flex flex-wrap items-center justify-between gap-2'>
                      <div className='flex min-w-0 flex-wrap items-center gap-2'>
                        {planTitle && (
                          <LongText className='max-w-full min-w-0 font-medium'>
                            {planTitle}
                          </LongText>
                        )}
                        <span className='font-medium'>
                          {t('Subscription')} #{subscription?.id}
                        </span>
                        {statusBadge}
                      </div>
                      {isActive && (
                        <span className='text-muted-foreground'>
                          {t('{{duration}} remaining', {
                            duration: formatUnitCount(
                              remainDays,
                              'day',
                              locale
                            ),
                          })}
                        </span>
                      )}
                    </div>
                    <div className='text-muted-foreground mt-1.5'>
                      {endTimeLabel}{' '}
                      {formatTimestampToDate(subscription?.end_time)}
                    </div>
                    {isActive && nextResetTime > 0 && (
                      <div className='text-muted-foreground mt-1'>
                        {t('Next reset')}:{' '}
                        {formatTimestampToDate(nextResetTime)}
                      </div>
                    )}
                    <div className='text-muted-foreground mt-1'>
                      {t('Plan allowance')}:{' '}
                      {totalAmount > 0 ? (
                        <Tooltip>
                          <TooltipTrigger
                            render={<span className='cursor-help' />}
                          >
                            {formatQuota(usedAmount)}/{formatQuota(totalAmount)}{' '}
                            · {t('Remaining')} {formatQuota(remainAmount)}
                          </TooltipTrigger>
                          <TooltipContent>
                            {formatQuotaWithCurrency(usedAmount, exactAmount)}/
                            {formatQuotaWithCurrency(totalAmount, exactAmount)}{' '}
                            · {t('Remaining')}{' '}
                            {formatQuotaWithCurrency(remainAmount, exactAmount)}
                          </TooltipContent>
                        </Tooltip>
                      ) : (
                        t('Unlimited')
                      )}
                      {totalAmount > 0 && (
                        <span className='ml-2'>
                          {t('Used')} {usagePercent}%
                        </span>
                      )}
                      {overageAmount > 0 && (
                        <span className='text-destructive ml-2 font-medium'>
                          {t('Over the plan allowance by {{amount}}', {
                            amount: formatQuota(overageAmount),
                          })}
                        </span>
                      )}
                    </div>
                    {totalAmount > 0 && isActive && (
                      <Progress
                        value={Math.min(usagePercent, 100)}
                        className='mt-2 h-1.5'
                      />
                    )}
                  </li>
                )
              })}
            </ul>
          </TabsContent>
          <TabsContent value='plans' className='mt-2 border-t'>
            {plans.length > 0 ? (
              <ul
                id='wallet-plan-list'
                aria-label={t('Subscription Plans')}
                tabIndex={0}
                className={subscriptionListClass}
              >
                {plans.map((p, index) => {
                  const plan = p?.plan
                  if (!plan) return null
                  const totalAmount = Number(plan.total_amount || 0)
                  const price = formatUSD(
                    Number(plan.price_amount || 0),
                    locale
                  )
                  const limit = Number(plan.max_purchase_per_user || 0)
                  const count = planPurchaseCountMap.get(plan.id) || 0
                  const reached = limit > 0 && count >= limit

                  return (
                    <li
                      key={plan.id}
                      className='grid gap-3 p-4 @lg/plans:grid-cols-[minmax(0,1fr)_auto] @lg/plans:items-center @lg/plans:gap-6 @lg/plans:px-5'
                    >
                      <div className='flex min-w-0 flex-col gap-1.5'>
                        <div className='flex min-w-0 items-center gap-2 @max-sm/plans:flex-wrap'>
                          <h3 className='text-ui max-w-full min-w-0 font-semibold'>
                            <LongText>
                              {plan.title || t('Subscription Plans')}
                            </LongText>
                          </h3>
                          {index === 0 && plans.length > 1 && !reached && (
                            <StatusBadge
                              variant='info'
                              copyable={false}
                              className='shrink-0'
                            >
                              {t('Recommended')}
                            </StatusBadge>
                          )}
                        </div>
                        {plan.subtitle && (
                          <LongText
                            lines={2}
                            className='text-muted-foreground text-xs'
                          >
                            {plan.subtitle}
                          </LongText>
                        )}
                        <ul className='text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs *:min-w-0 *:wrap-anywhere'>
                          <li>
                            {t('Validity Period')}:{' '}
                            {formatDuration(plan, locale)}
                          </li>
                          {plan.quota_reset_period &&
                            plan.quota_reset_period !== 'never' && (
                              <li>
                                {t('Reset Period')}:{' '}
                                <PlanResetPeriod plan={plan} />
                              </li>
                            )}
                          <li>
                            {t('Plan allowance')}:{' '}
                            {totalAmount > 0
                              ? formatQuota(totalAmount)
                              : t('Unlimited')}
                          </li>
                          {limit > 0 && (
                            <li>
                              {t('Purchase Limit')}: {limit}
                            </li>
                          )}
                          {plan.upgrade_group && (
                            <li>
                              {t('Upgrade Group')}:{' '}
                              {getGroupLabel(plan.upgrade_group, t)}
                            </li>
                          )}
                        </ul>
                      </div>

                      <div className='flex flex-wrap items-center justify-between gap-2 @lg/plans:justify-end @lg/plans:gap-4'>
                        <span className='font-mono text-lg font-semibold wrap-anywhere tabular-nums'>
                          {price}
                        </span>
                        {reached ? (
                          <Tooltip>
                            <TooltipTrigger
                              render={<div className='ms-auto' />}
                            >
                              <Button variant='outline' disabled>
                                {t('Limit Reached')}
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>
                              {t('Purchase limit reached')} ({count}/{limit})
                            </TooltipContent>
                          </Tooltip>
                        ) : (
                          <Button
                            variant='outline'
                            className='ms-auto'
                            onClick={() => {
                              setSelectedPlan(p)
                              setPurchaseOpen(true)
                            }}
                          >
                            {t('Subscribe Now')}
                          </Button>
                        )}
                      </div>
                    </li>
                  )
                })}
              </ul>
            ) : (
              <p className='text-muted-foreground p-4 text-center text-sm'>
                {t('No plans available')}
              </p>
            )}
          </TabsContent>
        </Tabs>
      </Card>

      <SubscriptionPurchaseDialog
        open={purchaseOpen}
        onOpenChange={(open) => {
          setPurchaseOpen(open)
          if (!open) {
            void refetchSubscriptions()
          }
        }}
        onPlanChanged={() => {
          // A failed refresh must not offer the rejected quote again.
          setSelectedPlan(null)
          queryClient.setQueryData(
            subscriptionPlansQueryOptions.queryKey,
            (current) =>
              current?.filter(({ plan }) => plan.id !== selectedPlan?.plan.id)
          )
          void plansQuery.refetch()
        }}
        plan={selectedPlan}
        enableStripe={enableStripe}
        enableCreem={enableCreem}
        enableWaffoPancake={enableWaffoPancake}
        enableOnlineTopUp={enableOnlineTopUp}
        epayMethods={epayMethods}
        userQuota={userQuota}
        onPurchaseSuccess={onPurchaseSuccess}
        purchaseLimit={
          selectedPlan?.plan?.max_purchase_per_user
            ? Number(selectedPlan.plan.max_purchase_per_user)
            : undefined
        }
        purchaseCount={
          selectedPlan?.plan?.id
            ? planPurchaseCountMap.get(selectedPlan.plan.id)
            : undefined
        }
      />
    </>
  )
}
