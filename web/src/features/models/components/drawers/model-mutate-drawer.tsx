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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import {
  SideDrawerSection,
  sideDrawerContentClassName,
  sideDrawerFooterClassName,
  sideDrawerFormClassName,
  sideDrawerHeaderClassName,
  sideDrawerSwitchItemClassName,
} from '@/components/drawer-layout'
import { ErrorState } from '@/components/error-state'
import { JsonEditor } from '@/components/json-editor'
import { LoadingState } from '@/components/loading-state'
import { TagInput } from '@/components/tag-input'
import { Alert, AlertDescription } from '@/components/ui/alert'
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
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { ModelPricingPanel } from '@/features/model-pricing/model-pricing-panel'
import { getRecordSubmitLabel } from '@/lib/record-submit-label'
import {
  createServerError,
  getServerErrorMessage,
  getServerErrorSources,
} from '@/lib/server-error-message'
import { countCharacters } from '@/lib/text-length'

import { createModel, updateModel, getModel } from '../../api'
import { getNameRuleOptions, ENDPOINT_TEMPLATES } from '../../constants'
import { modelVendorChoice, modelsQueryKeys, vendorsQueryKeys } from '../../lib'
import {
  modelFormSchema,
  MODEL_FORM_DEFAULT_VALUES,
  formatTagsArray,
  transformModelToFormDefaults,
  transformFormDataToModelPayload,
  type ModelFormValues,
} from '../../lib/model-form'
import type { Model, ModelVendorPreview, Vendor } from '../../types'
import { useModelVendorPreview } from '../../vendor-api'
import { VendorMutateDialog } from '../dialogs/vendor-mutate-dialog'
import { ModelConnections } from '../model-connections'
import { ModelVendorFields } from '../model-vendor-fields'

export function ModelMutateDrawer(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  currentRow?: Model | null
  initialSection?: 'metadata' | 'pricing'
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [createdModel, setCreatedModel] = useState<{
    source: Model | null | undefined
    model: Model
  } | null>(null)
  const currentRow =
    createdModel && createdModel.source === props.currentRow
      ? createdModel.model
      : props.currentRow
  const isEditing = Boolean(currentRow?.id)
  const [section, setSection] = useState<string>(
    props.initialSection ?? 'metadata'
  )
  const [pricingName, setPricingName] = useState('')
  const [pricingVisited, setPricingVisited] = useState(
    props.initialSection === 'pricing'
  )
  const [pricingDirty, setPricingDirty] = useState(false)
  const [pendingPricingName, setPendingPricingName] = useState<string | null>(
    null
  )
  const [closeConfirm, setCloseConfirm] = useState(false)
  const formKey = currentRow?.id
    ? `metadata:${currentRow.id}`
    : `channel:${currentRow?.model_name ?? ''}`
  const [loaded, setLoaded] = useState<{
    key: string
    model?: Model | null
  } | null>(null)
  const ready = loaded !== null && loaded.key === formKey
  const initialModel = ready ? loaded.model : undefined
  const modelName = initialModel?.model_name ?? currentRow?.model_name
  const form = useForm({
    resolver: zodResolver(modelFormSchema),
    defaultValues: MODEL_FORM_DEFAULT_VALUES,
  })
  const [creatingVendor, setCreatingVendor] = useState(false)
  const [tagDraft, setTagDraft] = useState('')
  const [createdVendor, setCreatedVendor] = useState<Vendor>()
  const [ruleAtCreation, setRuleAtCreation] = useState<{
    name: string
    preview: ModelVendorPreview
  }>()
  const draftName = form.watch('model_name').trim()
  const exact = form.watch('name_rule') === 0
  const explicitVendor = form.watch('vendor')
  const previewName =
    props.open &&
    ready &&
    exact &&
    countCharacters(draftName) <= 128 &&
    (!isEditing || explicitVendor === 'auto')
      ? draftName
      : ''
  const preview = useModelVendorPreview(
    previewName,
    section === 'metadata',
    createdVendor?.id
  )
  // Creating a directory entry refreshes the automatic name and icon. Only
  // an explicit review of a conflict should advance the draft's rule version.
  const source =
    ruleAtCreation?.name === previewName ? ruleAtCreation.preview : preview.data
  const inherited = isEditing ? undefined : source?.inherited_rule
  const vendor = explicitVendor ?? modelVendorChoice(inherited)
  const visible = form.watch('status') ?? inherited?.status !== 0
  const modelQuery = useQuery({
    meta: { redirectOn500: false },
    queryKey: modelsQueryKeys.detail(currentRow?.id ?? 0),
    queryFn: async () => {
      if (!currentRow?.id) throw new Error(t('Model ID is required'))
      const response = await getModel(currentRow.id)
      if (!response.success || !response.data) {
        throw createServerError(response, t('Failed to load model'))
      }
      return response.data
    },
    enabled: props.open && isEditing,
    staleTime: 0,
  })
  // Refresh channel details only for the record this form is editing.
  const savedModel =
    initialModel?.record_version &&
    initialModel.record_version === modelQuery.data?.record_version
      ? modelQuery.data
      : initialModel

  useEffect(() => {
    if (!props.open) return
    setSection(props.initialSection ?? 'metadata')
    setPricingVisited(props.initialSection === 'pricing')
    setPricingName('')
    setPricingDirty(false)
    setPendingPricingName(null)
    setCloseConfirm(false)
    setCreatingVendor(false)
    setTagDraft('')
    setCreatedVendor(undefined)
    setRuleAtCreation(undefined)
  }, [
    props.open,
    props.initialSection,
    props.currentRow?.id,
    props.currentRow?.model_name,
  ])

  useEffect(() => {
    if (!props.open) {
      form.reset(MODEL_FORM_DEFAULT_VALUES)
      setCreatedModel(null)
      setLoaded(null)
      return
    }
    // A cached record can predate the change that reopened this drawer.
    // Once editing starts, keep the draft and its original version together.
    if (ready) return
    if (isEditing) {
      if (modelQuery.fetchStatus !== 'idle' || !modelQuery.isSuccess) return
      form.reset(transformModelToFormDefaults(modelQuery.data))
      setLoaded({ key: formKey, model: modelQuery.data })
      return
    }
    form.reset({
      ...MODEL_FORM_DEFAULT_VALUES,
      model_name: currentRow?.model_name ?? '',
    })
    setLoaded({ key: formKey, model: currentRow })
  }, [
    props.open,
    currentRow,
    formKey,
    ready,
    isEditing,
    modelQuery.data,
    modelQuery.isSuccess,
    modelQuery.fetchStatus,
    form,
  ])

  const save = useMutation({
    meta: { errorToast: false },
    onMutate: () => form.clearErrors('root.server'),
    mutationFn: async (values: ModelFormValues) => {
      if (pricingDirty && values.model_name !== modelName) {
        throw new Error(
          t('Save or discard pricing changes before renaming metadata.')
        )
      }
      if (pricingDirty && values.name_rule !== (initialModel?.name_rule ?? 0)) {
        throw new Error(
          t('Save or discard pricing changes before changing the name rule.')
        )
      }
      const payload = transformFormDataToModelPayload(values)
      const response = currentRow?.id
        ? await updateModel({
            ...payload,
            id: currentRow.id,
            record_version: initialModel?.record_version,
          })
        : await createModel({
            ...payload,
            inherited_version: source?.inherited_version,
          })
      if (!response.success) {
        throw createServerError(response, t('Operation failed'))
      }
      return response
    },
    onSuccess: async (response, values) => {
      form.reset(values)
      if (response.data?.id) {
        setLoaded({
          key: `metadata:${response.data.id}`,
          model: response.data,
        })
        if (!currentRow?.id) {
          setCreatedModel({ source: props.currentRow, model: response.data })
        }
        queryClient.setQueryData(
          modelsQueryKeys.detail(response.data.id),
          response.data
        )
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: modelsQueryKeys.all }),
        queryClient.invalidateQueries({ queryKey: ['pricing'] }),
        queryClient.invalidateQueries({ queryKey: vendorsQueryKeys.all }),
      ])
      toast.success(t('Model metadata saved'))
      if (!pricingDirty) props.onOpenChange(false)
    },
    onError: (error) => {
      const conflict =
        !isEditing &&
        exact &&
        getServerErrorSources(error).some(
          (source) => source.code === 'MODEL_CONFLICT'
        )
      form.setError('root.server', {
        type: conflict ? 'inherited' : 'server',
        message: conflict
          ? t(
              'The matching rule changed. Refresh the vendor preview and review your draft.'
            )
          : getServerErrorMessage(error, t('Operation failed')),
      })
    },
  })
  const isSubmitting = save.isPending
  const conflict =
    form.formState.errors.root?.server?.type === 'inherited' &&
    save.variables?.model_name === previewName
  const waitingForPreview =
    Boolean(previewName) &&
    (!preview.isSuccess || preview.isFetching || conflict)
  const handleFillEndpointTemplate = (key: string) => {
    const template = ENDPOINT_TEMPLATES[key]
    if (template) {
      form.setValue('endpoints', JSON.stringify({ [key]: template }, null, 2), {
        shouldDirty: true,
      })
    }
  }
  const metadataDirty = form.formState.isDirty
  const close = (open: boolean) => {
    if (!open && isSubmitting) return
    if (!open && (metadataDirty || tagDraft || pricingDirty)) {
      setCloseConfirm(true)
      return
    }
    props.onOpenChange(open)
  }

  return (
    <>
      <Sheet open={props.open} onOpenChange={close}>
        <SheetContent
          className={sideDrawerContentClassName('sm:max-w-[1280px]')}
        >
          <SheetHeader className={sideDrawerHeaderClassName()}>
            <SheetTitle className='wrap-anywhere'>
              {modelName || t('Create Model')}
            </SheetTitle>
            <SheetDescription>
              {t(
                'Manage metadata, pricing, and channel connections. Each section saves separately.'
              )}
            </SheetDescription>
          </SheetHeader>
          <Tabs
            value={section}
            onValueChange={(value) => {
              setSection(value)
              if (value === 'pricing') setPricingVisited(true)
            }}
            className='shrink-0 px-4 pt-3 sm:px-6'
          >
            <TabsList className='grid w-full grid-cols-2 group-data-horizontal/tabs:h-auto min-[28rem]:grid-cols-3'>
              <TabsTrigger
                value='metadata'
                className='h-auto min-w-0 px-1 wrap-anywhere whitespace-normal max-[28rem]:col-span-full max-[28rem]:text-xs'
              >
                {t('Model metadata')}
              </TabsTrigger>
              <TabsTrigger
                value='pricing'
                disabled={!modelName}
                className='h-auto min-w-0 px-1 wrap-anywhere whitespace-normal max-[28rem]:text-xs'
              >
                {t('Pricing')}
              </TabsTrigger>
              <TabsTrigger
                value='connections'
                disabled={!modelName}
                className='h-auto min-w-0 px-1 wrap-anywhere whitespace-normal max-[28rem]:text-xs'
              >
                {t('Channels and groups')}
              </TabsTrigger>
            </TabsList>
          </Tabs>
          {!ready && modelQuery.isError && (
            <ErrorState
              description={modelQuery.error.message}
              onRetry={() => void modelQuery.refetch()}
            />
          )}
          {!ready && !modelQuery.isError && <LoadingState />}
          {props.open && section === 'metadata' && (
            <>
              {ready && (
                <Form {...form}>
                  <form
                    id='model-form'
                    inert={isSubmitting}
                    onSubmit={form.handleSubmit((values) => {
                      if (isSubmitting || waitingForPreview) return
                      save.mutate({ ...values, vendor, status: visible })
                    })}
                    className={sideDrawerFormClassName()}
                  >
                    {/* Basic Information */}
                    <SideDrawerSection>
                      <h3 className='text-ui font-semibold'>
                        {t('Basic Information')}
                      </h3>

                      <FormField
                        control={form.control}
                        name='model_name'
                        render={({ field }) => (
                          <FormItem
                            textLimit={{ value: field.value.trim(), max: 128 }}
                          >
                            <FormLabel required>{t('Model Name')}</FormLabel>
                            <FormControl>
                              <Input
                                placeholder={t('gpt-4, claude-3-opus, etc.')}
                                {...field}
                              />
                            </FormControl>
                            <FormDescription>
                              {t('The unique identifier for this model')}
                              {isEditing &&
                                form.watch('model_name') !== modelName && (
                                  <span className='text-warning-text mt-1 block'>
                                    {t(
                                      'Renaming metadata does not rename channel models or move pricing. Existing prices stay with the original model name.'
                                    )}
                                  </span>
                                )}
                            </FormDescription>
                            <FormMessage />
                          </FormItem>
                        )}
                      />

                      <FormField
                        control={form.control}
                        name='description'
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>{t('Description')}</FormLabel>
                            <FormControl>
                              <Textarea
                                placeholder={t('Describe this model')}
                                rows={3}
                                {...field}
                              />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />

                      <ModelVendorFields
                        key={formKey}
                        choice={vendor}
                        preview={preview}
                        previewName={previewName}
                        inherited={inherited}
                        visible={visible}
                        createdVendor={createdVendor}
                        onCreate={() => setCreatingVendor(true)}
                      />

                      <FormField
                        control={form.control}
                        name='tags'
                        render={({ field }) => (
                          <FormItem
                            textLimit={{
                              value: formatTagsArray([
                                ...(field.value ?? []),
                                tagDraft,
                              ]),
                              max: 255,
                            }}
                          >
                            <FormLabel>{t('Tags')}</FormLabel>
                            <FormControl>
                              <TagInput
                                onDraftChange={setTagDraft}
                                value={field.value || []}
                                onChange={field.onChange}
                                placeholder={t('Add tags')}
                              />
                            </FormControl>
                            <FormDescription>
                              {t('Press Enter or comma to add tags')}
                            </FormDescription>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    </SideDrawerSection>

                    {/* Matching Configuration */}
                    <SideDrawerSection>
                      <h3 className='text-ui font-semibold'>
                        {t('Matching Rules')}
                      </h3>

                      <FormField
                        control={form.control}
                        name='name_rule'
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>{t('Name Rule')}</FormLabel>
                            <FormControl>
                              <RadioGroup
                                onValueChange={(value) =>
                                  field.onChange(Number.parseInt(value))
                                }
                                value={String(field.value)}
                                className='grid grid-cols-2 gap-4'
                              >
                                {getNameRuleOptions(t).map((option) => (
                                  <div
                                    key={option.value}
                                    className='flex items-center space-x-2'
                                  >
                                    <RadioGroupItem
                                      value={String(option.value)}
                                      id={`rule-${option.value}`}
                                    />
                                    <Label
                                      htmlFor={`rule-${option.value}`}
                                      className='cursor-pointer font-normal'
                                    >
                                      {option.label}
                                    </Label>
                                  </div>
                                ))}
                              </RadioGroup>
                            </FormControl>
                            <FormDescription>
                              {t(
                                'Matching rules apply to metadata. Pricing is configured for each concrete model.'
                              )}
                            </FormDescription>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    </SideDrawerSection>

                    {/* Endpoints Configuration */}
                    <SideDrawerSection>
                      <div className='flex items-center justify-between'>
                        <h3 className='text-ui font-semibold'>
                          {t('Endpoints')}
                        </h3>
                        <Combobox
                          options={Object.keys(ENDPOINT_TEMPLATES).map(
                            (key) => ({ value: key, label: key })
                          )}
                          onValueChange={(value: string | null) => {
                            if (value) handleFillEndpointTemplate(value)
                          }}
                          className='w-[200px]'
                          placeholder={t('Load template')}
                          aria-label={t('Load template')}
                        />
                      </div>

                      <FormField
                        control={form.control}
                        name='endpoints'
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>{t('Endpoint Configuration')}</FormLabel>
                            <FormControl>
                              <JsonEditor
                                value={field.value || ''}
                                onChange={field.onChange}
                                keyPlaceholder='endpoint_type'
                                valuePlaceholder='{"path": "/v1/...", "method": "POST"}'
                                keyLabel={t('Endpoint Type')}
                                valueLabel={t('Configuration')}
                                valueType='any'
                                emptyMessage={t(
                                  'No endpoints configured. Switch to JSON mode or add rows to define endpoints.'
                                )}
                              />
                            </FormControl>
                            <FormDescription>
                              {t(
                                'Define API endpoints for this model (JSON format)'
                              )}
                            </FormDescription>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    </SideDrawerSection>

                    {/* Status & Sync */}
                    <SideDrawerSection>
                      <h3 className='text-ui font-semibold'>
                        {t('Status & Sync')}
                      </h3>

                      <FormField
                        control={form.control}
                        name='status'
                        render={({ field }) => (
                          <FormItem className={sideDrawerSwitchItemClassName()}>
                            <div className='flex flex-col gap-0.5'>
                              <FormLabel>
                                {t('Model square visibility')}
                              </FormLabel>
                              <FormDescription>
                                {t(
                                  'Allow listing when a channel is available and the user has group access. This does not change API access.'
                                )}
                              </FormDescription>
                            </div>
                            <FormControl>
                              <Switch
                                checked={visible}
                                onCheckedChange={field.onChange}
                              />
                            </FormControl>
                          </FormItem>
                        )}
                      />

                      <FormField
                        control={form.control}
                        name='sync_official'
                        render={({ field }) => (
                          <FormItem className={sideDrawerSwitchItemClassName()}>
                            <div className='flex flex-col gap-0.5'>
                              <FormLabel>{t('Allow metadata sync')}</FormLabel>
                              <FormDescription>
                                {t(
                                  'Allows selected fields to be overwritten after a sync preview. No automatic synchronization.'
                                )}
                              </FormDescription>
                            </div>
                            <FormControl>
                              <Switch
                                checked={field.value}
                                onCheckedChange={field.onChange}
                              />
                            </FormControl>
                          </FormItem>
                        )}
                      />
                    </SideDrawerSection>
                  </form>
                </Form>
              )}
              <SheetFooter className={sideDrawerFooterClassName('flex-wrap')}>
                {form.formState.errors.root?.server?.message && (
                  <Alert tone='danger' className='col-span-2 basis-full'>
                    <AlertDescription className='break-words'>
                      {form.formState.errors.root.server.message}
                    </AlertDescription>
                    {conflict && (
                      <Button
                        type='button'
                        variant='outline'
                        className='w-fit'
                        disabled={preview.isFetching}
                        onClick={async () => {
                          const fresh = await preview.refetch()
                          if (fresh.isSuccess) {
                            setRuleAtCreation(undefined)
                            form.clearErrors('root.server')
                          }
                        }}
                      >
                        {t('Refresh vendor preview')}
                      </Button>
                    )}
                  </Alert>
                )}
                <Button
                  variant='outline'
                  onClick={() => close(false)}
                  disabled={isSubmitting}
                >
                  {t('Cancel')}
                </Button>
                <Button
                  form='model-form'
                  type='submit'
                  disabled={isSubmitting || !ready || waitingForPreview}
                >
                  {getRecordSubmitLabel(t, {
                    editing: isEditing,
                    pending: isSubmitting,
                  })}
                </Button>
              </SheetFooter>
            </>
          )}
          {props.open && pricingVisited && savedModel && (
            <div
              hidden={section !== 'pricing'}
              className='flex min-h-0 flex-1 flex-col'
            >
              {savedModel.name_rule !== 0 && (
                <div className='space-y-2 p-4'>
                  <p className='text-muted-foreground text-sm'>
                    {t(
                      'Select a concrete model to configure pricing. Metadata matching does not propagate prices.'
                    )}
                  </p>
                  <Combobox
                    value={pricingName}
                    onValueChange={(value) => {
                      if (pricingDirty) {
                        setPendingPricingName(value ?? '')
                        setCloseConfirm(true)
                      } else {
                        setPricingName(value ?? '')
                      }
                    }}
                    options={(savedModel.matched_models ?? []).map((name) => ({
                      value: name,
                      label: name,
                    }))}
                    aria-label={t('Select model')}
                    className='w-full'
                    placeholder={t('Select model')}
                  />
                </div>
              )}
              {(savedModel.name_rule === 0 || pricingName) && (
                <ModelPricingPanel
                  onDirtyChange={setPricingDirty}
                  key={
                    savedModel.name_rule === 0
                      ? savedModel.model_name
                      : pricingName
                  }
                  modelName={
                    savedModel.name_rule === 0
                      ? savedModel.model_name
                      : pricingName
                  }
                />
              )}
            </div>
          )}
          {props.open && section === 'connections' && savedModel && (
            <ModelConnections model={savedModel} />
          )}
          {creatingVendor && (
            <VendorMutateDialog
              open
              onOpenChange={setCreatingVendor}
              onSelectVendor={(id, created) => {
                if (created) {
                  if (!isEditing && source) {
                    setRuleAtCreation({ name: previewName, preview: source })
                  }
                  setCreatedVendor(created)
                }
                form.setValue('vendor', id, { shouldDirty: true })
              }}
            />
          )}
        </SheetContent>
      </Sheet>
      <ConfirmDialog
        open={closeConfirm}
        onOpenChange={(open) => {
          setCloseConfirm(open)
          if (!open) setPendingPricingName(null)
        }}
        title={t('Discard unsaved changes?')}
        desc={t('Your changes have not been saved.')}
        confirmText={t('Discard changes')}
        handleConfirm={() => {
          setCloseConfirm(false)
          if (pendingPricingName !== null) {
            setPricingName(pendingPricingName)
            setPendingPricingName(null)
            setPricingDirty(false)
          } else {
            props.onOpenChange(false)
          }
        }}
      />
    </>
  )
}
