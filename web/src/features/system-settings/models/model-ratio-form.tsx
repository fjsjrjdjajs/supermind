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
  DotsThreeIcon,
  ArrowCounterClockwiseIcon,
  FloppyDiskIcon,
  ArrowUUpLeftIcon,
} from '@phosphor-icons/react'
import { useQuery } from '@tanstack/react-query'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useWatch, type UseFormReturn } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { DataTableRowActionMenu } from '@/components/data-table'
import { Button } from '@/components/ui/button'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { Form } from '@/components/ui/form'
import { getEnabledModels } from '@/features/channels/api'
import {
  buildPriceChangeRows,
  pricingOptions,
} from '@/features/model-pricing/pricing'
import { useMediaQuery } from '@/hooks'
import { handleServerError } from '@/lib/handle-server-error'
import { requireServerSuccess } from '@/lib/server-error-message'

import { FormDirtyIndicator } from '../components/form-dirty-indicator'
import { SettingsPageActionsPortal } from '../components/settings-page-context'
import {
  ModelRatioVisualEditor,
  type ModelRatioVisualEditorHandle,
} from './model-ratio-visual-editor'
import { PriceChangesDialog } from './price-change-diff'
import { formatJsonForTextarea } from './utils'

type ModelFormValues = {
  BillingMode: string
  BillingExpr: string
  PluginBillingExpr: string
}

type ModelRatioFormProps = {
  form: UseFormReturn<ModelFormValues>
  savedValues: ModelFormValues
  onSave: (values: ModelFormValues) => Promise<void>
  onReset: () => void
  isSaving: boolean
  isResetting: boolean
  variant?: 'default' | 'unset'
  onDraftChange?: (dirty: boolean) => void
}

export const ModelRatioForm = memo(function ModelRatioForm({
  form,
  savedValues,
  onSave,
  onReset,
  isSaving,
  isResetting,
  variant = 'default',
  onDraftChange,
}: ModelRatioFormProps) {
  const { t } = useTranslation()
  const isUnsetVariant = variant === 'unset'
  const visualEditorRef = useRef<ModelRatioVisualEditorHandle>(null)
  const isMobile = useMediaQuery('(max-width: 639px)')
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [editorDirty, setEditorDirty] = useState(false)
  const draftOptions = useWatch({
    control: form.control,
    compute: (values: ModelFormValues) => pricingOptions(values),
  })
  const changeRows = useMemo(
    () => buildPriceChangeRows(pricingOptions(savedValues), draftOptions),
    [savedValues, draftOptions]
  )
  // The open editor commits its edits into the draft when saving.
  const hasChanges = changeRows.length > 0 || editorDirty
  useEffect(() => {
    onDraftChange?.(hasChanges)
  }, [hasChanges, onDraftChange])

  const enabledModelsQuery = useQuery({
    queryKey: ['enabled-models'],
    queryFn: async () => requireServerSuccess(await getEnabledModels()),
    enabled: isUnsetVariant,
  })

  const enabledModelsError = isUnsetVariant
    ? enabledModelsQuery.isError ||
      (enabledModelsQuery.data !== undefined &&
        !enabledModelsQuery.data.success)
    : false
  const enabledModelsErrorMessage = enabledModelsQuery.data?.message

  useEffect(() => {
    if (!enabledModelsError) return
    handleServerError(
      enabledModelsQuery.error ?? enabledModelsQuery.data,
      t('Failed to load enabled models')
    )
  }, [
    enabledModelsError,
    enabledModelsErrorMessage,
    enabledModelsQuery.error,
    enabledModelsQuery.data,
    t,
  ])

  const handleFieldChange = useCallback(
    (field: string, value: string) => {
      const fieldMap: Record<string, keyof ModelFormValues> = {
        'billing_setting.billing_mode': 'BillingMode',
        'billing_setting.billing_expr': 'BillingExpr',
        'billing_setting.plugin_billing_expr': 'PluginBillingExpr',
      }
      form.setValue(
        fieldMap[field] || (field as keyof ModelFormValues),
        value,
        {
          shouldValidate: true,
          shouldDirty: true,
        }
      )
    },
    [form]
  )

  // Every price change is confirmed before it is saved.
  const handleSave = useCallback(async () => {
    const committed = await visualEditorRef.current?.commitOpenEditor()
    if (committed === false) return
    if (!(await form.trigger())) return
    const changes = buildPriceChangeRows(
      pricingOptions(savedValues),
      pricingOptions(form.getValues())
    )
    if (changes.length === 0) {
      await form.handleSubmit(onSave)()
      return
    }
    setConfirmOpen(true)
  }, [form, onSave, savedValues])

  const handleConfirmSave = useCallback(async () => {
    await form.handleSubmit(onSave)()
    setConfirmOpen(false)
  }, [form, onSave])

  const handleDiscard = useCallback(() => {
    visualEditorRef.current?.closeEditor()
    form.reset({
      ...savedValues,
      BillingMode: formatJsonForTextarea(savedValues.BillingMode),
      BillingExpr: formatJsonForTextarea(savedValues.BillingExpr),
      PluginBillingExpr: formatJsonForTextarea(savedValues.PluginBillingExpr),
    })
  }, [form, savedValues])

  return (
    <Form {...form}>
      <div className='flex min-h-0 flex-1 flex-col gap-6'>
        {!isUnsetVariant && (
          // Page actions sit in the title row, as on the other settings pages.
          <SettingsPageActionsPortal className='max-sm:grid max-sm:w-full max-sm:grid-cols-[auto_minmax(0,1fr)] max-sm:items-stretch'>
            <FormDirtyIndicator
              isDirty={hasChanges}
              message={
                changeRows.length > 0
                  ? t('{{count}} unsaved price changes', {
                      count: changeRows.length,
                    })
                  : undefined
              }
            />
            {isMobile ? (
              // Phones keep Save on the same row and move the rest here.
              <DataTableRowActionMenu
                ariaLabel={t('More actions')}
                trigger={
                  <Button
                    type='button'
                    variant='outline'
                    size='icon-sm'
                    className='max-sm:size-9'
                  >
                    <DotsThreeIcon aria-hidden='true' />
                  </Button>
                }
              >
                <DropdownMenuItem
                  variant='destructive'
                  onClick={onReset}
                  disabled={isResetting}
                >
                  <ArrowCounterClockwiseIcon />
                  {t('Reset prices')}
                </DropdownMenuItem>
                {hasChanges && (
                  <DropdownMenuItem onClick={handleDiscard} disabled={isSaving}>
                    <ArrowUUpLeftIcon />
                    {t('Discard changes')}
                  </DropdownMenuItem>
                )}
              </DataTableRowActionMenu>
            ) : (
              <>
                <Button
                  type='button'
                  variant='destructive'
                  size='sm'
                  onClick={onReset}
                  disabled={isResetting}
                >
                  <ArrowCounterClockwiseIcon data-icon='inline-start' />
                  {t('Reset prices')}
                </Button>
                {hasChanges && (
                  <Button
                    type='button'
                    variant='outline'
                    size='sm'
                    onClick={handleDiscard}
                    disabled={isSaving}
                  >
                    <ArrowUUpLeftIcon data-icon='inline-start' />
                    {t('Discard changes')}
                  </Button>
                )}
              </>
            )}
            <Button
              type='button'
              size='sm'
              className='max-sm:h-auto max-sm:min-h-9 max-sm:whitespace-normal'
              onClick={handleSave}
              disabled={isSaving || !hasChanges}
            >
              <FloppyDiskIcon data-icon='inline-start' />
              {isSaving ? t('Saving...') : t('Save')}
              {changeRows.length > 0 && (
                <span
                  aria-hidden='true'
                  className='bg-primary-foreground/20 ml-0.5 rounded-full px-1.5 text-xs tabular-nums'
                >
                  {changeRows.length}
                </span>
              )}
            </Button>
          </SettingsPageActionsPortal>
        )}

        <div className='flex min-h-0 flex-1 flex-col gap-6'>
          <ModelRatioVisualEditor
            ref={visualEditorRef}
            savedBillingMode={savedValues.BillingMode}
            savedBillingExpr={savedValues.BillingExpr}
            savedPluginBillingExpr={savedValues.PluginBillingExpr}
            billingMode={form.watch('BillingMode')}
            billingExpr={form.watch('BillingExpr')}
            pluginBillingExpr={form.watch('PluginBillingExpr')}
            candidateModelNames={
              isUnsetVariant ? enabledModelsQuery.data?.data : undefined
            }
            candidateModelsLoading={
              isUnsetVariant && enabledModelsQuery.isLoading
            }
            filterMode={isUnsetVariant ? 'unset' : 'all'}
            onSave={handleSave}
            isSaving={isSaving}
            onEditorDirtyChange={setEditorDirty}
            onChange={handleFieldChange}
          />
        </div>
      </div>
      <PriceChangesDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        rows={changeRows}
        onConfirm={handleConfirmSave}
        isLoading={isSaving}
      />
    </Form>
  )
})
