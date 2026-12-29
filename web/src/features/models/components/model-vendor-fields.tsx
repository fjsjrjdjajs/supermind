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
import { PlusIcon } from '@phosphor-icons/react'
import { useFormContext } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { LobeIconField } from '@/components/lobe-icon-field'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Combobox } from '@/components/ui/combobox'
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { getServerErrorMessage } from '@/lib/server-error-message'

import { getNameRuleOptions } from '../constants'
import type { ModelFormValues } from '../lib/model-form'
import { vendorAssignmentLabel } from '../lib/model-utils'
import type { ModelVendorPreview, Vendor } from '../types'
import { useVendorDirectory, type useModelVendorPreview } from '../vendor-api'

export function ModelVendorFields(props: {
  choice: number | 'auto'
  preview: ReturnType<typeof useModelVendorPreview>
  previewName: string
  inherited: ModelVendorPreview['inherited_rule']
  visible: boolean
  createdVendor?: Vendor
  onCreate: () => void
}) {
  const { t } = useTranslation()
  const form = useFormContext<ModelFormValues>()
  const directory = useVendorDirectory()
  const vendors = directory.data ?? []
  const created = props.createdVendor
  const choices =
    created && !vendors.some((vendor) => vendor.id === created.id)
      ? [created, ...vendors]
      : vendors
  const automatic = props.preview.data?.auto_vendor
  const selected =
    props.choice === 'auto'
      ? automatic
      : choices.find((vendor) => vendor.id === props.choice)
  const options = [
    { value: 'auto', label: vendorAssignmentLabel(t, automatic?.name, true) },
    { value: '0', label: t('No vendor') },
    ...choices.map((vendor) => ({
      value: String(vendor.id),
      label: vendor.name,
    })),
  ]
  if (typeof props.choice === 'number' && props.choice > 0 && !selected) {
    options.push({
      value: String(props.choice),
      label: t('Vendor #{{id}}', { id: props.choice }),
    })
  }

  let hint = t(
    'Assigned manually. Select Automatic to detect the vendor again.'
  )
  if (props.choice === 0) hint = t('Automatic detection is off.')
  if (props.choice === 'auto') {
    hint = t('Detected separately for each matching model.')
    if (form.watch('name_rule') === 0) {
      hint = t('Enter a model name to detect its vendor.')
      if (props.previewName && props.preview.isPending) hint = t('Loading')
      if (props.preview.isSuccess) {
        hint = automatic
          ? t('Detected from the model name.')
          : t('Vendor not identified')
      }
    }
  }
  const rule = props.inherited

  return (
    <>
      <FormField
        control={form.control}
        name='vendor'
        render={({ field }) => (
          <FormItem>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <FormLabel>{t('Model vendor')}</FormLabel>
              <Button
                type='button'
                size='sm'
                variant='outline'
                onClick={props.onCreate}
              >
                <PlusIcon />
                {t('Create Vendor')}
              </Button>
            </div>
            <FormControl>
              <Combobox
                options={options}
                onValueChange={(value) =>
                  field.onChange(
                    !value || value === 'auto' ? 'auto' : Number(value)
                  )
                }
                value={String(props.choice)}
                className='w-full'
                searchPlaceholder={t('Search vendors')}
                emptyText={t('No vendors found')}
              />
            </FormControl>
            <FormDescription role='status'>
              {!props.preview.isError && <span>{hint}</span>}
              {directory.isPending && (
                <span className='block'>{t('Loading vendors…')}</span>
              )}
              {directory.isSuccess && !choices.length && (
                <span className='block'>
                  {t('The vendor directory is empty.')}
                </span>
              )}
            </FormDescription>
            {Object.entries({ preview: props.preview, directory }).map(
              ([key, query]) =>
                query.isError && (
                  <p
                    key={key}
                    role='alert'
                    className='text-destructive text-xs'
                  >
                    {getServerErrorMessage(query.error)}{' '}
                    <Button
                      type='button'
                      variant='link'
                      size='xs'
                      disabled={query.isFetching}
                      onClick={() => void query.refetch()}
                    >
                      {t('Retry')}
                    </Button>
                  </p>
                )
            )}
            <FormMessage />
          </FormItem>
        )}
      />
      {rule && (
        <Alert tone='warning' role='status'>
          <AlertDescription className='break-words'>
            {t(
              'The rule {{rule}} will no longer apply after you save this model. All fields in this form replace the rule’s metadata, including blank fields.',
              {
                rule: [
                  getNameRuleOptions(t)[rule.name_rule]?.label,
                  rule.model_name,
                ].join(' · '),
              }
            )}
            <span className='block'>
              {t('Model square visibility')} ·{' '}
              {rule.status === 1 ? t('Allowed') : t('Not listed')} →{' '}
              {props.visible ? t('Allowed') : t('Not listed')}
            </span>
          </AlertDescription>
        </Alert>
      )}
      <FormField
        control={form.control}
        name='icon'
        render={({ field }) => (
          <FormItem textLimit={{ value: field.value, max: 128 }}>
            <FormLabel>{t('Icon')}</FormLabel>
            <FormControl>
              <LobeIconField
                value={field.value ?? ''}
                onChange={field.onChange}
                allowInheritance
                inheritedIcon={selected?.icon}
                inheritedName={selected?.name}
              />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
    </>
  )
}
