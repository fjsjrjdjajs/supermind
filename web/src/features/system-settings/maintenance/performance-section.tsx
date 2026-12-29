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
import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import * as z from 'zod'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { StatusBadge } from '@/components/status-badge'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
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
import { Progress } from '@/components/ui/progress'
import { Separator } from '@/components/ui/separator'
import { Switch } from '@/components/ui/switch'
import { toIntlLocale } from '@/i18n/languages'
import { api } from '@/lib/api'
import { handleServerError } from '@/lib/handle-server-error'
import { createServerError } from '@/lib/server-error-message'

import {
  SettingsForm,
  SettingsSwitchContent,
  SettingsSwitchItem,
} from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useResetForm } from '../hooks/use-reset-form'
import { useUpdateOption } from '../hooks/use-update-option'
import { safeNumberFieldProps } from '../utils/numeric-field'

/**
 * IMPORTANT: react-hook-form 7 interprets dotted `name` strings as nested
 * paths. If we declare the schema with literal flat keys like
 * `'performance_setting.disk_cache_enabled'`, the form state diverges from
 * what zod validates and saves silently turn into no-ops. So we model the
 * form internally with proper nested objects and only flatten back to the
 * server-side key format right before persisting.
 */
const perfSchema = z.object({
  performance_setting: z.object({
    disk_cache_enabled: z.boolean(),
    disk_cache_threshold_mb: z.coerce.number().min(1),
    disk_cache_max_size_mb: z.coerce.number().min(100),
    disk_cache_path: z.string(),
    monitor_enabled: z.boolean(),
    monitor_cpu_threshold: z.coerce.number().min(0).max(100),
    monitor_memory_threshold: z.coerce.number().min(0).max(100),
    monitor_disk_threshold: z.coerce.number().min(0).max(100),
  }),
})

type PerfFormInput = z.input<typeof perfSchema>
type PerfFormValues = z.output<typeof perfSchema>

type FlatPerfDefaults = {
  'performance_setting.disk_cache_enabled': boolean
  'performance_setting.disk_cache_threshold_mb': number
  'performance_setting.disk_cache_max_size_mb': number
  'performance_setting.disk_cache_path': string
  'performance_setting.monitor_enabled': boolean
  'performance_setting.monitor_cpu_threshold': number
  'performance_setting.monitor_memory_threshold': number
  'performance_setting.monitor_disk_threshold': number
}

const buildFormDefaults = (defaults: FlatPerfDefaults): PerfFormInput => ({
  performance_setting: {
    disk_cache_enabled: defaults['performance_setting.disk_cache_enabled'],
    disk_cache_threshold_mb:
      defaults['performance_setting.disk_cache_threshold_mb'],
    disk_cache_max_size_mb:
      defaults['performance_setting.disk_cache_max_size_mb'],
    disk_cache_path: defaults['performance_setting.disk_cache_path'] ?? '',
    monitor_enabled: defaults['performance_setting.monitor_enabled'],
    monitor_cpu_threshold:
      defaults['performance_setting.monitor_cpu_threshold'],
    monitor_memory_threshold:
      defaults['performance_setting.monitor_memory_threshold'],
    monitor_disk_threshold:
      defaults['performance_setting.monitor_disk_threshold'],
  },
})

const normalizeFormValues = (values: PerfFormValues): FlatPerfDefaults => ({
  'performance_setting.disk_cache_enabled':
    values.performance_setting.disk_cache_enabled,
  'performance_setting.disk_cache_threshold_mb':
    values.performance_setting.disk_cache_threshold_mb,
  'performance_setting.disk_cache_max_size_mb':
    values.performance_setting.disk_cache_max_size_mb,
  'performance_setting.disk_cache_path':
    values.performance_setting.disk_cache_path ?? '',
  'performance_setting.monitor_enabled':
    values.performance_setting.monitor_enabled,
  'performance_setting.monitor_cpu_threshold':
    values.performance_setting.monitor_cpu_threshold,
  'performance_setting.monitor_memory_threshold':
    values.performance_setting.monitor_memory_threshold,
  'performance_setting.monitor_disk_threshold':
    values.performance_setting.monitor_disk_threshold,
})

const BINARY_BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB']

/** A byte count in binary steps (1 KB = 1024 B), as the host reports memory and disk. */
function formatBinaryBytes(
  bytes: number,
  locales: Intl.LocalesArgument
): string {
  const value = Number.isFinite(bytes) ? bytes : 0
  const unit =
    value === 0
      ? 0
      : Math.min(
          Math.max(Math.floor(Math.log(Math.abs(value)) / Math.log(1024)), 0),
          BINARY_BYTE_UNITS.length - 1
        )
  const amount = new Intl.NumberFormat(locales, {
    maximumFractionDigits: 2,
  }).format(value / 1024 ** unit)
  return `${amount} ${BINARY_BYTE_UNITS[unit]}`
}

interface Props {
  defaultValues: FlatPerfDefaults
}

type PerformanceStats = {
  cache_stats?: {
    current_disk_usage_bytes: number
    disk_cache_max_bytes: number
    active_disk_files: number
    disk_cache_hits: number
    current_memory_usage_bytes: number
    active_memory_buffers: number
    memory_cache_hits: number
  }
  disk_space_info?: {
    total: number
    free: number
    used: number
    used_percent: number
  }
  memory_stats?: {
    alloc: number
    total_alloc: number
    sys: number
    num_gc: number
    num_goroutine: number
  }
  disk_cache_info?: {
    exists: boolean
    path: string
    file_count: number
    total_size: number
  }
  config?: {
    is_running_in_container: boolean
  }
}

export function PerformanceSection(props: Props) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const updateOption = useUpdateOption()
  const cleanupReturnFocus = useRef<HTMLButtonElement>(null)
  const [cleanupOpen, setCleanupOpen] = useState(false)
  const [cleaning, setCleaning] = useState(false)
  const [resetting, setResetting] = useState(false)
  const refreshButton = useRef<HTMLButtonElement>(null)

  const formDefaults = useMemo(
    () => buildFormDefaults(props.defaultValues),
    [props.defaultValues]
  )

  const form = useForm<PerfFormInput, unknown, PerfFormValues>({
    resolver: zodResolver(perfSchema),
    defaultValues: formDefaults,
  })

  const baselineRef = useRef<FlatPerfDefaults>(props.defaultValues)
  const baselineSerializedRef = useRef<string>(
    JSON.stringify(props.defaultValues)
  )

  useEffect(() => {
    const serialized = JSON.stringify(props.defaultValues)
    if (serialized === baselineSerializedRef.current) return
    baselineRef.current = props.defaultValues
    baselineSerializedRef.current = serialized
  }, [props.defaultValues])

  useResetForm(form, updateOption.isPending ? undefined : formDefaults)

  const statsQuery = useQuery({
    queryKey: ['performance', 'stats'],
    queryFn: async ({ signal }): Promise<PerformanceStats | null> => {
      const res = await api.get('/api/performance/stats', {
        signal,
        disableDuplicate: true,
      })
      if (res.data?.success !== true) throw createServerError(res.data)
      return res.data.data ?? null
    },
    staleTime: 0,
    retry: false,
    meta: { redirectOn500: false },
  })
  const stats = statsQuery.data
  const currentStats = statsQuery.isSuccess && statsQuery.isFetchedAfterMount
  const emptyDirectory =
    currentStats &&
    stats?.disk_cache_info?.exists === true &&
    stats.disk_cache_info.file_count === 0
  const emptyCounters =
    currentStats &&
    stats?.cache_stats?.disk_cache_hits === 0 &&
    stats.cache_stats.memory_cache_hits === 0

  const cleanupDisabled = cleaning || statsQuery.isFetching || emptyDirectory
  const resetDisabled = resetting || statsQuery.isFetching || emptyCounters

  const onSubmit = async (values: PerfFormValues) => {
    const normalized = normalizeFormValues(values)
    const changedKeys = (
      Object.keys(normalized) as Array<keyof FlatPerfDefaults>
    ).filter((key) => normalized[key] !== baselineRef.current[key])

    if (changedKeys.length === 0) {
      toast.info(t('No changes to save'))
      return
    }

    await updateOption.saveOptions(
      changedKeys.map((key) => ({ key, value: normalized[key] }))
    )

    baselineRef.current = normalized
    baselineSerializedRef.current = JSON.stringify(normalized)
    form.reset(buildFormDefaults(normalized))
    void statsQuery.refetch()
  }

  const clearDiskCache = async () => {
    if (cleanupDisabled) return
    setCleaning(true)
    try {
      const res = await api.delete('/api/performance/disk_cache')
      if (res.data.success) {
        cleanupReturnFocus.current = refreshButton.current
        setCleanupOpen(false)
        toast.success(t('Disk cache cleared'))
        await statsQuery.refetch()
      } else {
        handleServerError(res.data)
      }
    } catch (error) {
      handleServerError(error, t('Cleanup failed'))
    } finally {
      setCleaning(false)
    }
  }

  const resetStats = async (button: HTMLButtonElement) => {
    if (resetDisabled) return
    setResetting(true)
    try {
      const res = await api.post('/api/performance/reset_stats')
      if (res.data.success) {
        if (document.activeElement === button) refreshButton.current?.focus()
        toast.success(t('Statistics reset'))
        await statsQuery.refetch()
      } else {
        handleServerError(res.data)
      }
    } catch (error) {
      handleServerError(error, t('Reset failed'))
    } finally {
      setResetting(false)
    }
  }

  const forceGC = async () => {
    try {
      const res = await api.post('/api/performance/gc')
      if (res.data.success) {
        toast.success(t('GC executed'))
        void statsQuery.refetch()
      } else {
        handleServerError(res.data)
      }
    } catch (error) {
      handleServerError(error, t('GC execution failed'))
    }
  }

  const diskEnabled = form.watch('performance_setting.disk_cache_enabled')
  const monitorEnabled = form.watch('performance_setting.monitor_enabled')
  const maxCacheSizeRaw = form.watch(
    'performance_setting.disk_cache_max_size_mb'
  )
  const maxCacheSizeMb =
    typeof maxCacheSizeRaw === 'number'
      ? maxCacheSizeRaw
      : Number(maxCacheSizeRaw) || 0

  const lowDiskSpace =
    diskEnabled &&
    stats?.disk_space_info &&
    stats.disk_space_info.free > 0 &&
    maxCacheSizeMb > 0 &&
    stats.disk_space_info.free < maxCacheSizeMb * 1024 * 1024

  const diskCachePercent =
    stats?.cache_stats?.disk_cache_max_bytes &&
    stats.cache_stats.disk_cache_max_bytes > 0
      ? Math.round(
          (stats.cache_stats.current_disk_usage_bytes /
            stats.cache_stats.disk_cache_max_bytes) *
            100
        )
      : 0

  return (
    <SettingsSection title={t('Performance Settings')}>
      <Form {...form}>
        <SettingsForm
          inert={form.formState.isSubmitting || updateOption.isPending}
          onSubmit={form.handleSubmit(onSubmit)}
        >
          <SettingsPageFormActions
            onSave={form.handleSubmit(onSubmit)}
            isSaving={updateOption.isPending}
          />
          {/* Disk Cache Settings */}
          <div>
            <h2 className='text-ui font-semibold'>
              {t('Disk Cache Settings')}
            </h2>
            <p className='text-muted-foreground mt-1 text-xs'>
              {t(
                'When enabled, large request bodies are temporarily stored on disk instead of memory, significantly reducing memory usage. SSD recommended.'
              )}
            </p>
          </div>

          <div className='grid grid-cols-1 items-start gap-4 @3xl/settings:grid-cols-2'>
            <FormField
              control={form.control}
              name='performance_setting.disk_cache_enabled'
              render={({ field }) => (
                <SettingsSwitchItem className='col-span-full'>
                  <SettingsSwitchContent>
                    <FormLabel>{t('Enable Disk Cache')}</FormLabel>
                  </SettingsSwitchContent>
                  <FormControl>
                    <Switch
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  </FormControl>
                </SettingsSwitchItem>
              )}
            />
            <FormField
              control={form.control}
              name='performance_setting.disk_cache_threshold_mb'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Disk Cache Threshold (MB)')}</FormLabel>
                  <FormControl>
                    <Input
                      type='number'
                      min={1}
                      step={1}
                      {...safeNumberFieldProps(field)}
                      disabled={!diskEnabled}
                    />
                  </FormControl>
                  <FormDescription>
                    {t('Use disk cache when request body exceeds this size')}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name='performance_setting.disk_cache_max_size_mb'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Max Disk Cache Size (MB)')}</FormLabel>
                  <FormControl>
                    <Input
                      type='number'
                      min={100}
                      step={1}
                      {...safeNumberFieldProps(field)}
                      disabled={!diskEnabled}
                    />
                  </FormControl>
                  {stats?.disk_space_info &&
                    stats.disk_space_info.total > 0 && (
                      <FormDescription>
                        {t('Free: {{free}} / Total: {{total}}', {
                          free: formatBinaryBytes(
                            stats.disk_space_info.free,
                            locale
                          ),
                          total: formatBinaryBytes(
                            stats.disk_space_info.total,
                            locale
                          ),
                        })}
                      </FormDescription>
                    )}
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>

          {lowDiskSpace && (
            <Alert tone='danger'>
              <AlertDescription>
                {t(
                  'Available disk space ({{free}}) is less than the configured maximum cache size ({{max}}). This may cause cache failures.',
                  {
                    free: formatBinaryBytes(
                      stats?.disk_space_info?.free ?? 0,
                      locale
                    ),
                    max: `${maxCacheSizeMb} MB`,
                  }
                )}
              </AlertDescription>
            </Alert>
          )}

          {!stats?.config?.is_running_in_container && (
            <FormField
              control={form.control}
              name='performance_setting.disk_cache_path'
              render={({ field }) => (
                <FormItem data-settings-form-span='full'>
                  <FormLabel>{t('Cache Directory')}</FormLabel>
                  <FormControl>
                    <Input
                      value={field.value ?? ''}
                      onChange={(event) => field.onChange(event.target.value)}
                      name={field.name}
                      onBlur={field.onBlur}
                      ref={field.ref}
                      disabled={!diskEnabled}
                    />
                  </FormControl>
                  <FormDescription>
                    {t('Leave empty to use system temp directory')}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
          )}

          <Separator />

          {/* System Performance Monitor */}
          <div>
            <h2 className='text-ui font-semibold'>
              {t('System Performance Monitoring')}
            </h2>
            <p className='text-muted-foreground mt-1 text-xs'>
              {t(
                'When performance monitoring is enabled and system resource usage exceeds the set threshold, new Relay requests will be rejected.'
              )}
            </p>
          </div>

          <div className='grid grid-cols-1 items-start gap-4 @4xl/settings:grid-cols-3'>
            <FormField
              control={form.control}
              name='performance_setting.monitor_enabled'
              render={({ field }) => (
                <SettingsSwitchItem className='col-span-full'>
                  <SettingsSwitchContent>
                    <FormLabel>{t('Enable Performance Monitoring')}</FormLabel>
                  </SettingsSwitchContent>
                  <FormControl>
                    <Switch
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  </FormControl>
                </SettingsSwitchItem>
              )}
            />
            <FormField
              control={form.control}
              name='performance_setting.monitor_cpu_threshold'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('CPU Threshold (%)')}</FormLabel>
                  <FormControl>
                    <Input
                      type='number'
                      min={0}
                      max={100}
                      step={1}
                      {...safeNumberFieldProps(field)}
                      disabled={!monitorEnabled}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name='performance_setting.monitor_memory_threshold'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Memory Threshold (%)')}</FormLabel>
                  <FormControl>
                    <Input
                      type='number'
                      min={0}
                      max={100}
                      step={1}
                      {...safeNumberFieldProps(field)}
                      disabled={!monitorEnabled}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name='performance_setting.monitor_disk_threshold'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Disk Threshold (%)')}</FormLabel>
                  <FormControl>
                    <Input
                      type='number'
                      min={0}
                      max={100}
                      step={1}
                      {...safeNumberFieldProps(field)}
                      disabled={!monitorEnabled}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>
        </SettingsForm>
      </Form>

      <Separator />

      {/* Performance Stats Dashboard */}
      <div className='space-y-4'>
        <div className='grid grid-cols-1 items-center gap-2 @md/settings:grid-cols-2 @3xl/settings:flex @3xl/settings:flex-wrap'>
          <h2 className='text-ui col-span-full font-semibold'>
            {t('Performance Monitor')}
          </h2>
          <Button
            ref={refreshButton}
            variant='outline'
            size='sm'
            disabled={statsQuery.isFetching}
            focusableWhenDisabled
            onClick={() => void statsQuery.refetch()}
          >
            {t('Refresh Stats')}
          </Button>
          <Button
            type='button'
            variant='outline'
            size='sm'
            disabled={cleanupDisabled}
            onClick={(event) => {
              cleanupReturnFocus.current = event.currentTarget
              setCleanupOpen(true)
            }}
          >
            {t('Clean up inactive cache')}
          </Button>
          <ConfirmDialog
            open={cleanupOpen}
            onOpenChange={(open) => {
              if (!cleaning) setCleanupOpen(open)
            }}
            finalFocus={() =>
              cleanupReturnFocus.current?.disabled
                ? refreshButton.current
                : cleanupReturnFocus.current
            }
            disabled={cleanupDisabled}
            title={t('Confirm cleanup of inactive disk cache?')}
            desc={t(
              'This will delete temporary cache files that have not been used for more than 10 minutes'
            )}
            destructive
            isLoading={cleaning}
            confirmText={t('Confirm')}
            handleConfirm={clearDiskCache}
          />
          <Button
            variant='outline'
            size='sm'
            disabled={resetDisabled}
            focusableWhenDisabled={resetting}
            onClick={(event) => void resetStats(event.currentTarget)}
          >
            {t('Reset Stats')}
          </Button>
          <Button variant='outline' size='sm' onClick={forceGC}>
            {t('Run GC')}
          </Button>
        </div>

        {stats && (
          <>
            <div className='grid grid-cols-1 gap-4 @2xl/settings:grid-cols-2'>
              <div className='space-y-2 rounded-lg border p-4'>
                <p className='text-ui font-semibold'>
                  {t('Request Body Disk Cache')}
                </p>
                <Progress value={diskCachePercent} />
                <div className='flex flex-wrap justify-between gap-x-3 gap-y-1 text-xs tabular-nums'>
                  <span>
                    {formatBinaryBytes(
                      stats.cache_stats?.current_disk_usage_bytes ?? 0,
                      locale
                    )}{' '}
                    /{' '}
                    {formatBinaryBytes(
                      stats.cache_stats?.disk_cache_max_bytes ?? 0,
                      locale
                    )}
                  </span>
                  <span>
                    <span className='text-muted-foreground'>
                      {t('Active Files')}:
                    </span>{' '}
                    {stats.cache_stats?.active_disk_files ?? 0}
                  </span>
                </div>
                <StatusBadge variant='neutral' copyable={false}>
                  {t('Disk Hits')}:{' '}
                  <span className='text-foreground font-medium tabular-nums'>
                    {stats.cache_stats?.disk_cache_hits ?? 0}
                  </span>
                </StatusBadge>
              </div>
              <div className='space-y-2 rounded-lg border p-4'>
                <p className='text-ui font-semibold'>
                  {t('Request Body Memory Cache')}
                </p>
                <div className='flex flex-wrap justify-between gap-x-3 gap-y-1 text-xs tabular-nums'>
                  <span>
                    <span className='text-muted-foreground'>
                      {t('Current Cache Size')}:
                    </span>{' '}
                    {formatBinaryBytes(
                      stats.cache_stats?.current_memory_usage_bytes ?? 0,
                      locale
                    )}
                  </span>
                  <span>
                    <span className='text-muted-foreground'>
                      {t('Active Cache Count')}:
                    </span>{' '}
                    {stats.cache_stats?.active_memory_buffers ?? 0}
                  </span>
                </div>
                <StatusBadge variant='neutral' copyable={false}>
                  {t('Memory Hits')}:{' '}
                  <span className='text-foreground font-medium tabular-nums'>
                    {stats.cache_stats?.memory_cache_hits ?? 0}
                  </span>
                </StatusBadge>
              </div>
            </div>

            {stats.disk_space_info && stats.disk_space_info.total > 0 && (
              <div className='rounded-lg border p-4'>
                <p className='mb-2 text-sm font-medium'>
                  {t('Cache Directory Disk Space')}
                </p>
                <Progress
                  value={Math.round(stats.disk_space_info.used_percent)}
                />
                <div className='mt-2 flex flex-wrap justify-between gap-x-3 gap-y-1 text-xs tabular-nums'>
                  <span>
                    <span className='text-muted-foreground'>{t('Used')}:</span>{' '}
                    {formatBinaryBytes(stats.disk_space_info.used, locale)}
                  </span>
                  <span>
                    <span className='text-muted-foreground'>
                      {t('Available')}:
                    </span>{' '}
                    {formatBinaryBytes(stats.disk_space_info.free, locale)}
                  </span>
                  <span>
                    <span className='text-muted-foreground'>{t('Total')}:</span>{' '}
                    {formatBinaryBytes(stats.disk_space_info.total, locale)}
                  </span>
                </div>
              </div>
            )}

            {stats.memory_stats && (
              <div className='rounded-lg border p-4'>
                <p className='mb-2 text-sm font-medium'>
                  {t('System Memory Stats')}
                </p>
                <div className='grid grid-cols-2 gap-2 text-xs wrap-anywhere @3xl/settings:grid-cols-5'>
                  <div>
                    <span className='text-muted-foreground'>
                      {t('Allocated Memory')}:
                    </span>{' '}
                    {formatBinaryBytes(stats.memory_stats.alloc, locale)}
                  </div>
                  <div>
                    <span className='text-muted-foreground'>
                      {t('Total Allocated')}:
                    </span>{' '}
                    {formatBinaryBytes(stats.memory_stats.total_alloc, locale)}
                  </div>
                  <div>
                    <span className='text-muted-foreground'>
                      {t('System Memory')}:
                    </span>{' '}
                    {formatBinaryBytes(stats.memory_stats.sys, locale)}
                  </div>
                  <div>
                    <span className='text-muted-foreground'>
                      {t('GC Count')}:
                    </span>{' '}
                    {stats.memory_stats.num_gc}
                  </div>
                  <div>
                    <span className='text-muted-foreground'>Goroutines:</span>{' '}
                    {stats.memory_stats.num_goroutine}
                  </div>
                </div>
              </div>
            )}

            {stats.disk_cache_info && (
              <div className='rounded-lg border p-4'>
                <p className='mb-2 text-sm font-medium'>
                  {t('Cache Directory Info')}
                </p>
                <div className='grid grid-cols-1 gap-2 text-xs @2xl/settings:grid-cols-3'>
                  <div>
                    <span className='text-muted-foreground'>
                      {t('Cache Directory')}:
                    </span>{' '}
                    <span className='font-mono wrap-anywhere'>
                      {stats.disk_cache_info.path}
                    </span>
                  </div>
                  <div>
                    <span className='text-muted-foreground'>
                      {t('Directory File Count')}:
                    </span>{' '}
                    {stats.disk_cache_info.file_count}
                  </div>
                  <div>
                    <span className='text-muted-foreground'>
                      {t('Directory Total Size')}:
                    </span>{' '}
                    {formatBinaryBytes(
                      stats.disk_cache_info.total_size,
                      locale
                    )}
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </SettingsSection>
  )
}
