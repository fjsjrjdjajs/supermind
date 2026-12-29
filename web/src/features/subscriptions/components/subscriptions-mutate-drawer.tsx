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
import { zodResolver } from '@hookform/resolvers/zod'
import {
  CalendarCheckIcon,
  CreditCardIcon,
  ArrowsClockwiseIcon,
  SlidersHorizontalIcon,
} from '@phosphor-icons/react'
import { useCallback, useEffect, useState } from 'react'
import { useForm, type Resolver } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { DraftNumberInput } from '@/components/draft-number-input'
import {
  SideDrawerSection,
  sideDrawerContentClassName,
  sideDrawerFooterClassName,
  sideDrawerFormClassName,
  sideDrawerHeaderClassName,
  sideDrawerSwitchItemClassName,
} from '@/components/drawer-layout'
import { Button } from '@/components/ui/button'
import { Combobox } from '@/components/ui/combobox'
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { IconBadge } from '@/components/ui/icon-badge'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import { getPaymentErrorTranslation } from '@/features/wallet/lib/payment'
import { useDialogRequest } from '@/hooks/use-dialog-request'
import { getCurrencyDisplay, getCurrencyLabel } from '@/lib/currency'
import { getGroupOptions } from '@/lib/group-options'
import { handleServerError } from '@/lib/handle-server-error'
import { getRecordSubmitLabel } from '@/lib/record-submit-label'

import {
  createPlan,
  updatePlan,
  getGroups,
  createWaffoPancakeSubscriptionProduct,
  listWaffoPancakeSubscriptionProductOptions,
} from '../api'
import {
  getDurationUnitOptions,
  getResetPeriodOptions,
  PLAN_MAX_PRICE,
  PLAN_TEXT_LIMITS,
} from '../constants'
import {
  getPlanFormSchema,
  PLAN_FORM_DEFAULTS,
  planToFormValues,
  formValuesToPlanPayload,
  type PlanFormValues,
} from '../lib'
import type { PlanRecord } from '../types'
import { useSubscriptions } from './subscriptions-provider'

// These popups contain only options. The search field stays in the drawer.
const planOptionsPopupClass =
  '[&_[data-slot=combobox-list]]:max-h-[min(--spacing(63),calc(var(--available-height)-2px))]'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  currentRow?: PlanRecord
}

export function SubscriptionsMutateDrawer({
  open,
  onOpenChange,
  currentRow,
}: Props) {
  const { t } = useTranslation()
  const isEdit = !!currentRow?.plan?.id
  const { triggerRefresh } = useSubscriptions()
  const { meta: currencyMeta } = getCurrencyDisplay()
  const tokensOnly = currencyMeta.kind === 'tokens'
  const currencyLabel = getCurrencyLabel()
  const [pending, setPending] = useState<'plan' | 'product' | null>(null)
  const [confirmClose, setConfirmClose] = useState(false)
  const busy = pending !== null
  const beginWrite = useDialogRequest(open, currentRow?.plan?.id)
  const beginCatalog = useDialogRequest(open, currentRow?.plan?.id)
  const [groupNames, setGroupNames] = useState<string[]>([])
  const [pancakeProducts, setPancakeProducts] = useState<
    { id: string; name: string; status: string }[]
  >([])

  const schema = getPlanFormSchema(t, isEdit ? currentRow?.plan : undefined)
  const form = useForm<PlanFormValues>({
    resolver: zodResolver(schema) as unknown as Resolver<PlanFormValues>,
    defaultValues: PLAN_FORM_DEFAULTS,
  })

  const loadProducts = useCallback(async () => {
    const isCurrent = beginCatalog()
    try {
      const response = await listWaffoPancakeSubscriptionProductOptions()
      if (!isCurrent()) return
      if (
        response.message === 'success' &&
        Array.isArray(response.data?.products)
      ) {
        setPancakeProducts(response.data.products)
      }
    } catch {
      // The form can use the current product ID even when the catalog is unavailable.
    }
  }, [beginCatalog])

  useEffect(() => {
    if (!open) return
    setPending(null)
    setConfirmClose(false)
    form.reset(
      currentRow?.plan ? planToFormValues(currentRow.plan) : PLAN_FORM_DEFAULTS
    )
    setPancakeProducts([])
    void loadProducts()
    let active = true
    getGroups()
      .then((res) => {
        if (!active) return
        if (res.success) {
          setGroupNames((res.data ?? []).filter((group) => group !== ''))
        } else {
          handleServerError(res)
        }
      })
      .catch((error) => {
        if (active) handleServerError(error)
      })
    return () => {
      active = false
    }
  }, [open, currentRow, form, loadProducts])

  const durationUnit = form.watch('duration_unit')
  const resetPeriod = form.watch('quota_reset_period')
  const productName = form.watch('title').trim()
  const planPrice = form.watch('price_amount')
  const productAmount = planPrice.toFixed(2)
  const pancakeCreateReady =
    productName.length > 0 &&
    [...productName].length <= PLAN_TEXT_LIMITS.title &&
    planPrice <= PLAN_MAX_PRICE &&
    Number(productAmount) > 0

  const onSubmit = async (values: PlanFormValues) => {
    if (busy) return
    const isCurrent = beginWrite()
    setPending('plan')
    try {
      const payload = formValuesToPlanPayload(
        values,
        isEdit &&
          values.total_amount === form.formState.defaultValues?.total_amount
          ? currentRow?.plan.total_amount
          : undefined
      )
      const res = currentRow?.plan?.id
        ? await updatePlan(currentRow.plan.id, payload)
        : await createPlan(payload)
      if (res.success) triggerRefresh()
      if (!isCurrent()) return
      if (!res.success) {
        handleServerError(res)
        return
      }
      toast.success(isEdit ? t('Update succeeded') : t('Create succeeded'))
      onOpenChange(false)
    } catch (error) {
      if (isCurrent()) handleServerError(error, t('Request failed'))
    } finally {
      if (isCurrent()) {
        setPending(null)
        setConfirmClose(false)
      }
    }
  }

  // Mints a Pancake OnetimeProduct (not SubscriptionProduct — see
  // controller) using persisted creds + the form's title/price, then
  // pins the returned PROD_ ID into the form field.
  const handleCreatePancakeProduct = async () => {
    if (!pancakeCreateReady || busy) return
    const isCurrent = beginWrite()
    setPending('product')
    try {
      const res = await createWaffoPancakeSubscriptionProduct({
        name: productName,
        amount: productAmount,
      })
      if (!isCurrent()) return
      if (res.message === 'success' && res.data?.product_id) {
        form.setValue('waffo_pancake_product_id', res.data.product_id, {
          shouldDirty: true,
        })
        void loadProducts()
        toast.success(
          `${t('Waffo Pancake product created')}: ${res.data.product_id}`
        )
      } else {
        const reason =
          getPaymentErrorTranslation(res) ??
          (typeof res.data === 'string' ? res.data : undefined)
        handleServerError(res.data, undefined, {
          title: reason
            ? `${t('Waffo Pancake product creation failed')}: ${reason}`
            : t('Waffo Pancake product creation failed'),
        })
      }
    } catch (err) {
      if (!isCurrent()) return
      handleServerError(
        err,
        `${t('Waffo Pancake product creation failed')}: ${err instanceof Error ? err.message : String(err)}`
      )
    } finally {
      if (isCurrent()) {
        setPending(null)
        setConfirmClose(false)
      }
    }
  }

  const isDirty = form.formState.isDirty
  const durationUnitOpts = getDurationUnitOptions(t)
  const resetPeriodOpts = getResetPeriodOptions(t)

  return (
    <Sheet
      open={open}
      onOpenChange={(nextOpen) => {
        if (nextOpen) return
        if (busy || isDirty) setConfirmClose(true)
        else onOpenChange(false)
      }}
    >
      <SheetContent className={sideDrawerContentClassName('sm:max-w-[600px]')}>
        <SheetHeader className={sideDrawerHeaderClassName()}>
          <SheetTitle>
            {isEdit ? t('Update plan info') : t('Create new subscription plan')}
          </SheetTitle>
          <SheetDescription>
            {isEdit
              ? t('Modify existing subscription plan configuration')
              : t(
                  'Fill in the following info to create a new subscription plan'
                )}
          </SheetDescription>
        </SheetHeader>
        <Form {...form}>
          <form
            inert={busy}
            aria-busy={busy}
            id='subscription-form'
            onSubmit={form.handleSubmit(onSubmit)}
            className={sideDrawerFormClassName()}
          >
            {/* Basic Info */}
            <SideDrawerSection>
              <h3 className='text-ui flex items-center gap-2 font-semibold'>
                <IconBadge tone='neutral' size='xs'>
                  <SlidersHorizontalIcon />
                </IconBadge>
                {t('Basic Info')}
              </h3>

              {(['title', 'subtitle'] as const).map((name) => (
                <FormField
                  key={name}
                  control={form.control}
                  name={name}
                  render={({ field }) => {
                    const value = field.value ?? ''
                    const text = name === 'title' ? value.trim() : value
                    return (
                      <FormItem
                        textLimit={{
                          value: text,
                          max: PLAN_TEXT_LIMITS[name],
                          original: isEdit ? currentRow?.plan[name] : undefined,
                        }}
                      >
                        <FormLabel>
                          {name === 'title'
                            ? t('Plan Title')
                            : t('Plan Subtitle')}
                        </FormLabel>
                        <FormControl>
                          <Input
                            {...field}
                            placeholder={
                              name === 'title'
                                ? t('e.g. Basic Plan')
                                : t('e.g. For personal use')
                            }
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )
                  }}
                />
              ))}

              <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
                <FormField
                  control={form.control}
                  name='price_amount'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Plan Price')}</FormLabel>
                      <FormControl>
                        <DraftNumberInput
                          {...field}
                          step='0.01'
                          min={0}
                          keepInvalidDraftOnBlur
                          onValueChange={field.onChange}
                        />
                      </FormControl>
                      <FormDescription>
                        {t(
                          'Amount the user pays for this plan, in USD. Epay converts it to local currency at the rate set in the payment settings.'
                        )}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name='total_amount'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>
                        {t('Plan allowance ({{currency}})', {
                          currency: currencyLabel,
                        })}
                      </FormLabel>
                      <FormControl>
                        <DraftNumberInput
                          {...field}
                          min={0}
                          step={tokensOnly ? 1 : 'any'}
                          keepInvalidDraftOnBlur
                          placeholder={
                            tokensOnly
                              ? t('Enter an amount in tokens')
                              : t('Enter an amount in {{currency}}', {
                                  currency: currencyLabel,
                                })
                          }
                          onValueChange={field.onChange}
                        />
                      </FormControl>
                      <FormDescription>
                        {t(
                          'Amount the plan includes for each reset period, or for its whole term if it does not reset. 0 means unlimited.'
                        )}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
                <FormField
                  control={form.control}
                  name='upgrade_group'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Upgrade Group')}</FormLabel>
                      <FormControl>
                        <Combobox
                          popupClassName={planOptionsPopupClass}
                          options={[
                            { value: '', label: t('No Upgrade') },
                            ...getGroupOptions(groupNames, t, field.value),
                          ]}
                          onValueChange={field.onChange}
                          value={field.value || ''}
                          className='w-full'
                          placeholder={t('No Upgrade')}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name='downgrade_group'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Downgrade Group')}</FormLabel>
                      <FormControl>
                        <Combobox
                          popupClassName={planOptionsPopupClass}
                          options={[
                            {
                              value: '',
                              label: t('Downgrade to pre-purchase group'),
                            },
                            ...getGroupOptions(groupNames, t, field.value),
                          ]}
                          onValueChange={field.onChange}
                          value={field.value || ''}
                          className='w-full'
                          placeholder={t('Downgrade to pre-purchase group')}
                        />
                      </FormControl>
                      <FormDescription>
                        {t(
                          'Downgrade to this group after the subscription expires'
                        )}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name='max_purchase_per_user'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Purchase Limit')}</FormLabel>
                      <FormControl>
                        <DraftNumberInput
                          {...field}
                          min={0}
                          keepInvalidDraftOnBlur
                          onValueChange={field.onChange}
                        />
                      </FormControl>
                      <FormDescription>
                        {t('0 means unlimited')}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name='sort_order'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Sort Order')}</FormLabel>
                      <FormControl>
                        <DraftNumberInput
                          {...field}
                          keepInvalidDraftOnBlur
                          onValueChange={field.onChange}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <div className='flex flex-col divide-y border-y'>
                <FormField
                  control={form.control}
                  name='enabled'
                  render={({ field }) => (
                    <FormItem
                      className={sideDrawerSwitchItemClassName('border-y-0')}
                    >
                      <FormLabel className='!mt-0'>
                        {t('Enabled Status')}
                      </FormLabel>
                      <FormControl>
                        <Switch
                          checked={field.value}
                          onCheckedChange={field.onChange}
                        />
                      </FormControl>
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name='allow_balance_pay'
                  render={({ field }) => (
                    <FormItem
                      className={sideDrawerSwitchItemClassName('border-y-0')}
                    >
                      <FormLabel className='!mt-0'>
                        {t('Allow balance redemption')}
                      </FormLabel>
                      <FormControl>
                        <Switch
                          checked={field.value}
                          onCheckedChange={field.onChange}
                        />
                      </FormControl>
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name='allow_wallet_overflow'
                  render={({ field }) => (
                    <FormItem
                      className={sideDrawerSwitchItemClassName('border-y-0')}
                    >
                      <FormLabel className='!mt-0'>
                        {t(
                          'Charge the wallet balance once the plan allowance is used up'
                        )}
                      </FormLabel>
                      <FormControl>
                        <Switch
                          checked={field.value}
                          onCheckedChange={field.onChange}
                        />
                      </FormControl>
                    </FormItem>
                  )}
                />
              </div>
            </SideDrawerSection>

            {/* Duration Settings */}
            <SideDrawerSection>
              <h3 className='text-ui flex items-center gap-2 font-semibold'>
                <IconBadge tone='neutral' size='xs'>
                  <CalendarCheckIcon />
                </IconBadge>
                {t('Duration Settings')}
              </h3>

              <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
                <FormField
                  control={form.control}
                  name='duration_unit'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Duration Unit')}</FormLabel>
                      <Select
                        items={durationUnitOpts.map((o) => ({
                          value: o.value,
                          label: o.label,
                        }))}
                        onValueChange={field.onChange}
                        value={field.value}
                      >
                        <FormControl>
                          <SelectTrigger className='w-full'>
                            <SelectValue />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent alignItemWithTrigger={false}>
                          <SelectGroup>
                            {durationUnitOpts.map((o) => (
                              <SelectItem key={o.value} value={o.value}>
                                {o.label}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                {durationUnit === 'custom' ? (
                  <FormField
                    control={form.control}
                    name='custom_seconds'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('Custom Seconds')}</FormLabel>
                        <FormControl>
                          <DraftNumberInput
                            {...field}
                            min={1}
                            onValueChange={field.onChange}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                ) : (
                  <FormField
                    control={form.control}
                    name='duration_value'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('Duration Value')}</FormLabel>
                        <FormControl>
                          <DraftNumberInput
                            {...field}
                            min={1}
                            onValueChange={field.onChange}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                )}
              </div>
            </SideDrawerSection>

            {/* Allowance reset */}
            <SideDrawerSection>
              <h3 className='text-ui flex items-center gap-2 font-semibold'>
                <IconBadge tone='neutral' size='xs'>
                  <ArrowsClockwiseIcon />
                </IconBadge>
                {t('Allowance reset')}
              </h3>

              <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
                <FormField
                  control={form.control}
                  name='quota_reset_period'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Reset Cycle')}</FormLabel>
                      <Select
                        items={resetPeriodOpts.map((o) => ({
                          value: o.value,
                          label: o.label,
                        }))}
                        onValueChange={field.onChange}
                        value={field.value}
                      >
                        <FormControl>
                          <SelectTrigger className='w-full'>
                            <SelectValue />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent alignItemWithTrigger={false}>
                          <SelectGroup>
                            {resetPeriodOpts.map((o) => (
                              <SelectItem key={o.value} value={o.value}>
                                {o.label}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name='quota_reset_custom_seconds'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Custom Seconds')}</FormLabel>
                      <FormControl>
                        <DraftNumberInput
                          {...field}
                          min={0}
                          disabled={resetPeriod !== 'custom'}
                          onValueChange={field.onChange}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>
            </SideDrawerSection>

            {/* Payment Config */}
            <SideDrawerSection>
              <h3 className='text-ui flex items-center gap-2 font-semibold'>
                <IconBadge tone='neutral' size='xs'>
                  <CreditCardIcon />
                </IconBadge>
                {t('Third-party Payment Config')}
              </h3>

              <FormField
                control={form.control}
                name='stripe_price_id'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Stripe Price ID')}</FormLabel>
                    <FormControl>
                      <Input {...field} placeholder='price_...' />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name='creem_product_id'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Creem Product ID')}</FormLabel>
                    <FormControl>
                      <Input {...field} placeholder='prod_...' />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name='waffo_pancake_product_id'
                render={({ field }) => {
                  // Raw-ID fallback for IDs not yet in the catalog.
                  const items = pancakeProducts.map((p) => ({
                    value: p.id,
                    label: `${p.name} (${p.id})`,
                  }))
                  if (
                    field.value &&
                    !pancakeProducts.some((p) => p.id === field.value)
                  ) {
                    items.push({ value: field.value, label: field.value })
                  }
                  return (
                    <FormItem>
                      <FormLabel>{t('Waffo Pancake Product ID')}</FormLabel>
                      <div className='flex flex-col gap-2 sm:flex-row'>
                        <FormControl>
                          <Combobox
                            popupClassName={planOptionsPopupClass}
                            popupSide='top'
                            options={items}
                            value={field.value || ''}
                            onValueChange={(v) => field.onChange(v)}
                            disabled={items.length === 0}
                            className='w-full sm:flex-1'
                            placeholder={t('Select a product')}
                          />
                        </FormControl>
                        <Button
                          type='button'
                          variant='outline'
                          onClick={handleCreatePancakeProduct}
                          disabled={busy || !pancakeCreateReady}
                          className='shrink-0'
                        >
                          {pending === 'product'
                            ? t('Creating...')
                            : t('Create product')}
                        </Button>
                      </div>
                      <FormDescription>
                        {t(
                          'Select an existing product. To add one to your store with this plan’s title and price, set up Waffo Pancake in Payment Gateway and click “Create product”.'
                        )}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )
                }}
              />
            </SideDrawerSection>
          </form>
        </Form>
        <SheetFooter className={sideDrawerFooterClassName()}>
          <SheetClose render={<Button variant='outline' />}>
            {busy ? t('Close') : t('Cancel')}
          </SheetClose>
          <Button form='subscription-form' type='submit' disabled={busy}>
            {getRecordSubmitLabel(t, {
              editing: isEdit,
              pending: pending === 'plan',
            })}
          </Button>
        </SheetFooter>
        <ConfirmDialog
          open={confirmClose && open}
          onOpenChange={setConfirmClose}
          title={
            busy ? t('Close the plan editor?') : t('Discard unsaved changes?')
          }
          desc={
            busy
              ? t(
                  'The request has already been sent. Closing the editor will not cancel it.'
                )
              : t('Your changes have not been saved.')
          }
          confirmText={busy ? t('Close') : t('Discard changes')}
          handleConfirm={() => {
            setConfirmClose(false)
            onOpenChange(false)
          }}
        />
      </SheetContent>
    </Sheet>
  )
}
