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
  CaretDownIcon,
  KeyIcon,
  SlidersHorizontalIcon,
  CardholderIcon,
} from '@phosphor-icons/react'
import { useQuery } from '@tanstack/react-query'
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type SyntheticEvent,
} from 'react'
import { useForm, type SubmitErrorHandler } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { DateTimePicker } from '@/components/datetime-picker'
import { DraftNumberInput } from '@/components/draft-number-input'
import {
  SideDrawerSection,
  SideDrawerSectionHeader,
  sideDrawerContentClassName,
  sideDrawerFooterClassName,
  sideDrawerFormClassName,
  sideDrawerHeaderClassName,
  sideDrawerSwitchItemClassName,
} from '@/components/drawer-layout'
import { ErrorState } from '@/components/error-state'
import { MultiSelect } from '@/components/multi-select'
import { Alert, AlertAction, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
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
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { RelatedPolicyLink } from '@/features/system-settings/request-policies/related-policy-link'
import { useStatus } from '@/hooks/use-status'
import { getUserModels, getUserGroups } from '@/lib/api'
import { getCurrencyDisplay, getCurrencyLabel } from '@/lib/currency'
import { getGroupLabel } from '@/lib/group-options'
import { handleServerError } from '@/lib/handle-server-error'
import { getRecordSubmitLabel } from '@/lib/record-submit-label'
import {
  requireServerSuccess,
  translateServerText,
} from '@/lib/server-error-message'
import { addTimeToDate } from '@/lib/time'
import { cn } from '@/lib/utils'

import {
  createApiKey,
  updateApiKey,
  getApiKey,
  getTokenAutoGroups,
} from '../api'
import { DEFAULT_GROUP, ERROR_MESSAGES, SUCCESS_MESSAGES } from '../constants'
import {
  apiKeyNameLimit,
  getApiKeyFormSchema,
  type ApiKeyFormValues,
  getApiKeyFormDefaultValues,
  transformFormDataToPayload,
  transformApiKeyToFormDefaults,
} from '../lib'
import type { ApiKey } from '../types'
import {
  ApiKeyGroupCombobox,
  type ApiKeyGroupOption,
} from './api-key-group-combobox'
import { useApiKeys } from './api-keys-provider'
import { AutoGroupOrderEditor } from './auto-group-order-editor'

const settingsQueryOptions = {
  retry: false,
  meta: { errorToast: false, redirectOn500: false },
}

type ApiKeyMutateDrawerProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  currentRow?: ApiKey
}

export function ApiKeysMutateDrawer({
  open,
  onOpenChange,
  currentRow,
}: ApiKeyMutateDrawerProps) {
  const { t } = useTranslation()
  const isUpdate = !!currentRow
  const currentRowId = currentRow?.id
  const { triggerRefresh } = useApiKeys()
  const { status, loading: statusLoading } = useStatus()
  const submitLock = useRef<symbol | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [initializedTarget, setInitializedTarget] = useState<string | null>(
    null
  )
  const defaultUseAutoGroup = status?.default_use_auto_group === true

  // Fetch models
  const {
    data: modelsData,
    isError: modelsError,
    isFetching: modelsFetching,
    refetch: refetchModels,
  } = useQuery({
    ...settingsQueryOptions,
    queryKey: ['user-models'],
    queryFn: async () => requireServerSuccess(await getUserModels()),
    enabled: open && advancedOpen,
    staleTime: 0,
  })

  // Fetch groups
  const groupsQuery = useQuery({
    ...settingsQueryOptions,
    queryKey: ['user-groups'],
    queryFn: async () => requireServerSuccess(await getUserGroups()),
    enabled: open,
    staleTime: 0,
  })

  const apiKeyQuery = useQuery({
    ...settingsQueryOptions,
    queryKey: ['api-key', currentRowId],
    queryFn: async () =>
      requireServerSuccess(await getApiKey(currentRowId ?? 0)),
    enabled: open && isUpdate && currentRowId !== undefined,
    staleTime: 0,
  })

  const autoGroupsQuery = useQuery({
    ...settingsQueryOptions,
    queryKey: ['token-auto-groups'],
    queryFn: async () => requireServerSuccess(await getTokenAutoGroups()),
    enabled: open,
    staleTime: 0,
  })

  const groupsData = groupsQuery.data
  const autoGroupsData = autoGroupsQuery.data
  const apiKeyData = apiKeyQuery.data
  const requiredQueries = isUpdate
    ? [groupsQuery, autoGroupsQuery, apiKeyQuery]
    : [groupsQuery, autoGroupsQuery]
  const waitingForSettings = requiredQueries.some(
    (query) => !query.isFetched || query.isFetching
  )
  const failedSettings = requiredQueries.filter(
    (query) => query.isError || (query.isSuccess && query.data?.data == null)
  )
  const settingsUnavailable = failedSettings.length > 0
  const models = modelsData?.data || []
  const groups = useMemo<ApiKeyGroupOption[]>(
    () =>
      Object.entries(groupsData?.data || {})
        .filter(([key]) => key !== DEFAULT_GROUP)
        .map(([key, info]) => ({
          value: key,
          label: getGroupLabel(key, t),
          desc:
            info.desc && info.desc !== key
              ? translateServerText(t, info.desc)
              : undefined,
          ratio: info.ratio,
        })),
    [groupsData, t]
  )
  const backendHasAuto = groups.some((g) => g.value === 'auto')
  const autoGroupOptions = useMemo(
    () =>
      groups.filter(
        ({ value }) =>
          value !== 'auto' &&
          groupsData?.data?.[value]?.auto_selectable !== false
      ),
    [groups, groupsData]
  )
  const availableAutoGroupNames = useMemo(
    () => autoGroupOptions.map((g) => g.value),
    [autoGroupOptions]
  )
  const globalAutoGroups = useMemo(() => {
    const available = new Set(availableAutoGroupNames)
    return (autoGroupsData?.data?.groups || []).filter((group) =>
      available.has(group)
    )
  }, [autoGroupsData, availableAutoGroupNames])
  const globalAutoGroupOptions = useMemo(() => {
    const groupsByValue = new Map(groups.map((group) => [group.value, group]))
    return globalAutoGroups.flatMap((group) => {
      const option = groupsByValue.get(group)
      return option ? [option] : []
    })
  }, [globalAutoGroups, groups])
  const maxAutoGroups =
    Number.isInteger(autoGroupsData?.data?.max_count) &&
    Number(autoGroupsData?.data?.max_count) > 0
      ? Number(autoGroupsData?.data?.max_count)
      : 5
  const schema = useMemo(
    () => getApiKeyFormSchema(t, maxAutoGroups),
    [t, maxAutoGroups]
  )

  const form = useForm<ApiKeyFormValues>({
    resolver: zodResolver(schema),
    defaultValues: getApiKeyFormDefaultValues(defaultUseAutoGroup),
  })

  // Load existing data when updating
  useEffect(() => {
    if (!open) {
      submitLock.current = null
      setIsSubmitting(false)
      form.reset(
        getApiKeyFormDefaultValues(defaultUseAutoGroup && backendHasAuto)
      )
      setInitializedTarget(null)
      return
    }
    if (waitingForSettings || settingsUnavailable) return
    if (!isUpdate && statusLoading) return

    const target = isUpdate && currentRow ? `update:${currentRow.id}` : 'create'
    if (initializedTarget === target) return
    if (isUpdate && currentRow) {
      if (apiKeyData?.success && apiKeyData.data) {
        form.reset(
          transformApiKeyToFormDefaults(
            apiKeyData.data,
            availableAutoGroupNames,
            maxAutoGroups
          )
        )
        setInitializedTarget(target)
      }
    } else {
      form.reset(
        getApiKeyFormDefaultValues(defaultUseAutoGroup && backendHasAuto)
      )
      setInitializedTarget(target)
    }
  }, [
    open,
    isUpdate,
    currentRow,
    form,
    defaultUseAutoGroup,
    statusLoading,
    backendHasAuto,
    waitingForSettings,
    settingsUnavailable,
    apiKeyData,
    availableAutoGroupNames,
    maxAutoGroups,
    initializedTarget,
  ])

  const formTarget =
    isUpdate && currentRow ? `update:${currentRow.id}` : 'create'
  const isFormInitialized = initializedTarget === formTarget
  const showLoadError =
    !isFormInitialized && !waitingForSettings && settingsUnavailable
  const selectedGroup = form.watch('group')
  // An existing pin must remain reversible until the user saves the draft.
  const onlyMainGroup = groups.length === 1 && groups[0]?.value === 'default'
  const showGroup =
    !onlyMainGroup || !!selectedGroup || (isUpdate && !!apiKeyData?.data?.group)

  // The form stays inert until its data loads. A drawer that opens before then
  // focuses itself and hands focus to the first field once the form is ready,
  // unless the user has already moved it to a control in the drawer; a drawer
  // that opens on loaded data focuses the first field directly (initialFocus).
  const drawerRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open || !isFormInitialized) return
    const drawer = drawerRef.current
    if (!drawer) return
    const focused = drawer.ownerDocument.activeElement
    if (focused === drawer || !drawer.contains(focused)) {
      form.setFocus('name')
    }
  }, [open, isFormInitialized, form])

  // Never move an existing key to another group when editing an unrelated field.
  useEffect(() => {
    if (!isFormInitialized || isUpdate || groups.length === 0) return
    const currentGroup = selectedGroup
    if (currentGroup && !groups.some((g) => g.value === currentGroup)) {
      form.setValue('group', DEFAULT_GROUP)
      if (currentGroup === 'auto') {
        form.setValue('auto_groups', [])
        form.setValue('auto_groups_mode', 'inherit')
        form.setValue('cross_group_retry', false)
      }
    }
  }, [groups, form, selectedGroup, isUpdate, isFormInitialized])

  const saveKeys = async (data: ApiKeyFormValues): Promise<boolean> => {
    setIsSubmitting(true)
    try {
      const basePayload = transformFormDataToPayload(data)

      if (isUpdate && currentRow) {
        // The editor only shows available steps. Omitting an unchanged order
        // preserves any temporarily unavailable groups on the server.
        const preserveOrder =
          form.formState.defaultValues?.group === 'auto' &&
          data.group === 'auto' &&
          !form.getFieldState('auto_groups_mode').isDirty &&
          !form.getFieldState('auto_groups').isDirty
        const { auto_groups, ...settings } = basePayload
        const result = await updateApiKey({
          ...settings,
          ...(preserveOrder ? {} : { auto_groups }),
          id: currentRow.id,
          // The displayed balance may have changed while the drawer was open.
          preserve_quota:
            !form.getFieldState('unlimited_quota').isDirty &&
            !form.getFieldState('remain_quota_dollars').isDirty,
        })
        if (result.success) {
          toast.success(t(SUCCESS_MESSAGES.API_KEY_UPDATED))
          triggerRefresh()
          return true
        } else {
          handleServerError(result, t(ERROR_MESSAGES.UPDATE_FAILED))
        }
      } else {
        // Create mode - handle batch creation
        const count = data.tokenCount || 1
        let successCount = 0

        for (let i = 0; i < count; i++) {
          const result = await createApiKey({
            ...basePayload,
            name:
              i === 0 && data.name
                ? data.name
                : `${data.name || 'default'}-${Math.random().toString(36).slice(2, 8)}`,
          })
          if (result.success) {
            successCount++
          } else {
            handleServerError(result, t(ERROR_MESSAGES.CREATE_FAILED))
            break
          }
        }

        if (successCount > 0) {
          toast.success(
            t('Successfully created {{count}} API Key(s)', {
              count: successCount,
            })
          )
          triggerRefresh()
          return successCount === count
        }
      }
    } catch (error) {
      handleServerError(error, t(ERROR_MESSAGES.UNEXPECTED))
    }
    return false
  }

  const onInvalid: SubmitErrorHandler<ApiKeyFormValues> = (errors) => {
    // Quantity sits in the folded Advanced Settings. Unfold them when it is
    // wrong, or when it is what makes the name too long (a batch adds a
    // suffix to each name), so the cause is on screen.
    const batch = (form.getValues('tokenCount') ?? 1) > 1
    if (errors.tokenCount || (errors.name && batch)) setAdvancedOpen(true)
    toast.error(t('Please fix the highlighted fields before saving'))
  }

  const handleSubmit = async (event: SyntheticEvent) => {
    event.preventDefault()
    // Enter and the footer button can both fire before validation finishes.
    if (!open || !isFormInitialized || submitLock.current) return
    const submission = Symbol()
    submitLock.current = submission
    let complete = false
    try {
      await form.handleSubmit(async (data) => {
        if (submitLock.current !== submission) return
        complete = await saveKeys(data)
        // A fast response can arrive before the parent closes the drawer.
        // Keep this submission locked until open becomes false.
        if (complete && submitLock.current === submission) onOpenChange(false)
      }, onInvalid)()
    } finally {
      if (!complete && submitLock.current === submission) {
        submitLock.current = null
        setIsSubmitting(false)
      }
    }
  }

  const handleSetExpiry = (months: number, days: number, hours: number) => {
    form.setValue('expired_time', addTimeToDate(months, days, hours) ?? null, {
      shouldDirty: true,
    })
  }

  const { meta: currencyMeta } = getCurrencyDisplay()
  const currencyLabel = getCurrencyLabel()
  const tokensOnly = currencyMeta.kind === 'tokens'
  const quotaLabel = t('Remaining limit ({{currency}})', {
    currency: currencyLabel,
  })
  const quotaPlaceholder = tokensOnly
    ? t('Enter an amount in tokens')
    : t('Enter an amount in {{currency}}', { currency: currencyLabel })
  const keyCount = form.watch('tokenCount') ?? 1
  const autoGroupsMode = form.watch('auto_groups_mode')
  const unlimitedQuota = form.watch('unlimited_quota')

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        ref={drawerRef}
        initialFocus={() => (isFormInitialized ? true : drawerRef.current)}
        className={sideDrawerContentClassName(
          'max-w-none outline-none sm:!max-w-[620px]'
        )}
      >
        <SheetHeader className={sideDrawerHeaderClassName()}>
          <SheetTitle>
            {isUpdate ? t('Update API Key') : t('Create API Key')}
          </SheetTitle>
          <SheetDescription>
            {isUpdate
              ? t('Update the API key by providing necessary info.')
              : t('Add a new API key by providing necessary info.')}
          </SheetDescription>
        </SheetHeader>
        {showLoadError && (
          <div className={sideDrawerFormClassName()} role='alert'>
            <ErrorState
              title={t('Failed to load API key settings')}
              onRetry={() => {
                for (const query of failedSettings) void query.refetch()
              }}
            />
          </div>
        )}
        <Form {...form}>
          <form
            id='api-key-form'
            onSubmit={handleSubmit}
            aria-busy={!isFormInitialized && !showLoadError}
            inert={!isFormInitialized || isSubmitting ? true : undefined}
            className={sideDrawerFormClassName(
              showLoadError ? 'hidden' : 'gap-5'
            )}
          >
            <SideDrawerSection>
              <SideDrawerSectionHeader
                title={t('Basic Information')}
                description={t('Set API key basic information')}
                icon={<KeyIcon className='size-4' />}
              />
              <FormField
                control={form.control}
                name='name'
                render={({ field }) => (
                  <FormItem
                    textLimit={{
                      value: field.value,
                      max: apiKeyNameLimit(keyCount),
                    }}
                  >
                    <FormLabel>{t('Name')}</FormLabel>
                    <FormControl>
                      <Input
                        {...field}
                        placeholder={t('Enter a name')}
                        onChange={(event) =>
                          form.setValue('name', event.target.value, {
                            shouldDirty: true,
                            shouldValidate: true,
                          })
                        }
                      />
                    </FormControl>
                    {keyCount > 1 && (
                      <FormDescription>
                        {t(
                          'For multiple keys, use up to {{max}} characters. A suffix is added automatically.',
                          { max: apiKeyNameLimit(keyCount) }
                        )}
                      </FormDescription>
                    )}
                    <FormMessage />
                  </FormItem>
                )}
              />

              {showGroup && (
                <FormField
                  control={form.control}
                  name='group'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Group')}</FormLabel>
                      <FormControl>
                        <ApiKeyGroupCombobox
                          options={[
                            {
                              value: DEFAULT_GROUP,
                              label: t('Same as account'),
                            },
                            ...groups,
                          ]}
                          value={field.value}
                          onValueChange={(group) => {
                            field.onChange(group)
                            if (group === 'auto') {
                              form.setValue('cross_group_retry', true, {
                                shouldDirty: true,
                              })
                              return
                            }
                            form.setValue('cross_group_retry', false, {
                              shouldDirty: true,
                            })
                          }}
                          placeholder={
                            isUpdate && field.value
                              ? t('{{group}} (Unavailable)', {
                                  group: getGroupLabel(field.value, t),
                                })
                              : t('Select a group')
                          }
                        />
                      </FormControl>
                      {field.value !== 'auto' && (
                        <FormDescription>
                          {field.value
                            ? t(
                                'This key stays linked to this group if your account changes groups. Select “Same as account” to unlink it.'
                              )
                            : t(
                                'This key follows changes to your account group.'
                              )}
                        </FormDescription>
                      )}
                      <FormMessage />
                    </FormItem>
                  )}
                />
              )}

              {selectedGroup === 'auto' && (
                <FormField
                  control={form.control}
                  name='auto_groups'
                  render={({ field }) => (
                    <FormItem className='min-w-0 grid-cols-1'>
                      <FormLabel>{t('Auto group order')}</FormLabel>
                      <FormDescription>
                        {t(
                          'Choose and order the groups this API key will try.'
                        )}
                      </FormDescription>
                      <FormControl>
                        <AutoGroupOrderEditor
                          value={field.value}
                          mode={autoGroupsMode}
                          options={autoGroupOptions}
                          globalOptions={globalAutoGroupOptions}
                          maxCount={maxAutoGroups}
                          onChange={(value) => {
                            form.setValue('auto_groups_mode', value.mode, {
                              shouldDirty: true,
                              shouldValidate: false,
                            })
                            form.setValue(
                              'auto_groups',
                              value.groups.slice(0, maxAutoGroups),
                              {
                                shouldDirty: true,
                                shouldValidate: true,
                              }
                            )
                          }}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              )}

              {selectedGroup === 'auto' && (
                <FormField
                  control={form.control}
                  name='cross_group_retry'
                  render={({ field }) => (
                    <FormItem className={sideDrawerSwitchItemClassName()}>
                      <div className='flex flex-col gap-0.5'>
                        <FormLabel>{t('Cross-group retry')}</FormLabel>
                        <FormDescription className='line-clamp-2 sm:line-clamp-none'>
                          {t(
                            'When enabled, if channels in the current group fail, it will try channels in the next group in order.'
                          )}
                          <RelatedPolicyLink section='routing' />
                        </FormDescription>
                      </div>
                      <FormControl>
                        <Switch
                          checked={!!field.value}
                          onCheckedChange={field.onChange}
                        />
                      </FormControl>
                    </FormItem>
                  )}
                />
              )}

              <FormField
                control={form.control}
                name='expired_time'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Expiration Time')}</FormLabel>
                    <div className='flex flex-col gap-2'>
                      <FormControl>
                        <DateTimePicker
                          value={field.value ?? undefined}
                          onChange={(date) => field.onChange(date ?? null)}
                          placeholder={t('Never expires')}
                          className='min-w-0 [&_input[type=time]]:w-24 sm:[&_input[type=time]]:w-32'
                        />
                      </FormControl>
                      <div className='grid grid-cols-4 gap-2 sm:flex'>
                        <Button
                          type='button'
                          variant='outline'
                          size='sm'
                          className='px-2 text-xs sm:px-3 sm:text-sm'
                          onClick={() => handleSetExpiry(0, 0, 0)}
                        >
                          {t('Never')}
                        </Button>
                        <Button
                          type='button'
                          variant='outline'
                          size='sm'
                          className='px-2 text-xs sm:px-3 sm:text-sm'
                          onClick={() => handleSetExpiry(1, 0, 0)}
                        >
                          {t('1 Month')}
                        </Button>
                        <Button
                          type='button'
                          variant='outline'
                          size='sm'
                          className='px-2 text-xs sm:px-3 sm:text-sm'
                          onClick={() => handleSetExpiry(0, 1, 0)}
                        >
                          {t('1 Day')}
                        </Button>
                        <Button
                          type='button'
                          variant='outline'
                          size='sm'
                          className='px-2 text-xs sm:px-3 sm:text-sm'
                          onClick={() => handleSetExpiry(0, 0, 1)}
                        >
                          {t('1 Hour')}
                        </Button>
                      </div>
                    </div>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </SideDrawerSection>

            <SideDrawerSection>
              <SideDrawerSectionHeader
                title={t('Key limit')}
                description={t('How much this key may spend')}
                icon={<CardholderIcon className='size-4' />}
              />
              <FormField
                control={form.control}
                name='unlimited_quota'
                render={({ field }) => (
                  <FormItem className={sideDrawerSwitchItemClassName()}>
                    <div className='flex flex-col gap-0.5'>
                      <FormLabel>{t('No limit')}</FormLabel>
                      <FormDescription>
                        {t('Only your balance or subscription limits this key')}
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

              {!unlimitedQuota && (
                <FormField
                  control={form.control}
                  name='remain_quota_dollars'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{quotaLabel}</FormLabel>
                      <FormControl>
                        <DraftNumberInput
                          {...field}
                          step={tokensOnly ? 1 : 0.01}
                          placeholder={quotaPlaceholder}
                          onValueChange={field.onChange}
                        />
                      </FormControl>
                      <FormDescription>
                        {tokensOnly
                          ? t('Amount this key can still spend, in tokens')
                          : t(
                              'Amount this key can still spend, in {{currency}}',
                              {
                                currency: currencyLabel,
                              }
                            )}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              )}
            </SideDrawerSection>

            <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen}>
              <SideDrawerSection>
                <CollapsibleTrigger
                  render={
                    <button
                      type='button'
                      className='hover:bg-muted/40 flex w-full items-center gap-3 rounded-md py-1.5 text-left transition-colors'
                    />
                  }
                >
                  <SideDrawerSectionHeader
                    className='flex-1'
                    title={t('Advanced Settings')}
                    description={
                      isUpdate
                        ? t('Set API key access restrictions')
                        : t(
                            'Create several keys at once and set access restrictions'
                          )
                    }
                    icon={<SlidersHorizontalIcon className='size-4' />}
                  />
                  <CaretDownIcon
                    className={cn(
                      'text-muted-foreground size-4 shrink-0 transition-transform',
                      advancedOpen && 'rotate-180'
                    )}
                  />
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <div className='flex flex-col gap-4 pt-2'>
                    {!isUpdate && (
                      <FormField
                        control={form.control}
                        name='tokenCount'
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>{t('Quantity')}</FormLabel>
                            <FormControl>
                              <DraftNumberInput
                                {...field}
                                min='1'
                                placeholder={t('Number of keys to create')}
                                emptyValue={1}
                                onValueChange={(count) => {
                                  field.onChange(count)
                                  if (form.getValues('name')) {
                                    void form.trigger('name')
                                  }
                                }}
                              />
                            </FormControl>
                            <FormDescription>
                              {t(
                                'Create multiple API keys at once (random suffix will be added to names)'
                              )}
                            </FormDescription>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    )}
                    <FormField
                      control={form.control}
                      name='model_limits'
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('Model Limits')}</FormLabel>
                          {modelsError && (
                            <Alert tone='danger'>
                              <AlertTitle>
                                {t('Failed to load models')}
                              </AlertTitle>
                              <AlertAction>
                                <Button
                                  type='button'
                                  variant='outline'
                                  size='sm'
                                  disabled={modelsFetching}
                                  onClick={() => void refetchModels()}
                                >
                                  {t('Retry')}
                                </Button>
                              </AlertAction>
                            </Alert>
                          )}
                          <FormControl>
                            <MultiSelect
                              disabled={
                                !modelsData && (modelsFetching || modelsError)
                              }
                              options={models.map((m) => ({
                                label: m,
                                value: m,
                              }))}
                              selected={field.value}
                              onChange={field.onChange}
                              placeholder={t('Select models')}
                            />
                          </FormControl>
                          <FormDescription>
                            {t(
                              'Leave empty to allow all models available to this key.'
                            )}
                          </FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <FormField
                      control={form.control}
                      name='allow_ips'
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>
                            {t('IP Whitelist (supports CIDR)')}
                          </FormLabel>
                          <FormControl>
                            <Textarea
                              {...field}
                              className='min-h-20 resize-none'
                              placeholder={t(
                                'One IP per line (empty for no restriction)'
                              )}
                              rows={3}
                            />
                          </FormControl>
                          <FormDescription>
                            {t(
                              'Do not over-trust this feature. IP may be spoofed. Please use with nginx, CDN and other gateways.'
                            )}
                          </FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <FormField
                      control={form.control}
                      name='allow_user_quota_query'
                      render={({ field }) => (
                        <FormItem className={sideDrawerSwitchItemClassName()}>
                          <div className='flex flex-col gap-0.5'>
                            <FormLabel>
                              {t('Show account balance through this key')}
                            </FormLabel>
                            <FormDescription>
                              {t(
                                "When enabled, this API key can be used to check your account's balance and spend."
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
                  </div>
                </CollapsibleContent>
              </SideDrawerSection>
            </Collapsible>
          </form>
        </Form>
        <SheetFooter className={sideDrawerFooterClassName()}>
          <SheetClose
            render={<Button variant='outline' className='w-full sm:w-auto' />}
          >
            {isSubmitting ? t('Close') : t('Cancel')}
          </SheetClose>
          <Button
            type='button'
            onClick={handleSubmit}
            disabled={!isFormInitialized || isSubmitting}
            className='w-full sm:w-auto'
          >
            {getRecordSubmitLabel(t, {
              editing: isUpdate,
              pending: isSubmitting,
            })}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
