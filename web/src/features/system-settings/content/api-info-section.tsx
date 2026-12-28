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
import { PlusIcon, TrashIcon, FloppyDiskIcon } from '@phosphor-icons/react'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import * as z from 'zod'

import { BadgeCell } from '@/components/data-table/core/badge-cell'
import { StaticDataTable } from '@/components/data-table/static/static-data-table'
import { StaticRowActions } from '@/components/data-table/static/static-row-actions'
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
import { Checkbox } from '@/components/ui/checkbox'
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
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { getBgColorClass } from '@/lib/colors'
import { isHttpUrl } from '@/lib/content-format'

import { FormDirtyIndicator } from '../components/form-dirty-indicator'
import { FormNavigationGuard } from '../components/form-navigation-guard'
import { SettingsSwitchField } from '../components/settings-form-layout'
import { SettingsSection } from '../components/settings-section'
import { useUpdateOption } from '../hooks/use-update-option'
import {
  ContentEditorDialog,
  ContentListConflict,
} from './content-editor-dialog'
import { useContentList } from './use-content-list'
import { useContentVisibility } from './use-content-visibility'

type ApiInfo = {
  id: number
  url: string
  route: string
  description: string
  color: string
}

type ApiInfoSectionProps = {
  enabled: boolean
  data: string
}

// Match the console's HTTP(S) hosts and catch malformed escapes before
// adding the URL to the list. Query strings may start directly at the host.
function isApiInfoUrl(value: string) {
  if (/\p{Cc}/u.test(value) || !isHttpUrl(value)) return false
  const host = /^https?:\/\/([^/?#]+)(?:[/?#]|$)/.exec(value)?.[1]
  if (!host || !/^[a-z0-9.-]+(?::[0-9]{1,5})?$/i.test(host)) return false
  // The URL constructor resolves dot segments, which can hide malformed
  // escapes from the server's path and fragment checks.
  const path = value.split(/[?#]/, 1)[0]
  const fragment = value.includes('#') ? value.slice(value.indexOf('#')) : ''
  const labels = host.split(':')[0].split('.')
  return (
    labels.every((label) =>
      /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)
    ) && !/%(?![0-9a-f]{2})/i.test(path + fragment)
  )
}

const createApiInfoSchema = (t: (key: string) => string) =>
  z.object({
    url: z
      .string()
      .trim()
      .max(500, t('URL must be 500 characters or fewer'))
      .refine(isApiInfoUrl, t('Must be a valid URL')),
    route: z.string().trim().min(1, t('Route is required')),
    description: z.string().trim().min(1, t('Description is required')),
    color: z.string().min(1, t('Color is required')),
  })

type ApiInfoFormValues = z.infer<ReturnType<typeof createApiInfoSchema>>

const API_INFO_FORM_ID = 'api-info-form'

const colorOptions = [
  { value: 'blue', label: 'Blue' },
  { value: 'green', label: 'Green' },
  { value: 'cyan', label: 'Cyan' },
  { value: 'purple', label: 'Purple' },
  { value: 'pink', label: 'Pink' },
  { value: 'red', label: 'Red' },
  { value: 'orange', label: 'Orange' },
  { value: 'amber', label: 'Amber' },
  { value: 'yellow', label: 'Yellow' },
  { value: 'lime', label: 'Lime' },
  { value: 'teal', label: 'Teal' },
  { value: 'indigo', label: 'Indigo' },
  { value: 'violet', label: 'Violet' },
  { value: 'slate', label: 'Slate' },
]

export function ApiInfoSection({ enabled, data }: ApiInfoSectionProps) {
  const { t } = useTranslation()
  const updateOption = useUpdateOption()
  const apiInfoSchema = createApiInfoSchema(t)
  const {
    items: apiInfoList,
    setDraft: setDraftApiInfoList,
    showDialog,
    setShowDialog,
    showDeleteDialog,
    setShowDeleteDialog,
    conflict,
    selectedIds,
    allSelected,
    toggleSelectAll,
    toggleSelectOne,
    hasChanges,
    save: handleSaveAll,
  } = useContentList<ApiInfo>(
    data,
    'console_setting.api_info',
    updateOption,
    t('Setting updated successfully')
  )
  const visibility = useContentVisibility(
    'console_setting.api_info_enabled',
    enabled,
    updateOption
  )
  const [editingApiInfo, setEditingApiInfo] = useState<ApiInfo | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<'single' | 'batch'>('single')

  const form = useForm<ApiInfoFormValues>({
    resolver: zodResolver(apiInfoSchema),
    defaultValues: {
      url: '',
      route: '',
      description: '',
      color: 'blue',
    },
  })

  const dialogDirty = form.formState.isDirty

  const handleAdd = () => {
    setEditingApiInfo(null)
    form.reset({
      url: '',
      route: '',
      description: '',
      color: 'blue',
    })
    setShowDialog(true)
  }

  const handleEdit = (apiInfo: ApiInfo) => {
    setEditingApiInfo(apiInfo)
    form.reset({
      url: apiInfo.url,
      route: apiInfo.route,
      description: apiInfo.description,
      color: apiInfo.color,
    })
    setShowDialog(true)
  }

  const handleDelete = (apiInfo: ApiInfo) => {
    setEditingApiInfo(apiInfo)
    setDeleteTarget('single')
    setShowDeleteDialog(true)
  }

  const handleBatchDelete = () => {
    if (selectedIds.size === 0) {
      toast.error(t('Please select items to delete'))
      return
    }
    setDeleteTarget('batch')
    setShowDeleteDialog(true)
  }

  const confirmDelete = () => {
    if (deleteTarget === 'single' && editingApiInfo) {
      setDraftApiInfoList(
        apiInfoList.filter((item) => item.id !== editingApiInfo.id)
      )
      toast.success(t('API info deleted. Click "Save Settings" to apply.'))
    } else if (deleteTarget === 'batch') {
      setDraftApiInfoList(
        apiInfoList.filter((item) => !selectedIds.has(item.id))
      )
      toast.success(
        t('{{count}} API entries deleted. Click "Save Settings" to apply.', {
          count: selectedIds.size,
        })
      )
    }
    setShowDeleteDialog(false)
    setEditingApiInfo(null)
  }

  const handleSubmitForm = (values: ApiInfoFormValues) => {
    if (editingApiInfo) {
      setDraftApiInfoList(
        apiInfoList.map((item) =>
          item.id === editingApiInfo.id ? { ...item, ...values } : item
        )
      )
      toast.success(t('API info updated. Click "Save Settings" to apply.'))
    } else {
      const newId = Math.max(...apiInfoList.map((item) => item.id), 0) + 1
      setDraftApiInfoList([...apiInfoList, { id: newId, ...values }])
      toast.success(t('API info added. Click "Save Settings" to apply.'))
    }
    setShowDialog(false)
  }

  const getColorClass = (color: string) => getBgColorClass(color)

  return (
    <SettingsSection title={t('API Addresses')}>
      <FormNavigationGuard when={hasChanges || (showDialog && dialogDirty)} />
      <FormDirtyIndicator isDirty={hasChanges} />
      {conflict && <ContentListConflict />}
      <div className='space-y-4'>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <div className='flex flex-wrap items-center gap-2'>
            <Button onClick={handleAdd} size='sm'>
              <PlusIcon className='mr-2 size-4' />
              {t('Add API')}
            </Button>
            <Button
              onClick={handleBatchDelete}
              size='sm'
              variant='destructive'
              disabled={selectedIds.size === 0}
            >
              <TrashIcon className='mr-2 size-4' />
              {t('Delete (')}
              {selectedIds.size})
            </Button>
            <Button
              onClick={handleSaveAll}
              size='sm'
              variant='secondary'
              disabled={!hasChanges || conflict || updateOption.isPending}
            >
              <FloppyDiskIcon className='mr-2 size-4' />
              {updateOption.isPending ? t('Saving...') : t('Save Settings')}
            </Button>
          </div>
          <SettingsSwitchField
            {...visibility}
            label={t('Enabled')}
            className='py-0'
          />
        </div>

        <StaticDataTable
          emptyTitle={t('No API Domains yet. Click "Add API" to create one.')}
          data={apiInfoList}
          getRowKey={(apiInfo) => apiInfo.id}
          columns={[
            {
              id: 'select',
              header: (
                <Checkbox
                  aria-label={t('Select all')}
                  checked={allSelected}
                  onCheckedChange={toggleSelectAll}
                />
              ),
              className: 'w-12',
              cell: (apiInfo) => (
                <Checkbox
                  aria-label={t('Select {{name}}', { name: apiInfo.route })}
                  checked={selectedIds.has(apiInfo.id)}
                  onCheckedChange={(checked) =>
                    toggleSelectOne(apiInfo.id, checked)
                  }
                />
              ),
            },
            {
              id: 'url',
              header: t('URL'),
              cellClassName: 'max-w-xs truncate font-mono text-sm',
              cell: (apiInfo) => (
                <BadgeCell>
                  <StatusBadge
                    label={apiInfo.url}
                    variant='neutral'
                    copyable={false}
                  />
                </BadgeCell>
              ),
            },
            {
              id: 'route',
              header: t('Route'),
              cell: (apiInfo) => (
                <BadgeCell>
                  <StatusBadge
                    label={apiInfo.route}
                    variant='neutral'
                    copyable={false}
                  />
                </BadgeCell>
              ),
            },
            {
              id: 'description',
              header: t('Description'),
              cellClassName: 'max-w-xs truncate',
              cell: (apiInfo) => apiInfo.description,
            },
            {
              id: 'color',
              header: t('Color'),
              cell: (apiInfo) => (
                <div className='flex items-center gap-2'>
                  <div
                    className={`size-4 rounded-full ${getColorClass(apiInfo.color)}`}
                  />
                  <span className='text-sm'>
                    {t(
                      colorOptions.find(
                        (option) => option.value === apiInfo.color
                      )?.label ?? apiInfo.color
                    )}
                  </span>
                </div>
              ),
            },
            {
              id: 'actions',
              header: t('Actions'),
              cell: (apiInfo) => (
                <StaticRowActions
                  editLabel={t('Edit')}
                  deleteLabel={t('Delete')}
                  menuLabel={t('Open menu')}
                  onEdit={() => handleEdit(apiInfo)}
                  onDelete={() => handleDelete(apiInfo)}
                />
              ),
            },
          ]}
        />
      </div>

      <ContentEditorDialog
        open={showDialog}
        onOpenChange={setShowDialog}
        title={editingApiInfo ? t('Edit API Shortcut') : t('Add API Shortcut')}
        description={t('Configure API documentation links for the dashboard')}
        formId={API_INFO_FORM_ID}
        dirty={dialogDirty}
        editing={Boolean(editingApiInfo)}
      >
        <Form {...form}>
          <form
            id={API_INFO_FORM_ID}
            onSubmit={form.handleSubmit(handleSubmitForm)}
            className='space-y-4'
          >
            <FormField
              control={form.control}
              name='url'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('API URL')}</FormLabel>
                  <FormControl>
                    <Input
                      placeholder={t('https://api.example.com')}
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name='route'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Route Description')}</FormLabel>
                  <FormControl>
                    <Input placeholder={t('e.g., CN2 GIA')} {...field} />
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
                    <Input
                      placeholder={t(
                        'e.g., Recommended for China Mainland Users'
                      )}
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name='color'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Badge Color')}</FormLabel>
                  <Select
                    items={colorOptions.map((option) => ({
                      value: option.value,
                      label: (
                        <div className='flex items-center gap-2'>
                          <div
                            className={`size-4 rounded-full ${getBgColorClass(option.value)}`}
                          />
                          {t(option.label)}
                        </div>
                      ),
                    }))}
                    onValueChange={field.onChange}
                    value={field.value}
                  >
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue placeholder={t('Select a color')} />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent alignItemWithTrigger={false}>
                      <SelectGroup>
                        {colorOptions.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            <div className='flex items-center gap-2'>
                              <div
                                className={`size-4 rounded-full ${getBgColorClass(option.value)}`}
                              />
                              {t(option.label)}
                            </div>
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                  <FormDescription>
                    {t('Visual indicator color for the API card')}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
          </form>
        </Form>
      </ContentEditorDialog>

      <AlertDialog open={showDeleteDialog} onOpenChange={setShowDeleteDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('Are you sure?')}</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteTarget === 'single'
                ? t('This API shortcut will be removed from the list.')
                : t('{{count}} API shortcuts will be removed from the list.', {
                    count: selectedIds.size,
                  })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('Cancel')}</AlertDialogCancel>
            <AlertDialogAction variant='destructive' onClick={confirmDelete}>
              {t('Delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsSection>
  )
}
