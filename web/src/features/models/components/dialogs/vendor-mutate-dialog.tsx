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
import { isAxiosError } from 'axios'
import { useEffect, useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import {
  sideDrawerContentClassName,
  sideDrawerFooterClassName,
  sideDrawerFormClassName,
  sideDrawerHeaderClassName,
} from '@/components/drawer-layout'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { LobeIconField } from '@/components/lobe-icon-field'
import { Button } from '@/components/ui/button'
import {
  Form,
  FormControl,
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
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { formatTimestampToDate } from '@/lib/format'
import { getRecordSubmitLabel } from '@/lib/record-submit-label'
import { createServerError } from '@/lib/server-error-message'

import { createVendor, getVendor, updateVendor } from '../../api'
import { vendorsQueryKeys } from '../../lib'
import {
  vendorFormSchema,
  type Vendor,
  type VendorFormValues,
} from '../../types'
import { invalidateVendorData, vendorErrorMessage } from '../../vendor-api'
import type { VendorLinkedModels } from '../vendor-linked-models'

const vendorTabClassName =
  'h-auto min-h-6 min-w-0 px-1 text-balance wrap-anywhere whitespace-normal max-[28rem]:text-xs max-[22rem]:px-4'

export function VendorMutateDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  currentVendor?: Vendor | null
  linkedModels?: typeof VendorLinkedModels
  onSelectVendor?: (id: number, created?: Vendor) => void
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const id = props.currentVendor?.id
  const LinkedModels = props.linkedModels
  const [section, setSection] = useState('details')
  const [confirmClose, setConfirmClose] = useState(false)
  const [loadedKey, setLoadedKey] = useState<number>()
  const ready = loadedKey === (id ?? 0)
  const pendingNavigation = useRef<(() => void) | null>(null)
  const saving = useRef(false)
  const form = useForm({
    resolver: zodResolver(vendorFormSchema),
    defaultValues: { name: '', description: '', icon: '', version: '' },
  })
  const query = useQuery({
    meta: { redirectOn500: false },
    queryKey: vendorsQueryKeys.detail(id ?? 0),
    queryFn: async () => {
      if (!id) throw new Error(t('Select a saved vendor.'))
      const response = await getVendor(id)
      if (!response.success || !response.data) {
        throw createServerError(response, t('Failed to load vendor'))
      }
      return response.data
    },
    enabled: props.open && Boolean(id),
    staleTime: 0,
  })
  useEffect(() => {
    if (!props.open) {
      setLoadedKey(undefined)
      return
    }
    if (ready) return
    if (id && (query.fetchStatus !== 'idle' || !query.isSuccess)) return
    const value = query.data
    form.reset({
      name: id ? (value?.name ?? '') : '',
      description: id ? (value?.description ?? '') : '',
      icon: id ? (value?.icon ?? '') : '',
      version: id ? (value?.version ?? '') : '',
    })
    setLoadedKey(id ?? 0)
    setSection('details')
  }, [
    props.open,
    id,
    ready,
    query.data,
    query.fetchStatus,
    query.isSuccess,
    form,
  ])
  const save = useMutation({
    meta: { errorToast: false, redirectOn500: false },
    mutationFn: async (values: VendorFormValues) => {
      const response = id
        ? await updateVendor({ ...values, id })
        : await createVendor(values)
      if (!response.success) {
        throw createServerError(response, t('Operation failed'))
      }
      return response.data
    },
    onSuccess: async (vendor) => {
      await invalidateVendorData(client)
      toast.success(
        id ? t('Vendor updated successfully') : t('Vendor created successfully')
      )
      form.reset(form.getValues())
      if (!id && vendor?.id) props.onSelectVendor?.(vendor.id, vendor)
      props.onOpenChange(false)
    },
    onSettled: () => {
      saving.current = false
    },
  })
  const duplicate = isAxiosError<{
    code: string
    data?: { existing_vendor_id: number }
  }>(save.error)
    ? save.error.response?.data
    : undefined
  const existingId =
    duplicate?.code === 'VENDOR_DUPLICATE' &&
    form.watch('name').trim() === save.variables?.name
      ? duplicate.data?.existing_vendor_id
      : undefined
  const isDirty = form.formState.isDirty
  const vendorName =
    form.formState.defaultValues?.name || props.currentVendor?.name
  const close = (open: boolean) => {
    if (open || save.isPending) return false
    if (isDirty) {
      setConfirmClose(true)
      return false
    }
    props.onOpenChange(false)
    return true
  }
  return (
    <>
      <Sheet open={props.open} onOpenChange={close}>
        <SheetContent className={sideDrawerContentClassName('sm:max-w-3xl')}>
          <SheetHeader className={sideDrawerHeaderClassName()}>
            <SheetTitle className='pr-6 break-all'>
              {id ? vendorName : t('Create Vendor')}
            </SheetTitle>
            <SheetDescription>
              {props.onSelectVendor
                ? t(
                    'The vendor is added to the directory immediately. Submit the model form to link it to this vendor.'
                  )
                : t('Manage vendor details and linked model records.')}
            </SheetDescription>
          </SheetHeader>
          {id && LinkedModels && (
            <Tabs
              value={section}
              onValueChange={setSection}
              className='shrink-0 px-4 pt-3 sm:px-6'
            >
              <TabsList className='grid w-full grid-cols-2 items-stretch group-data-horizontal/tabs:h-auto'>
                <TabsTrigger value='details' className={vendorTabClassName}>
                  {t('Vendor details')}
                </TabsTrigger>
                <TabsTrigger value='models' className={vendorTabClassName}>
                  {t('Linked models')} ({query.data?.model_count ?? 0})
                </TabsTrigger>
              </TabsList>
            </Tabs>
          )}
          {section === 'details' && (
            <>
              <div className='min-h-0 flex-1 overflow-y-auto'>
                {!ready && !query.isError && <LoadingState />}
                {!ready && query.isError && (
                  <ErrorState
                    description={vendorErrorMessage(query.error)}
                    onRetry={() => void query.refetch()}
                  />
                )}
                {ready && (
                  <Form {...form}>
                    <form
                      id='vendor-mutate-form'
                      inert={save.isPending}
                      className={sideDrawerFormClassName()}
                      onSubmit={form.handleSubmit((values) => {
                        if (saving.current) return
                        saving.current = true
                        save.mutate(values)
                      })}
                    >
                      <FormField
                        control={form.control}
                        name='name'
                        render={({ field }) => (
                          <FormItem
                            textLimit={{ value: field.value.trim(), max: 128 }}
                          >
                            <FormLabel required>{t('Vendor Name')}</FormLabel>
                            <FormControl>
                              <Input {...field} />
                            </FormControl>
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
                              <Textarea rows={4} {...field} />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                      <FormField
                        control={form.control}
                        name='icon'
                        render={({ field }) => (
                          <FormItem
                            textLimit={{ value: field.value, max: 128 }}
                          >
                            <FormLabel>{t('Icon')}</FormLabel>
                            <FormControl>
                              <LobeIconField
                                value={field.value ?? ''}
                                onChange={field.onChange}
                              />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                      {query.data && id && (
                        <div className='text-muted-foreground space-y-1 border-t pt-3 text-xs'>
                          <p>
                            {t('Created At')}:{' '}
                            {formatTimestampToDate(query.data.created_time)}
                          </p>
                          <p>
                            {t('Updated At')}:{' '}
                            {formatTimestampToDate(query.data.updated_time)}
                          </p>
                        </div>
                      )}
                      {save.isError && (
                        <ErrorState
                          description={vendorErrorMessage(save.error)}
                          action={
                            id ? (
                              <Button
                                variant='outline'
                                type='button'
                                onClick={async () => {
                                  const response = await query.refetch()
                                  if (response.isSuccess) {
                                    form.reset({
                                      name: response.data.name,
                                      description:
                                        response.data.description ?? '',
                                      icon: response.data.icon ?? '',
                                      version: response.data.version,
                                    })
                                    save.reset()
                                  }
                                }}
                              >
                                {t('Reload vendor details')}
                              </Button>
                            ) : undefined
                          }
                        />
                      )}
                    </form>
                  </Form>
                )}
              </div>
              <SheetFooter className={sideDrawerFooterClassName()}>
                {props.onSelectVendor && existingId && (
                  <Button
                    variant='outline'
                    type='button'
                    onClick={() => {
                      props.onSelectVendor?.(existingId)
                      void client.invalidateQueries({
                        queryKey: vendorsQueryKeys.all,
                      })
                      props.onOpenChange(false)
                    }}
                  >
                    {t('Use existing vendor')}
                  </Button>
                )}
                <Button
                  variant='outline'
                  disabled={save.isPending}
                  onClick={() => close(false)}
                >
                  {t('Cancel')}
                </Button>
                <Button
                  type='submit'
                  form='vendor-mutate-form'
                  disabled={save.isPending || !ready}
                >
                  {getRecordSubmitLabel(t, {
                    editing: Boolean(id),
                    pending: save.isPending,
                  })}
                </Button>
              </SheetFooter>
            </>
          )}
          {props.open && section === 'models' && query.data && LinkedModels && (
            <LinkedModels
              key={query.data.id}
              vendor={query.data}
              onNavigate={(navigate) => {
                pendingNavigation.current = navigate
                if (close(false)) {
                  pendingNavigation.current = null
                  navigate()
                }
              }}
            />
          )}
        </SheetContent>
      </Sheet>
      <ConfirmDialog
        open={confirmClose}
        onOpenChange={(open) => {
          setConfirmClose(open)
          if (!open) pendingNavigation.current = null
        }}
        title={t('Discard unsaved changes?')}
        desc={t('Your changes have not been saved.')}
        confirmText={t('Discard changes')}
        handleConfirm={() => {
          setConfirmClose(false)
          props.onOpenChange(false)
          pendingNavigation.current?.()
          pendingNavigation.current = null
        }}
      />
    </>
  )
}
