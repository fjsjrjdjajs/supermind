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
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { DynamicPricingBreakdown } from '@/features/pricing/components/dynamic-pricing-breakdown'
import { ModelPriceCell } from '@/features/pricing/components/model-price-cell'
import { isDynamicPricingModel } from '@/features/pricing/lib/dynamic-price'
import {
  ModelPricingEditorPanel,
  type ModelPricingEditorPanelHandle,
} from '@/features/system-settings/models/model-pricing-sheet'
import { handleServerError } from '@/lib/handle-server-error'

import {
  useCanEditModelPricing,
  useModelPricing,
  useSaveModelPricing,
  type ModelPricingEntry,
} from './api'
import { modelPricingDisplay, pricingFromDraft, pricingRow } from './pricing'

export function ModelPricingPanel(props: {
  modelName: string
  onDirtyChange?: (dirty: boolean) => void
}) {
  const { t } = useTranslation()
  const canEdit = useCanEditModelPricing()
  const query = useModelPricing([props.modelName], Boolean(props.modelName))
  const save = useSaveModelPricing()
  const [entry, setEntry] = useState<ModelPricingEntry | null>(null)
  const [resetOpen, setResetOpen] = useState(false)
  const editor = useRef<ModelPricingEditorPanelHandle>(null)
  const editData = useMemo(() => {
    if (!entry) return null
    const values = { ...entry.configured }
    if (entry.effective['billing_setting.billing_mode'] === 'tiered_expr') {
      values['billing_setting.billing_mode'] = 'tiered_expr'
      values['billing_setting.billing_expr'] =
        entry.effective['billing_setting.billing_expr']
    }
    return pricingRow(entry.model_name, values)
  }, [entry])

  useEffect(() => {
    const loaded = query.data?.entries.find(
      (item) => item.model_name === props.modelName
    )
    if (loaded && (!entry || entry.model_name !== props.modelName)) {
      setEntry(loaded)
    }
  }, [query.data, entry, props.modelName])

  const persist = async (reset = false) => {
    if (!entry) return
    try {
      const draft = reset ? null : await editor.current?.commitDraft()
      if (!reset && !draft) return
      await save.mutateAsync([
        {
          model_name: entry.model_name,
          expected_version: entry.version,
          pricing: draft ? pricingFromDraft(draft) : {},
          reset,
        },
      ])
      const refreshed = await query.refetch()
      setEntry(
        refreshed.data?.entries.find(
          (item) => item.model_name === props.modelName
        ) ?? null
      )
      setResetOpen(false)
      toast.success(t('Model pricing saved'))
    } catch (error) {
      handleServerError(error)
    }
  }

  if (!canEdit) {
    return (
      <div className='text-muted-foreground p-6 text-sm'>
        {t('Model pricing is managed by a super administrator.')}
      </div>
    )
  }
  if (query.isError) {
    return (
      <ErrorState
        description={query.error.message}
        onRetry={() => void query.refetch()}
      />
    )
  }
  if (!editData || !entry) return <LoadingState />
  const effectivePricing = modelPricingDisplay(entry)
  return (
    <div className='flex min-h-0 min-w-0 flex-1 flex-col gap-3'>
      <ModelPricingEditorPanel
        embedded
        ref={editor}
        editData={editData}
        usageSchema={entry.usage_schema}
        pluginVariants={entry.plugin_variants}
        onDirtyChange={props.onDirtyChange}
        onSave={() => persist()}
        isSaving={save.isPending}
        className='rounded-none border-0'
        scrollHeader={
          <>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <div className='min-w-0 flex-1 basis-52 wrap-anywhere'>
                <p className='text-muted-foreground text-xs'>
                  {Object.keys(entry.configured).length
                    ? t('Stored configuration with effective defaults')
                    : t('Using built-in or default pricing')}
                </p>
              </div>
              <Button
                variant='outline'
                size='sm'
                className='h-auto min-h-7 max-w-full py-1 whitespace-normal max-sm:w-full'
                onClick={() => setResetOpen(true)}
                disabled={save.isPending}
              >
                {t('Restore default pricing')}
              </Button>
            </div>
            <section
              aria-label={t('Current Billing')}
              className='bg-muted/30 flex min-w-0 flex-col gap-3 rounded-xl border p-3 sm:p-4'
            >
              <h3 className='text-ui font-semibold'>
                {!effectivePricing.billing_usage_schema &&
                entry.plugin_variants?.length ? (
                  <>{t('Default price')} · </>
                ) : null}
                {t('Current Billing')}
              </h3>
              <div className='max-w-xs'>
                <ModelPriceCell
                  model={effectivePricing}
                  options={{ tokenUnit: 'M' }}
                  showExpression={false}
                />
              </div>
              {isDynamicPricingModel(effectivePricing) && (
                <DynamicPricingBreakdown
                  modelName={effectivePricing.model_name}
                  compact
                  billingExpr={effectivePricing.billing_expr}
                  usageSchema={effectivePricing.billing_usage_schema}
                />
              )}
            </section>
            {save.isError && (
              <div>
                <p role='alert' className='text-destructive mb-2 text-sm'>
                  {save.error?.message}
                </p>
                <Button
                  variant='outline'
                  size='sm'
                  onClick={async () => {
                    const refreshed = await query.refetch()
                    const loaded = refreshed.data?.entries.find(
                      (item) => item.model_name === props.modelName
                    )
                    if (loaded) {
                      setEntry(loaded)
                      save.reset()
                    }
                  }}
                >
                  {t('Reload pricing')}
                </Button>
              </div>
            )}
          </>
        }
      />
      <ConfirmDialog
        open={resetOpen}
        onOpenChange={setResetOpen}
        title={t('Restore default pricing')}
        desc={t(
          'Remove this model’s custom pricing and use the built-in defaults. A model without a default may become unpriced.'
        )}
        confirmText={t('Restore defaults')}
        isLoading={save.isPending}
        handleConfirm={() => void persist(true)}
      />
    </div>
  )
}
