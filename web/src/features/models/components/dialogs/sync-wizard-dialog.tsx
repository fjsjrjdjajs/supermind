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
import { MagnifyingGlassIcon } from '@phosphor-icons/react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CompactPagination, StaticDataTable } from '@/components/data-table'
import { Dialog } from '@/components/dialog'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@/components/ui/input-group'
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
  createServerError,
  getServerErrorMessage,
  getServerErrorStatus,
} from '@/lib/server-error-message'

import { previewUpstreamDiff, syncUpstream } from '../../api'
import { getSyncLocaleOptions } from '../../constants'
import { vendorAssignmentLabel } from '../../lib/model-utils'
import type {
  MetadataSyncCandidate,
  MetadataSyncField,
  MetadataSyncPreview,
  MetadataSyncSelection,
  SyncLocale,
} from '../../types'

const FIELD_LABELS: Record<MetadataSyncField, string> = {
  description: 'Description',
  icon: 'Icon',
  tags: 'Tags',
  vendor: 'Model vendor',
  endpoints: 'Custom endpoints',
  name_rule: 'Match Type',
  status: 'Model square visibility',
}
const REASON_LABELS = {
  create: 'New metadata',
  update: 'Metadata changes',
  unchanged: 'No changes',
  blocked: 'Metadata sync disabled',
  missing_upstream: 'Not found upstream',
  missing_vendor: 'Upstream vendor missing',
  invalid_inherited_vendor: 'The matching rule refers to a missing vendor.',
}
const STEPS = [
  'Select models',
  'Preview fields',
  'Confirm changes',
  'Sync results',
]
const PAGE_SIZE = 20
const FIELD_PAGE_SIZE = 10

function isMetadataSyncable(item: MetadataSyncCandidate) {
  return item.kind === 'create' || item.kind === 'update'
}

function removesVendor(item: MetadataSyncCandidate): boolean {
  return (
    item.kind === 'update' &&
    !item.upstream_vendor_auto &&
    item.fields.some(
      (field) => field.field === 'vendor' && field.upstream === ''
    )
  )
}

export function SyncWizardDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [locale, setLocale] = useState<SyncLocale>('en')
  const [preview, setPreview] = useState<MetadataSyncPreview | null>(null)
  const [scope, setScope] = useState('site')
  const [search, setSearch] = useState('')
  const [onlySyncable, setOnlySyncable] = useState(false)
  const [step, setStep] = useState(0)
  const steps = useRef<HTMLOListElement>(null)
  const catalog = useRef<HTMLDivElement>(null)
  const fieldList = useRef<HTMLDivElement>(null)
  const errorPanel = useRef<HTMLDivElement>(null)
  const [page, setPage] = useState(0)
  const [fieldPage, setFieldPage] = useState(0)
  const [selection, setSelection] = useState<
    Record<string, MetadataSyncField[]>
  >({})
  const load = useMutation({
    onMutate: () => {
      apply.reset()
      setPreview(null)
      setSelection({})
      setStep(0)
      setPage(0)
    },
    mutationFn: async () => {
      const response = await previewUpstreamDiff({ locale })
      if (!response.success || !response.data) {
        throw createServerError(response, t('Failed to preview metadata'))
      }
      return response.data
    },
    onSuccess: (data) => {
      setPreview(data)
    },
    meta: { errorToast: false },
  })

  const apply = useMutation({
    mutationFn: async (selections: MetadataSyncSelection[]) => {
      if (!preview) throw new Error(t('Preview metadata first'))
      const response = await syncUpstream({
        locale: preview.source.locale,
        source_version: preview.source.version,
        selections,
      })
      if (!response.success || !response.data) {
        throw createServerError(response, t('Metadata sync failed'))
      }
      return response.data
    },
    onSuccess: async () => {
      await Promise.all(
        ['models', 'vendors', 'pricing'].map((key) =>
          queryClient.invalidateQueries({ queryKey: [key] })
        )
      )
      setStep(3)
    },
    meta: { errorToast: false },
  })

  useEffect(() => {
    if (props.open) {
      setPreview(null)
      setSelection({})
      setStep(0)
      setSearch('')
      setPage(0)
      setScope('site')
      setOnlySyncable(false)
      load.reset()
      apply.reset()
    }
    // Reset only when the dialog opens; mutation objects change on each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.open])

  // The dialog keeps its scroll container between steps. A selection made
  // near the end of the catalog must not skip the start of the field review.
  useLayoutEffect(() => {
    steps.current?.scrollIntoView({ block: 'nearest' })
  }, [step])

  useLayoutEffect(() => {
    errorPanel.current?.scrollIntoView({ block: 'nearest' })
  }, [load.error, apply.error, step])

  const filteredCandidates = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    return (preview?.candidates ?? []).filter(
      (item) =>
        (scope === 'catalog' || item.scope === 'site') &&
        item.model_name.toLowerCase().includes(keyword)
    )
  }, [preview, scope, search])
  const syncableCandidates = useMemo(
    () => filteredCandidates.filter(isMetadataSyncable),
    [filteredCandidates]
  )
  const candidates = useMemo(
    () =>
      onlySyncable
        ? syncableCandidates
        : [
            ...syncableCandidates,
            ...filteredCandidates.filter((item) => !isMetadataSyncable(item)),
          ],
    [filteredCandidates, syncableCandidates, onlySyncable]
  )
  const visibleNames = useMemo(
    () => new Set(candidates.map((item) => item.model_name)),
    [candidates]
  )
  const pageCount = Math.max(1, Math.ceil(candidates.length / PAGE_SIZE))
  const currentPage = Math.min(page, pageCount - 1)
  const pageCandidates = candidates.slice(
    currentPage * PAGE_SIZE,
    (currentPage + 1) * PAGE_SIZE
  )
  const pageSyncable = pageCandidates.filter(isMetadataSyncable)
  const pageSelectedCount = pageSyncable.filter((item) =>
    Object.hasOwn(selection, item.model_name)
  ).length
  const selected = useMemo(
    () =>
      (preview?.candidates ?? []).filter((item) =>
        Object.hasOwn(selection, item.model_name)
      ),
    [preview, selection]
  )
  const hiddenSelectedCount = selected.filter(
    (item) => !visibleNames.has(item.model_name)
  ).length
  // Only the field tables are paged. Bulk actions and the final review
  // always use the full selection, including models outside the search.
  const fieldPages = Math.ceil(selected.length / FIELD_PAGE_SIZE)
  const fieldPageStart = fieldPage * FIELD_PAGE_SIZE
  const selectionLabel = t('{{count}} selected models', {
    count: selected.length,
  })
  const selectedExistingModels = selected.filter(
    (item) => item.kind === 'update'
  )
  const hasRemovals = selectedExistingModels.some(removesVendor)
  const canSelectMore = selectedExistingModels.some((item) =>
    item.fields.some(
      ({ field }) =>
        !selection[item.model_name].includes(field) &&
        (field !== 'vendor' || !removesVendor(item))
    )
  )
  const changedFieldCount = selectedExistingModels.reduce(
    (total, item) => total + item.fields.length,
    0
  )
  const selectedFieldCount = selectedExistingModels.reduce(
    (total, item) => total + selection[item.model_name].length,
    0
  )
  const updates: MetadataSyncSelection[] = selected
    .filter(
      (item) => item.kind === 'create' || selection[item.model_name].length > 0
    )
    .map((item) => ({
      model_name: item.model_name,
      record_version: item.record_version,
      create: item.kind === 'create',
      fields:
        item.kind === 'create'
          ? item.fields.map((field) => field.field)
          : selection[item.model_name],
    }))
  const vendors = [
    ...new Set(
      selected
        .filter(
          (item) =>
            item.kind === 'create' ||
            selection[item.model_name].includes('vendor')
        )
        .map((item) => item.vendor_to_create)
        .filter(Boolean)
    ),
  ]
  const busy = load.isPending || apply.isPending
  const chooseModels = (items: MetadataSyncCandidate[], checked: boolean) =>
    setSelection((previous) => {
      const eligible = items.filter(isMetadataSyncable)
      if (checked) {
        return {
          ...previous,
          ...Object.fromEntries(
            eligible.map((item) => [
              item.model_name,
              Object.hasOwn(previous, item.model_name)
                ? previous[item.model_name]
                : [],
            ])
          ),
        }
      }
      const next = { ...previous }
      for (const item of eligible) {
        delete next[item.model_name]
      }
      return next
    })
  const chooseField = (
    name: string,
    field: MetadataSyncField,
    checked: boolean
  ) =>
    setSelection((previous) => ({
      ...previous,
      [name]: checked
        ? [...previous[name], field]
        : previous[name].filter((value) => value !== field),
    }))
  const chooseAllFields = (checked: boolean) =>
    setSelection((previous) => {
      const next = { ...previous }
      for (const item of selectedExistingModels) {
        next[item.model_name] = checked
          ? item.fields
              .map(({ field }) => field)
              .filter(
                (field) =>
                  field !== 'vendor' ||
                  !removesVendor(item) ||
                  previous[item.model_name].includes('vendor')
              )
          : []
      }
      return next
    })
  const impact = (field: MetadataSyncField) => {
    if (field === 'name_rule') {
      return t(
        'Changes which model names inherit this metadata. Prices are not inherited.'
      )
    }
    if (field === 'status') {
      return t(
        'Changes visibility in the model square. Channel status and existing API access are unchanged.'
      )
    }
    if (field === 'endpoints') {
      return t(
        'Changes declared endpoint types and custom paths shown to users.'
      )
    }
    return ''
  }
  const display = (
    item: MetadataSyncCandidate,
    change: MetadataSyncCandidate['fields'][number],
    side: 'local' | 'upstream'
  ) => {
    const field = change.field
    const value = change[side]
    if (
      side === 'local' &&
      item.kind === 'create' &&
      !(field === 'vendor' && item.inherited_rule)
    ) {
      return '—'
    }
    if (field === 'vendor') {
      return vendorAssignmentLabel(
        t,
        String(value || ''),
        side === 'local' ? item.local_vendor_auto : item.upstream_vendor_auto
      )
    }
    if (field === 'tags' && typeof value === 'string' && value.includes(',')) {
      // Allow wrapping at commas without adding spaces to the copied value.
      return value.split(',').flatMap((tag, index) =>
        // eslint-disable-next-line react/no-array-index-key -- Each break belongs to its position in one text value.
        index ? [',', <wbr key={index} />, tag] : [tag]
      )
    }
    if (field === 'status') {
      return value === 1 ? t('Shown') : t('Not shown')
    }
    if (field === 'name_rule') {
      return (
        [t('Exact'), t('Prefix'), t('Contains'), t('Suffix')][Number(value)] ??
        String(value)
      )
    }
    return String(value || '—')
  }
  const vendorChanges = new Map<string, string>()
  if (step === 2) {
    for (const item of selected) {
      const change = item.fields.find(({ field }) => field === 'vendor')
      if (
        !change ||
        (item.kind !== 'create' &&
          !selection[item.model_name].includes('vendor'))
      ) {
        continue
      }
      vendorChanges.set(
        item.model_name,
        [
          display(item, change, 'local'),
          display(item, change, 'upstream'),
        ].join(' → ')
      )
    }
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => !busy && props.onOpenChange(open)}
      title={t('Sync model metadata')}
      description={t(
        'Review every addition and overwrite before applying. Pricing, channels, and group access are not changed.'
      )}
      contentClassName='landscape-phone:gap-2 landscape-phone:pt-3! sm:max-w-5xl'
      footerClassName='landscape-phone:flex-row landscape-phone:flex-wrap landscape-phone:items-center landscape-phone:justify-end landscape-phone:py-2! sm:items-center landscape-phone:[&>button]:px-2'
      contentHeight='min(68vh, 720px)'
      showCloseButton={!busy}
      footer={
        <>
          {step === 1 && fieldPages > 1 ? (
            <div className='landscape-phone:mr-auto landscape-phone:min-w-56! landscape-phone:max-w-80! landscape-phone:flex-1 min-w-0 sm:mr-auto sm:w-80 sm:max-w-full'>
              <CompactPagination
                summary={selectionLabel}
                pageIndex={fieldPage}
                totalPages={fieldPages}
                onPageChange={(nextPage) => {
                  setFieldPage(nextPage)
                  fieldList.current?.focus({ preventScroll: true })
                  fieldList.current?.scrollIntoView({ block: 'start' })
                }}
              />
            </div>
          ) : (
            <div className='text-muted-foreground landscape-phone:flex-1 mr-auto min-w-0 text-sm'>
              <p>{selectionLabel}</p>
              {step === 0 && hiddenSelectedCount > 0 && (
                <p className='text-xs'>
                  {t('{{count}} selected outside the current filters', {
                    count: hiddenSelectedCount,
                  })}
                </p>
              )}
            </div>
          )}
          <Button
            variant='outline'
            className={step < 3 ? 'landscape-phone:max-md:hidden' : undefined}
            disabled={busy}
            onClick={() => props.onOpenChange(false)}
          >
            {t('Close')}
          </Button>
          {step > 0 && step < 3 && (
            <Button
              variant='outline'
              disabled={busy}
              onClick={() => setStep(step - 1)}
            >
              {t('Back')}
            </Button>
          )}
          {step < 2 && (
            <Button
              disabled={
                busy ||
                !preview ||
                (step === 0 ? selected.length === 0 : updates.length === 0)
              }
              onClick={() => {
                if (step === 0) setFieldPage(0)
                setStep(step + 1)
              }}
            >
              {step === 0
                ? t('Preview selected changes')
                : t('Review confirmation')}
            </Button>
          )}
          {step === 2 && (
            <Button
              disabled={busy || apply.isError || updates.length === 0}
              onClick={() => apply.mutate(updates)}
            >
              {busy
                ? t('Applying...')
                : t('Apply {{count}} model changes', { count: updates.length })}
            </Button>
          )}
        </>
      }
    >
      <ol
        ref={steps}
        className='landscape-phone:grid-cols-1! landscape-phone:mb-2 mb-4 grid gap-2 sm:grid-cols-4'
        aria-label={t('Sync steps')}
      >
        {STEPS.map((label, index) => (
          <li
            key={label}
            aria-current={step === index ? 'step' : undefined}
            className={
              step === index
                ? 'border-brand bg-brand-subtle rounded-lg border p-2 text-sm font-medium'
                : 'text-muted-foreground landscape-phone:sr-only rounded-lg border p-2 text-sm max-sm:sr-only'
            }
          >
            <span className='landscape-phone:hidden max-sm:hidden'>
              {index + 1}.{' '}
            </span>
            <span className='landscape-phone:inline! me-2 font-mono text-xs tabular-nums sm:hidden'>
              {index + 1} / {STEPS.length}
            </span>
            {t(label)}
          </li>
        ))}
      </ol>
      {step === 0 && (
        <div className='space-y-4'>
          <div className='flex flex-wrap items-end gap-3'>
            <div className='space-y-1'>
              <Label>{t('Metadata language')}</Label>
              <Select
                value={locale}
                disabled={busy}
                items={getSyncLocaleOptions(t)}
                onValueChange={(value) => {
                  if (value) setLocale(value as SyncLocale)
                  setPreview(null)
                  setSelection({})
                  setPage(0)
                  load.reset()
                }}
              >
                <SelectTrigger
                  className='w-44'
                  aria-label={t('Metadata language')}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {getSyncLocaleOptions(t).map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button
              variant='outline'
              disabled={busy}
              onClick={() => load.mutate()}
            >
              {t('Load metadata preview')}
            </Button>
          </div>
          {load.isPending && <LoadingState />}
          {load.isError && (
            <div role='alert' ref={errorPanel}>
              <ErrorState
                className='min-h-0'
                title={t('Failed to preview metadata')}
                description={getServerErrorMessage(load.error)}
                onRetry={() => load.mutate()}
              />
            </div>
          )}
          {preview && (
            <>
              <div className='text-muted-foreground space-y-1 text-xs break-all'>
                <p>
                  {t('Models source')}: {preview.source.models_url}
                </p>
                <p>
                  {t('Vendors source')}: {preview.source.vendors_url}
                </p>
                <p>
                  {t('Metadata language')}: {preview.source.locale}
                </p>
              </div>
              <div className='flex flex-wrap gap-3'>
                <Select
                  value={scope}
                  onValueChange={(value) => {
                    setScope(value ?? 'site')
                    setPage(0)
                  }}
                  items={[
                    { value: 'site', label: t('Models used on this site') },
                    { value: 'catalog', label: t('Upstream model list') },
                  ]}
                >
                  <SelectTrigger
                    aria-label={t('Sync scope')}
                    className='w-full sm:w-64'
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value='site'>
                        {t('Models used on this site')}
                      </SelectItem>
                      <SelectItem value='catalog'>
                        {t('Upstream model list')}
                      </SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <InputGroup className='w-full sm:w-64'>
                  <InputGroupAddon aria-hidden='true'>
                    <MagnifyingGlassIcon />
                  </InputGroupAddon>
                  <InputGroupInput
                    placeholder={t('Search models')}
                    aria-label={t('Search models')}
                    value={search}
                    onChange={(event) => {
                      setSearch(event.target.value)
                      setPage(0)
                    }}
                  />
                </InputGroup>
              </div>
              <div className='space-y-3'>
                <div className='flex flex-wrap items-center gap-3'>
                  <label className='flex cursor-pointer items-center gap-2 text-sm'>
                    <Checkbox
                      checked={onlySyncable}
                      onCheckedChange={(checked) => {
                        setOnlySyncable(Boolean(checked))
                        setPage(0)
                      }}
                    />
                    {t('Only show syncable models')}
                  </label>
                  <p className='text-muted-foreground text-xs' role='status'>
                    {t(
                      '{{total}} models · {{syncable}} syncable · {{skipped}} skipped this time',
                      {
                        total: filteredCandidates.length,
                        syncable: syncableCandidates.length,
                        skipped:
                          filteredCandidates.length - syncableCandidates.length,
                      }
                    )}
                  </p>
                </div>
                <div className='flex flex-wrap gap-2'>
                  <Button
                    variant='outline'
                    size='sm'
                    className='h-auto min-h-7 max-w-full py-1.5 whitespace-normal'
                    disabled={busy || syncableCandidates.length === 0}
                    onClick={() => chooseModels(syncableCandidates, true)}
                  >
                    {t('Select all syncable models (all pages, {{count}})', {
                      count: syncableCandidates.length,
                    })}
                  </Button>
                  <Button
                    variant='ghost'
                    size='sm'
                    disabled={busy || selected.length === 0}
                    onClick={() => setSelection({})}
                  >
                    {t('Clear selection')}
                  </Button>
                </div>
                {syncableCandidates.length === 0 && candidates.length > 0 && (
                  <p className='text-muted-foreground text-sm'>
                    {t(
                      'No models can be synced with the current filters. Adjust the search or sync scope.'
                    )}
                  </p>
                )}
              </div>
              <StaticDataTable
                containerProps={{ ref: catalog, tabIndex: -1 }}
                className='focus-ring focus-visible:-outline-offset-2'
                data={pageCandidates}
                getRowKey={(item) => item.model_name}
                emptyContent={
                  <EmptyState
                    className='min-h-36 p-4'
                    title={
                      onlySyncable
                        ? t('No syncable models')
                        : t('No models match these filters')
                    }
                    description={t(
                      'No models can be synced with the current filters. Adjust the search or sync scope.'
                    )}
                  />
                }
                columns={[
                  {
                    id: 'select',
                    header: (
                      <Checkbox
                        checked={
                          pageSyncable.length > 0 &&
                          pageSelectedCount === pageSyncable.length
                        }
                        indeterminate={
                          pageSelectedCount > 0 &&
                          pageSelectedCount < pageSyncable.length
                        }
                        disabled={busy || pageSyncable.length === 0}
                        aria-label={t('Select syncable models on this page')}
                        onCheckedChange={(checked) =>
                          chooseModels(pageSyncable, Boolean(checked))
                        }
                      />
                    ),
                    cell: (item) =>
                      isMetadataSyncable(item) ? (
                        <Checkbox
                          checked={Object.hasOwn(selection, item.model_name)}
                          disabled={busy}
                          aria-label={t('Select {{name}}', {
                            name: item.model_name,
                          })}
                          onCheckedChange={(checked) =>
                            chooseModels([item], Boolean(checked))
                          }
                        />
                      ) : (
                        <span className='text-muted-foreground'>—</span>
                      ),
                  },
                  {
                    id: 'name',
                    header: t('Model'),
                    cell: (item) => (
                      <span className='block max-w-64 font-mono text-sm break-all whitespace-normal'>
                        {item.model_name}
                      </span>
                    ),
                  },
                  {
                    id: 'kind',
                    header: t('Planned action'),
                    cell: (item) => t(REASON_LABELS[item.kind]),
                  },
                  {
                    id: 'vendor',
                    header: t('Model vendor'),
                    cell: (item) =>
                      item.upstream
                        ? vendorAssignmentLabel(
                            t,
                            item.upstream.vendor,
                            item.upstream_vendor_auto
                          )
                        : '—',
                  },
                ]}
              />
              <CompactPagination
                totalRows={candidates.length}
                pageIndex={currentPage}
                totalPages={pageCount}
                onPageChange={(nextPage) => {
                  setPage(nextPage)
                  catalog.current?.focus({ preventScroll: true })
                  catalog.current?.scrollIntoView({ block: 'start' })
                }}
              />
            </>
          )}
        </div>
      )}
      {step === 1 && (
        <>
          <div className='mb-5 space-y-3'>
            {selected.some((item) => item.kind === 'create') && (
              <p className='text-muted-foreground text-sm'>
                {t(
                  'All fields of each new model will be imported automatically.'
                )}
              </p>
            )}
            {changedFieldCount > 0 && (
              <>
                <p className='text-muted-foreground text-sm'>
                  {t(
                    'For existing models, select the fields to update from the catalog. All other fields stay unchanged.'
                  )}
                  {fieldPages > 1 && (
                    <> {t('Bulk selection and clearing apply to all pages.')}</>
                  )}
                </p>
                <div className='flex flex-wrap items-center gap-2'>
                  <Button
                    variant='outline'
                    size='sm'
                    className='h-auto min-h-7 max-w-full py-1.5 whitespace-normal'
                    disabled={busy || !canSelectMore}
                    onClick={() => chooseAllFields(true)}
                  >
                    {hasRemovals
                      ? t('Select all except vendor removals')
                      : t('Select all changed fields')}
                  </Button>
                  <Button
                    variant='ghost'
                    size='sm'
                    className='h-auto min-h-7 max-w-full py-1.5 whitespace-normal'
                    disabled={busy || selectedFieldCount === 0}
                    onClick={() => chooseAllFields(false)}
                  >
                    {t('Clear field selection')}
                  </Button>
                  <p className='text-muted-foreground text-xs' role='status'>
                    {t('{{selected}} of {{total}} changed fields selected', {
                      selected: selectedFieldCount,
                      total: changedFieldCount,
                    })}
                  </p>
                </div>
              </>
            )}
          </div>
          <div
            ref={fieldList}
            tabIndex={-1}
            className='focus-ring space-y-5 focus-visible:-outline-offset-2'
          >
            {selected
              .slice(fieldPageStart, fieldPageStart + FIELD_PAGE_SIZE)
              .map((item) => (
                <section key={item.model_name} className='space-y-2'>
                  <h3 className='text-ui flex flex-wrap items-baseline gap-x-2 gap-y-1 font-semibold'>
                    <span className='min-w-0 font-mono [overflow-wrap:anywhere]'>
                      {item.model_name}
                    </span>
                    <span className='text-muted-foreground font-medium'>
                      {t(REASON_LABELS[item.kind])}
                    </span>
                  </h3>
                  {item.inherited_rule && (
                    <Alert tone='warning' role='note'>
                      <AlertDescription className='break-words'>
                        {t(
                          'The rule {{rule}} will no longer apply after import. This exact record takes precedence, including its visibility and vendor settings.',
                          { rule: item.inherited_rule }
                        )}
                      </AlertDescription>
                    </Alert>
                  )}
                  <StaticDataTable
                    data={item.fields}
                    columns={[
                      {
                        id: 'select',
                        header: t('Apply'),
                        cell: (field) => (
                          <Checkbox
                            aria-label={t('Apply {{field}} for {{name}}', {
                              field: t(FIELD_LABELS[field.field]),
                              name: item.model_name,
                            })}
                            checked={
                              item.kind === 'create' ||
                              selection[item.model_name].includes(field.field)
                            }
                            disabled={item.kind === 'create'}
                            onCheckedChange={(checked) =>
                              chooseField(
                                item.model_name,
                                field.field,
                                Boolean(checked)
                              )
                            }
                          />
                        ),
                      },
                      {
                        id: 'field',
                        header: t('Field'),
                        cell: (field) => (
                          <div className='w-44 max-w-60 space-y-1 whitespace-normal'>
                            <span>{t(FIELD_LABELS[field.field])}</span>
                            {field.field === 'vendor' &&
                              removesVendor(item) && (
                                <p className='text-warning-text text-xs'>
                                  {t(
                                    'Selecting this field removes the vendor and turns off automatic detection.'
                                  )}
                                </p>
                              )}
                            {impact(field.field) && (
                              <p className='text-warning-text text-xs'>
                                {impact(field.field)}
                              </p>
                            )}
                          </div>
                        ),
                      },
                      {
                        id: 'local',
                        header: t('Current value'),
                        cell: (field) => (
                          <pre className='max-h-32 max-w-64 overflow-auto text-xs break-words whitespace-pre-wrap'>
                            {display(item, field, 'local')}
                          </pre>
                        ),
                      },
                      {
                        id: 'upstream',
                        header: t('Change To'),
                        cell: (field) => (
                          <pre className='max-h-32 max-w-64 overflow-auto text-xs break-words whitespace-pre-wrap'>
                            {display(item, field, 'upstream')}
                          </pre>
                        ),
                      },
                    ]}
                  />
                </section>
              ))}
          </div>
        </>
      )}
      {step === 2 && (
        <div className='space-y-4'>
          <p className='text-sm'>
            {t(
              'Only the changes listed here will be committed. If any write fails, none of these changes are applied.'
            )}
          </p>
          <StaticDataTable
            data={updates}
            columns={[
              {
                id: 'model',
                header: t('Model'),
                cell: (item) => (
                  <span className='font-mono text-sm'>{item.model_name}</span>
                ),
              },
              {
                id: 'action',
                header: t('Planned action'),
                cell: (item) =>
                  item.create
                    ? t('Create metadata')
                    : t('Update selected fields'),
              },
              {
                id: 'fields',
                header: t('Fields'),
                cell: (item) => (
                  <div className='max-w-80 break-words whitespace-normal'>
                    {item.fields
                      .map((field) => t(FIELD_LABELS[field]))
                      .join(', ')}
                    {vendorChanges.has(item.model_name) && (
                      <p className='text-muted-foreground text-xs'>
                        {vendorChanges.get(item.model_name)}
                      </p>
                    )}
                  </div>
                ),
              },
            ]}
          />
          <p className='text-sm'>
            {t('New vendors')}: {vendors.join(', ') || t('None')}
          </p>
          <p className='text-muted-foreground text-sm'>
            {t(
              'Importing metadata does not add channels, enable model access, or configure prices.'
            )}
          </p>
          {apply.isError && (
            <div role='alert' ref={errorPanel}>
              <ErrorState
                className='min-h-0'
                title={t('Metadata sync failed')}
                description={
                  getServerErrorStatus(apply.error) === 409
                    ? t(
                        'Model metadata changed. Load a new preview and check your selection.'
                      )
                    : getServerErrorMessage(apply.error)
                }
                action={
                  <Button variant='outline' onClick={() => load.mutate()}>
                    {t('Preview again')}
                  </Button>
                }
              />
            </div>
          )}
        </div>
      )}
      {step === 3 && apply.data && (
        <div className='space-y-4' role='status'>
          <h3 className='text-ui font-semibold'>
            {t('Metadata sync completed')}
          </h3>
          <p>
            {t(
              '{{created}} models created, {{updated}} models updated, {{vendors}} vendors created.',
              {
                created: apply.data.created_models.length,
                updated: apply.data.updated_models.length,
                vendors: apply.data.created_vendors.length,
              }
            )}
          </p>
          <StaticDataTable
            data={[
              ...apply.data.created_models.map((name) => ({
                name,
                result: t('Create metadata'),
              })),
              ...apply.data.updated_models.map((item) => ({
                name: item.model_name,
                result: item.fields
                  .map((field) => t(FIELD_LABELS[field]))
                  .join(', '),
              })),
            ]}
            columns={[
              { id: 'model', header: t('Model'), cell: (item) => item.name },
              {
                id: 'result',
                header: t('Applied changes'),
                cell: (item) => item.result,
              },
            ]}
          />
          <p className='text-sm'>
            {t('New vendors')}:{' '}
            {apply.data.created_vendors.join(', ') || t('None')}
          </p>
        </div>
      )}
    </Dialog>
  )
}
