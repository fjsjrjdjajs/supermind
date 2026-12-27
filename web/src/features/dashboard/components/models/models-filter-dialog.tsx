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
  FunnelIcon,
  ArrowCounterClockwiseIcon,
  CalendarBlankIcon,
  MagnifyingGlassIcon,
} from '@phosphor-icons/react'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { DateTimePicker } from '@/components/datetime-picker'
import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { FieldError, FieldLegend, FieldSet } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  TIME_GRANULARITY_OPTIONS,
  TIME_RANGE_BY_GRANULARITY,
  TIME_RANGE_PRESETS,
} from '@/features/dashboard/constants'
import {
  buildDefaultDashboardFilters,
  cleanFilters,
  getDefaultDays,
} from '@/features/dashboard/lib'
import type {
  DashboardChartPreferences,
  DashboardFilters,
} from '@/features/dashboard/types'
import { useIsMobile } from '@/hooks/use-mobile'
import {
  computeTimeRange,
  getPeriodRange,
  getPeriodStart,
  type TimeGranularity,
} from '@/lib/time'
import { useAuthStore } from '@/stores/auth-store'

interface ModelsFilterProps {
  preferences: DashboardChartPreferences
  // The filters currently applied to the dashboard. The dialog edits a copy of
  // these so reopening it never discards a manually picked range.
  currentFilters: DashboardFilters
  onFilterChange: (filters: DashboardFilters) => void
  onReset: () => void
  maskUsername?: boolean
  titleKey?: string
  descriptionKey?: string
}

// Quick-range presets imply a sensible granularity (matching the app's
// range<->granularity pairing), so picking "7 days" requests daily buckets
// instead of leaving the granularity on its previous value (e.g. hourly).
function granularityForRangeDays(days: number): TimeGranularity {
  if (days <= 1) return 'hour'
  if (days >= TIME_RANGE_BY_GRANULARITY.week) return 'week'
  return 'day'
}

// Highlights the quick-range button whose period (`getPeriodRange`) the
// applied range is; custom ranges leave every quick button unselected. A
// period starts at a whole hour or local midnight, so its length depends on
// the time of day and cannot name the preset.
function detectQuickRangeDays(
  filters: DashboardFilters | undefined
): number | null {
  const start = filters?.start_timestamp
  const end = filters?.end_timestamp
  if (!start || !end) return null
  const startSeconds = Math.floor(start.getTime() / 1000)
  const endSeconds = Math.floor(end.getTime() / 1000)
  const preset = TIME_RANGE_PRESETS.find(
    (candidate) => getPeriodStart(candidate.days, endSeconds) === startSeconds
  )
  return preset?.days ?? null
}

/**
 * Section divider component for better visual organization
 */
const SectionDivider = ({ label }: { label: string }) => (
  <div className='text-muted-foreground flex items-center gap-2 py-1 text-center text-xs before:flex-1 before:border-t after:flex-1 after:border-t'>
    {label}
  </div>
)

export function ModelsFilter(props: ModelsFilterProps) {
  const { t } = useTranslation()
  const mobile = useIsMobile()
  // Reuse cached user data to avoid duplicate API calls.
  const user = useAuthStore((state) => state.auth.user)
  const isAdmin = user?.role && user.role >= 10

  const [open, setOpen] = useState(false)
  const [filters, setFilters] = useState<DashboardFilters>(
    () =>
      props.currentFilters ?? buildDefaultDashboardFilters(props.preferences)
  )
  const appliedDays = detectQuickRangeDays(props.currentFilters)
  const preset = TIME_RANGE_PRESETS.find((item) => item.days === appliedDays)
  const [selectedRange, setSelectedRange] = useState<number | null>(() =>
    detectQuickRangeDays(props.currentFilters)
  )
  const range = computeTimeRange(
    getDefaultDays(filters.time_granularity),
    filters.start_timestamp,
    filters.end_timestamp
  )
  const reversedRange = range.end_timestamp < range.start_timestamp
  const rangeErrorId = useId()

  const handleOpenChange = (nextOpen: boolean) => {
    // Sync the editing state from the applied filters every time the dialog
    // opens so a previously applied manual range is preserved.
    if (nextOpen) {
      const applied =
        props.currentFilters ?? buildDefaultDashboardFilters(props.preferences)
      setFilters(applied)
      setSelectedRange(detectQuickRangeDays(applied))
    }
    setOpen(nextOpen)
  }

  const handleApply = () => {
    if (reversedRange) return
    props.onFilterChange(
      cleanFilters(
        filters as unknown as Record<string, unknown>
      ) as typeof filters
    )
    setOpen(false)
  }

  const handleReset = () => {
    const days = props.preferences.defaultTimeRangeDays
    const { start, end } = getPeriodRange(days)
    setFilters({
      ...buildDefaultDashboardFilters(props.preferences),
      start_timestamp: start,
      end_timestamp: end,
    })
    setSelectedRange(days)
    props.onReset()
    setOpen(false)
  }

  const handleChange = (
    field: keyof DashboardFilters,
    value: Date | string | undefined
  ) => {
    setFilters((prev) => ({ ...prev, [field]: value }))
    if (field === 'start_timestamp' || field === 'end_timestamp') {
      setSelectedRange(null)
    }
  }

  const handleQuickRange = (days: number) => {
    const { start, end } = getPeriodRange(days)

    setFilters((prev) => ({
      ...prev,
      start_timestamp: start,
      end_timestamp: end,
      time_granularity: granularityForRangeDays(days),
    }))
    setSelectedRange(days)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={handleOpenChange}
      trigger={
        <Button
          variant='outline'
          size='sm'
          aria-label={
            mobile && preset ? `${t('Filter')} ${t(preset.label)}` : undefined
          }
          aria-description={preset && !mobile ? t(preset.label) : undefined}
          className='landscape-phone:h-9 max-md:h-9'
        >
          <FunnelIcon className='size-4' />
          {mobile && preset ? t(preset.label) : t('Filter')}
        </Button>
      }
      title={t(props.titleKey ?? 'Model Analytics Filters')}
      description={t(
        props.descriptionKey ??
          'Filter the model analytics view by time range and user.'
      )}
      titleClassName='pr-6'
      descriptionClassName='[@media(max-height:30rem)]:sr-only'
      contentClassName='max-sm:w-screen max-sm:max-w-none max-sm:rounded-none max-sm:p-4 sm:max-w-lg [@media(max-height:30rem)]:gap-2'
      contentHeight={mobile ? 'auto' : 'min(48vh, 460px)'}
      footerClassName='grid grid-cols-2 gap-2 max-sm:rounded-none sm:flex'
      footer={
        <>
          <Button onClick={handleReset} variant='outline' type='button'>
            <ArrowCounterClockwiseIcon className='size-4' />
            {t('Reset')}
          </Button>
          <Button
            onClick={handleApply}
            disabled={reversedRange}
            type='submit'
            aria-label={t('Apply Filters')}
          >
            <MagnifyingGlassIcon className='size-4' />
            {mobile ? t('Apply') : t('Apply Filters')}
          </Button>
        </>
      }
    >
      <div className='grid gap-3 pb-1'>
        {/* Quick time range selection */}
        <div className='grid gap-2'>
          <Label className='flex items-center gap-2'>
            <CalendarBlankIcon className='size-4' />
            {t('Quick Range')}
          </Label>
          <div className='grid grid-cols-2 gap-2 sm:flex'>
            {TIME_RANGE_PRESETS.map((range) => (
              <Button
                key={range.days}
                type='button'
                size='sm'
                variant={selectedRange === range.days ? 'default' : 'outline'}
                aria-pressed={selectedRange === range.days}
                onClick={() => handleQuickRange(range.days)}
                className='flex-1'
              >
                {t(range.label)}
              </Button>
            ))}
          </div>
        </div>

        <SectionDivider label={t('Custom Time Range')} />

        {/* Custom time range */}
        <div className='grid gap-2.5'>
          <FieldSet className='min-w-0 gap-2'>
            <FieldLegend variant='label'>{t('Start Time')}</FieldLegend>
            <DateTimePicker
              value={filters.start_timestamp}
              onChange={(date) =>
                handleChange('start_timestamp', date || undefined)
              }
              placeholder={t('Select start time')}
            />
          </FieldSet>

          <FieldSet
            className='min-w-0 gap-2'
            aria-invalid={reversedRange || undefined}
            aria-describedby={reversedRange ? rangeErrorId : undefined}
          >
            <FieldLegend variant='label'>{t('End Time')}</FieldLegend>
            <DateTimePicker
              value={filters.end_timestamp}
              onChange={(date) =>
                handleChange('end_timestamp', date || undefined)
              }
              placeholder={t('Select end time')}
            />
            {reversedRange && (
              <FieldError id={rangeErrorId}>
                {t('End time cannot be earlier than start time')}
              </FieldError>
            )}
          </FieldSet>
        </div>

        <SectionDivider label={t('Chart Settings')} />

        <div className='grid gap-2'>
          <Label htmlFor='time_granularity'>{t('Time Granularity')}</Label>
          <Select
            items={TIME_GRANULARITY_OPTIONS.map((option) => ({
              value: option.value,
              label: t(option.label),
            }))}
            value={filters.time_granularity}
            onValueChange={(value) =>
              handleChange('time_granularity', value as TimeGranularity)
            }
          >
            <SelectTrigger>
              <SelectValue placeholder={t('Select time granularity')} />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              <SelectGroup>
                {TIME_GRANULARITY_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {t(option.label)}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>

        {/* Admin-only fields */}
        {isAdmin && (
          <>
            <SectionDivider label={t('Admin Only')} />

            <div className='grid gap-2'>
              <Label htmlFor='username'>{t('Username')}</Label>
              <Input
                id='username'
                placeholder={t('Filter by username')}
                disabled={props.maskUsername}
                value={
                  props.maskUsername && filters.username
                    ? '••••'
                    : filters.username
                }
                onChange={(e) => handleChange('username', e.target.value)}
              />
            </div>
          </>
        )}
      </div>
    </Dialog>
  )
}
