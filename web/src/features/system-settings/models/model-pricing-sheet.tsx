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
import { FloppyDiskIcon } from '@phosphor-icons/react'
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type ComponentProps,
} from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { sideDrawerContentClassName } from '@/components/drawer-layout'
import { Button } from '@/components/ui/button'
import { FieldGroup } from '@/components/ui/field'
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import type { ModelPricingPluginVariant } from '@/features/model-pricing/api'
import {
  getSitePricingCurrency,
  isValidPricingCurrency,
  USD_PRICING_CURRENCY,
} from '@/features/model-pricing/currency'
import { PricingCurrencySelector } from '@/features/model-pricing/pricing-currency-selector'
import { PricingDraftContext } from '@/features/model-pricing/pricing-draft'
import { usePricingData } from '@/features/pricing/hooks/use-pricing-data'
import { combineBillingExpr } from '@/features/pricing/lib/billing-expr'
import { pluginExpressionsEqual } from '@/features/pricing/lib/plugin-pricing'
import {
  createDefaultTaskVisualConfig,
  generateTaskExprFromConfig,
} from '@/features/pricing/lib/task-expr'
import type { BillingUsageSchema } from '@/features/pricing/types'
import { cn } from '@/lib/utils'
import { usePricingPreferencesStore } from '@/stores/pricing-preferences-store'
import { useSystemConfigStore } from '@/stores/system-config-store'

import {
  createModelPricingSchema,
  usesTaskModelPricing,
  type ModelPricingFormValues,
  type ModelRatioData,
} from './model-pricing-core'
import { TaskPluginPricingEditor } from './task-plugin-pricing-editor'
import { TaskUsagePricingEditor } from './task-usage-pricing-editor'
import { TieredPricingEditor } from './tiered-pricing-editor'

export type { ModelRatioData } from './model-pricing-core'

type ModelPricingSheetProps = {
  open: boolean
  returnFocus?: ComponentProps<typeof SheetContent>['finalFocus']
  onOpenChange: (open: boolean) => void
  editData?: ModelRatioData | null
  onSave?: () => void | Promise<void>
  isSaving?: boolean
  usageSchema?: BillingUsageSchema
  pluginVariants?: ModelPricingPluginVariant[]
  onDirtyChange?: (dirty: boolean) => void
  scrollHeader?: ReactNode
}

type ModelPricingEditorPanelProps = Omit<
  ModelPricingSheetProps,
  'open' | 'onOpenChange' | 'returnFocus'
> & {
  className?: string
  embedded?: boolean
}

export type ModelPricingEditorPanelHandle = {
  commitDraft: () => Promise<ModelRatioData | null>
}

const DEFAULT_TOKEN_BILLING_EXPR = 'tier("base", p * 0 + c * 0)'

export const ModelPricingSheet = forwardRef<
  ModelPricingEditorPanelHandle,
  ModelPricingSheetProps
>(function ModelPricingSheet(
  {
    open,
    onOpenChange,
    returnFocus,
    editData,
    onSave,
    isSaving,
    usageSchema,
    pluginVariants,
    onDirtyChange,
    scrollHeader,
  },
  ref
) {
  const { t } = useTranslation()
  const title = editData ? t('Edit model pricing') : t('Add model pricing')
  const description = editData?.name || t('New model')

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side='right'
        finalFocus={returnFocus}
        className={sideDrawerContentClassName('sm:max-w-2xl')}
      >
        <SheetHeader className='sr-only'>
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>{description}</SheetDescription>
        </SheetHeader>
        <ModelPricingEditorPanel
          ref={ref}
          editData={editData}
          usageSchema={usageSchema}
          pluginVariants={pluginVariants}
          onDirtyChange={onDirtyChange}
          scrollHeader={scrollHeader}
          onSave={onSave}
          isSaving={isSaving}
          className='h-full rounded-none border-0'
        />
      </SheetContent>
    </Sheet>
  )
})

export const ModelPricingEditorPanel = forwardRef<
  ModelPricingEditorPanelHandle,
  ModelPricingEditorPanelProps
>(function ModelPricingEditorPanel(
  {
    editData,
    className,
    onSave,
    isSaving,
    usageSchema,
    pluginVariants,
    onDirtyChange,
    embedded = false,
    scrollHeader,
  },
  ref
) {
  const { t } = useTranslation()
  const formElementRef = useRef<HTMLFormElement>(null)
  const [pendingInputs, setPendingInputs] = useState(0)
  const registerPendingInput = useCallback(() => {
    setPendingInputs((count) => count + 1)
    return () => setPendingInputs((count) => count - 1)
  }, [])
  const currencyConfig = useSystemConfigStore((state) => state.config.currency)
  const preference = usePricingPreferencesStore((state) => state.currency)
  const siteCurrency = useMemo(
    () => getSitePricingCurrency(currencyConfig),
    [currencyConfig]
  )
  const currency =
    preference === 'site' && isValidPricingCurrency(siteCurrency)
      ? siteCurrency
      : USD_PRICING_CURRENCY
  const [billingExpr, setBillingExpr] = useState(DEFAULT_TOKEN_BILLING_EXPR)
  const [requestRuleExpr, setRequestRuleExpr] = useState('')
  const [pluginExpressions, setPluginExpressions] = useState<
    Record<string, string>
  >({})
  const [editorReloadToken, setEditorReloadToken] = useState(0)
  const [ordinaryPricingModel, setOrdinaryPricingModel] = useState<
    string | null
  >(null)
  const isEditMode = !!editData
  const initialBillingExpr = editData?.billingExpr || DEFAULT_TOKEN_BILLING_EXPR
  const { models: pricingModels } = usePricingData()

  const form = useForm<ModelPricingFormValues>({
    resolver: zodResolver(createModelPricingSchema(t)),
    defaultValues: { name: '' },
  })
  const watchedValues = form.watch()
  const usageSchemaByModel = useMemo(
    () =>
      new Map(
        pricingModels.map((model) => [
          model.model_name,
          model.billing_usage_schema,
        ])
      ),
    [pricingModels]
  )
  const usageExamplesByModel = useMemo(
    () =>
      new Map(
        pricingModels.map((model) => [
          model.model_name,
          model.billing_usage_examples,
        ])
      ),
    [pricingModels]
  )
  const taskUsageSchema =
    usageSchema ??
    pluginVariants?.find((variant) => !variant.stale)?.usage_schema ??
    usageSchemaByModel.get(watchedValues.name.trim())
  const taskUsageExamples =
    usageExamplesByModel.get(watchedValues.name.trim()) ??
    pluginVariants?.find((variant) => !variant.stale)?.usage_examples
  const usesTaskPricing =
    ordinaryPricingModel !== watchedValues.name &&
    usesTaskModelPricing(editData, taskUsageSchema, pluginVariants)
  const defaultTaskBillingExpr = useMemo(
    () =>
      taskUsageSchema
        ? generateTaskExprFromConfig(
            createDefaultTaskVisualConfig(taskUsageSchema),
            taskUsageSchema
          )
        : '',
    [taskUsageSchema]
  )
  const resolvedBillingExpr =
    usesTaskPricing &&
    taskUsageSchema &&
    (!billingExpr || billingExpr === DEFAULT_TOKEN_BILLING_EXPR)
      ? defaultTaskBillingExpr
      : billingExpr

  useEffect(() => {
    setPluginExpressions(editData?.pluginBillingExpr ?? {})
    setOrdinaryPricingModel(null)
    form.reset({ name: editData?.name ?? '' })
    setBillingExpr(initialBillingExpr)
    setRequestRuleExpr(editData?.requestRuleExpr || '')
    setEditorReloadToken((token) => token + 1)
  }, [editData, form, initialBillingExpr])

  useEffect(() => {
    onDirtyChange?.(
      pendingInputs > 0 ||
        form.formState.isDirty ||
        billingExpr !== initialBillingExpr ||
        requestRuleExpr !== (editData?.requestRuleExpr ?? '') ||
        !pluginExpressionsEqual(pluginExpressions, editData?.pluginBillingExpr)
    )
  }, [
    onDirtyChange,
    pendingInputs,
    form.formState.isDirty,
    billingExpr,
    requestRuleExpr,
    editData,
    initialBillingExpr,
    pluginExpressions,
  ])

  const previewExpr = combineBillingExpr(resolvedBillingExpr, requestRuleExpr)

  const buildSubmitData = useCallback(
    (values: ModelPricingFormValues): ModelRatioData => ({
      name: values.name.trim(),
      ...(editData?.pluginBillingExpr ||
      pluginVariants?.length ||
      Object.keys(pluginExpressions).length
        ? { pluginBillingExpr: pluginExpressions }
        : {}),
      billingExpr: resolvedBillingExpr,
      requestRuleExpr,
    }),
    [
      requestRuleExpr,
      resolvedBillingExpr,
      pluginExpressions,
      editData,
      pluginVariants,
    ]
  )

  useImperativeHandle(
    ref,
    () => ({
      commitDraft: async () => {
        if (
          formElementRef.current?.querySelector('[data-billing-invalid="true"]')
        ) {
          return null
        }
        const amounts =
          formElementRef.current?.querySelectorAll<HTMLInputElement>(
            'input[data-pricing-amount]'
          )
        if (amounts && [...amounts].some((input) => !input.reportValidity())) {
          return null
        }
        if (!(await form.trigger())) return null
        return buildSubmitData(form.getValues())
      },
    }),
    [form, buildSubmitData]
  )

  const configureOrdinaryPricing = () => {
    const inheritedExpression = combineBillingExpr(
      resolvedBillingExpr,
      requestRuleExpr
    )
    setPluginExpressions((current) => {
      const next = { ...current }
      for (const variant of pluginVariants ?? []) {
        if (!variant.stale && !Object.hasOwn(next, variant.plugin_key)) {
          next[variant.plugin_key] = inheritedExpression
        }
      }
      return next
    })
    setOrdinaryPricingModel(watchedValues.name)
    setBillingExpr(
      taskUsageSchema?.image_count?.unit === 'count'
        ? 'tier("image", fixed(0)) * image_count'
        : DEFAULT_TOKEN_BILLING_EXPR
    )
    setRequestRuleExpr('')
    setEditorReloadToken((token) => token + 1)
  }

  const expressionEditor =
    usesTaskPricing && taskUsageSchema ? (
      <TaskUsagePricingEditor
        currency={currency}
        key={`${editorReloadToken}:${watchedValues.name}`}
        billingExpr={resolvedBillingExpr}
        requestRuleExpr={requestRuleExpr}
        usageSchema={taskUsageSchema}
        usageExamples={taskUsageExamples}
        onBillingExprChange={setBillingExpr}
        onRequestRuleExprChange={setRequestRuleExpr}
      />
    ) : (
      <TieredPricingEditor
        currency={currency}
        key={editorReloadToken}
        modelName={watchedValues.name}
        billingExpr={billingExpr}
        requestRuleExpr={requestRuleExpr}
        onBillingExprChange={setBillingExpr}
        onRequestRuleExprChange={setRequestRuleExpr}
      />
    )

  const showActions = Boolean(onSave)

  return (
    <div
      className={cn(
        'bg-background flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-lg border',
        className
      )}
    >
      {!embedded && (
        <div className='border-b p-4'>
          <div className='flex flex-wrap items-start justify-between gap-3'>
            <div className='min-w-0'>
              <h3 className='text-title truncate font-medium'>
                {isEditMode ? t('Edit model pricing') : t('Add model pricing')}
              </h3>
            </div>
          </div>
        </div>
      )}

      <Form {...form}>
        <form
          ref={formElementRef}
          onSubmit={(event) => event.preventDefault()}
          className='flex min-h-0 flex-1 flex-col'
          autoComplete='off'
        >
          <div
            role='region'
            aria-label={
              isEditMode ? t('Edit model pricing') : t('Add model pricing')
            }
            className='@container/pricing-editor min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 pb-6'
          >
            {scrollHeader && (
              <div className='mb-4 space-y-3'>{scrollHeader}</div>
            )}
            <div className='grid min-w-0 items-start gap-4 @min-[960px]/pricing-editor:grid-cols-[minmax(0,1fr)_260px]'>
              <FieldGroup className='min-w-0'>
                {!embedded && (
                  <FormField
                    control={form.control}
                    name='name'
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('Model name')}</FormLabel>
                        <FormControl>
                          <Input
                            placeholder={t('gpt-4')}
                            {...field}
                            disabled={isEditMode}
                          />
                        </FormControl>
                        <FormDescription>
                          {t(
                            'The exact model identifier as used in API requests.'
                          )}
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                )}

                <PricingCurrencySelector siteCurrency={siteCurrency} />

                <PricingDraftContext.Provider value={registerPendingInput}>
                  <TaskPluginPricingEditor
                    key={`${editorReloadToken}:${watchedValues.name}`}
                    variants={pluginVariants ?? []}
                    expressions={pluginExpressions}
                    onChange={setPluginExpressions}
                    modelExpression={combineBillingExpr(
                      resolvedBillingExpr,
                      requestRuleExpr
                    )}
                    currency={currency}
                    ordinaryPricing={!usesTaskPricing}
                    onConfigureOrdinaryPricing={configureOrdinaryPricing}
                  >
                    <FieldGroup className='gap-5'>
                      {expressionEditor}
                    </FieldGroup>
                  </TaskPluginPricingEditor>
                </PricingDraftContext.Provider>
              </FieldGroup>

              <aside
                aria-label={t('Preview')}
                className='bg-muted/20 min-w-0 rounded-lg border @min-[960px]/pricing-editor:sticky @min-[960px]/pricing-editor:top-0'
              >
                <div className='border-b px-3 py-2'>
                  <div className='text-sm font-medium'>
                    {!usesTaskPricing && pluginVariants?.length ? (
                      <>{t('Default price')} · </>
                    ) : null}
                    {t('Preview')}
                  </div>
                </div>
                <div className='divide-y'>
                  <div className='grid gap-1 px-3 py-2.5'>
                    <span className='text-muted-foreground text-xs'>
                      {t('Expression')} (USD)
                    </span>
                    <span className='min-w-0 font-mono text-xs leading-5 break-words whitespace-pre-wrap'>
                      {previewExpr || t('Empty')}
                    </span>
                  </div>
                </div>
              </aside>
            </div>
          </div>
          {showActions && (
            <div className='bg-popover shrink-0 border-t p-3'>
              <div className='flex flex-col-reverse gap-2 sm:flex-row sm:justify-end'>
                {onSave && (
                  <Button
                    type='button'
                    onClick={onSave}
                    disabled={isSaving}
                    className='w-full sm:w-auto'
                  >
                    <FloppyDiskIcon data-icon='inline-start' />
                    {isSaving ? t('Saving...') : t('Save')}
                  </Button>
                )}
              </div>
            </div>
          )}
        </form>
      </Form>
    </div>
  )
})
