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
import { ArrowLeftIcon, CopyIcon, PlusIcon } from '@phosphor-icons/react'
import type {
  ColumnFiltersState,
  OnChangeFn,
  PaginationState,
  RowSelectionState,
  VisibilityState,
  SortingState,
} from '@tanstack/react-table'
import {
  useState,
  useMemo,
  memo,
  useCallback,
  useEffect,
  forwardRef,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
} from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import {
  DataTableBulkActions,
  DataTableToolbar,
  DataTablePagination,
  DataTableRow,
  DataTableView,
  useDataTable,
} from '@/components/data-table'
import { Button } from '@/components/ui/button'
import { useModelPricing } from '@/features/model-pricing/api'
import {
  applyPricingDraft,
  PRICING_KEYS,
  pricingOptions,
  pricingRows,
} from '@/features/model-pricing/pricing'
import { usePricingData } from '@/features/pricing/hooks/use-pricing-data'
import { splitPluginBillingExprKey } from '@/features/pricing/lib/plugin-pricing'
import { useMediaQuery } from '@/hooks'
import { useIsMobile } from '@/hooks/use-mobile'
import { cn } from '@/lib/utils'

import { safeJsonParse } from '../utils/json-parser'
import { ModelPriceMobileList } from './model-price-mobile-list'
import {
  ModelPricingIssueDetails,
  ModelPricingIssueSummary,
} from './model-pricing-issue-alerts'
import {
  ModelPricingEditorPanel,
  type ModelPricingEditorPanelHandle,
  ModelPricingSheet,
  type ModelRatioData,
} from './model-pricing-sheet'
import {
  buildModelRow,
  isBasePricingUnset,
  type ModelRow,
} from './model-pricing-snapshots'
import {
  buildModelRatioColumns,
  getModelPriceColumnClassName,
  MODEL_PRICE_COLUMN_WIDTHS,
  PRICE_ATTENTION_FILTER,
  TASK_PRICING_MODE_FILTER,
} from './model-ratio-table-columns'
import { PriceChangeCard } from './price-change-diff'
import { type ModelPricingIssue, useModelPricingIssues } from './pricing-issues'

type ModelRatioVisualEditorProps = {
  savedBillingMode: string
  savedBillingExpr: string
  savedPluginBillingExpr?: string
  billingMode: string
  billingExpr: string
  pluginBillingExpr?: string
  candidateModelNames?: string[]
  candidateModelsLoading?: boolean
  filterMode?: 'all' | 'unset'
  onChange: (field: string, value: string) => void
  onSave: () => void | Promise<void>
  isSaving: boolean
  /** Whether the open editor holds edits not yet committed to the draft. */
  onEditorDirtyChange?: (dirty: boolean) => void
}

export type ModelRatioVisualEditorHandle = {
  commitOpenEditor: () => Promise<boolean>
  closeEditor: () => void
}

const STORAGE_KEY = 'model-ratio-column-visibility'

const ModelRatioVisualEditorComponent = forwardRef<
  ModelRatioVisualEditorHandle,
  ModelRatioVisualEditorProps
>(function ModelRatioVisualEditor(
  {
    savedBillingMode,
    savedBillingExpr,
    savedPluginBillingExpr = '{}',
    billingMode,
    billingExpr,
    pluginBillingExpr = '{}',
    candidateModelNames,
    candidateModelsLoading,
    filterMode = 'all',
    onChange,
    onSave,
    isSaving,
    onEditorDirtyChange,
  },
  ref
) {
  const { t } = useTranslation()
  const { models: pricingModels } = usePricingData()
  // Below the xl breakpoint the page is too narrow for the table and the
  // editor side by side (the sidebar takes 15.5rem of it), so the editor
  // opens in a sheet over a full-width table. Keep in step with `xl:` below.
  const mobile = useIsMobile()
  const editsInSheet = useMediaQuery('(max-width: 1279px)')
  // Keep the active editor mounted across rotations, including unfinished
  // decimal inputs that cannot yet be serialized to a price expression.
  const [editorMode, setEditorMode] = useState<'sheet' | 'inline' | null>(null)
  const editorOpen = editorMode !== null
  const opener = useRef<HTMLElement | null>(null)
  const editButtons = useRef(new Map<string, HTMLButtonElement>())
  const addButton = useRef<HTMLButtonElement>(null)
  const backToList = useRef(false)
  const [pendingAction, setPendingAction] = useState<(() => void) | null>(null)
  const [editData, setEditData] = useState<ModelRatioData | null>(null)
  const [panelDirty, setPanelDirty] = useState(false)
  const pricingConfig = useModelPricing(
    editData?.name ? [editData.name] : [],
    Boolean(editData?.name)
  )
  const pricingIssuesQuery = useModelPricingIssues()
  const [sorting, setSorting] = useState<SortingState>([])
  const [columnFiltersOverride, setColumnFiltersOverride] =
    useState<ColumnFiltersState | null>(null)
  const [globalFilter, setGlobalFilter] = useState('')
  const [toolbarVersion, setToolbarVersion] = useState(0)
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({})
  const editorPanelRef = useRef<ModelPricingEditorPanelHandle>(null)
  // Read through a ref so the table column definitions (and therefore every
  // rendered cell) do not need to be rebuilt each time a row is opened for
  // editing; rebuilding them remounts cells and drops the user's text selection.
  const editorState = useRef({
    name: editData?.name,
    open: editorOpen,
    dirty: panelDirty,
  })
  useLayoutEffect(() => {
    editorState.current = {
      name: editData?.name,
      open: editorOpen,
      dirty: panelDirty,
    }
  }, [editData?.name, editorOpen, panelDirty])
  // A rotation can replace every mobile action with its desktop equivalent.
  const returnFocus = useCallback(() => {
    if (opener.current?.isConnected && opener.current !== document.body) {
      return opener.current
    }
    const name = editorState.current.name
    return (name ? editButtons.current.get(name) : null) ?? addButton.current
  }, [])
  useLayoutEffect(() => {
    if (editorOpen || !backToList.current) return
    backToList.current = false
    returnFocus()?.focus()
  }, [editorOpen, returnFocus])

  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: 20,
  })
  const [columnVisibility, setColumnVisibility] = useState<VisibilityState>(
    () =>
      safeJsonParse<VisibilityState>(localStorage.getItem(STORAGE_KEY), {
        fallback: {},
        silent: true,
      })
  )

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(columnVisibility))
  }, [columnVisibility])

  const taskModelNames = useMemo(
    () =>
      new Set(
        pricingModels
          .filter(
            (model) =>
              model.billing_usage_schema &&
              Object.keys(model.billing_usage_schema).length > 0
          )
          .map((model) => model.model_name)
      ),
    [pricingModels]
  )

  const pricingIssues = useMemo(() => {
    const byModel = new Map<string, ModelPricingIssue[]>()
    for (const issue of pricingIssuesQuery.data ?? []) {
      byModel.set(issue.model_name, [
        ...(byModel.get(issue.model_name) ?? []),
        issue,
      ])
    }
    return byModel
  }, [pricingIssuesQuery.data])

  const savedOptions = useMemo(
    () =>
      pricingOptions({
        BillingMode: savedBillingMode,
        BillingExpr: savedBillingExpr,
        PluginBillingExpr: savedPluginBillingExpr,
      }),
    [savedBillingMode, savedBillingExpr, savedPluginBillingExpr]
  )
  const draftOptions = useMemo(
    () =>
      pricingOptions({
        BillingMode: billingMode,
        BillingExpr: billingExpr,
        PluginBillingExpr: pluginBillingExpr,
      }),
    [billingMode, billingExpr, pluginBillingExpr]
  )

  const models = useMemo(() => {
    const savedByName = new Map(
      pricingRows(savedOptions).map((row) => [row.name, row])
    )
    const draftByName = new Map(
      pricingRows(draftOptions).map((row) => [row.name, row])
    )
    // A plugin model that was never priced has no saved row; list it so its
    // pricing issue can be seen and fixed here.
    const modelNames =
      filterMode === 'unset'
        ? new Set(candidateModelNames ?? [])
        : new Set([
            ...savedByName.keys(),
            ...draftByName.keys(),
            ...pricingIssues.keys(),
          ])

    return (
      [...modelNames]
        .map((name) =>
          buildModelRow(name, savedByName.get(name), draftByName.get(name))
        )
        // A pending deletion stays listed with its undo action until saved.
        .filter(
          (row) =>
            filterMode !== 'unset' ||
            (!row.isDraftDeleted && isBasePricingUnset(row.saved))
        )
        .sort((a, b) => a.name.localeCompare(b.name))
    )
  }, [
    candidateModelNames,
    filterMode,
    pricingIssues,
    savedOptions,
    draftOptions,
  ])

  const taskPricingCount = useMemo(
    () =>
      models.filter(
        (model) => taskModelNames.has(model.name) && Boolean(model.billingExpr)
      ).length,
    [models, taskModelNames]
  )
  const attentionCount = useMemo(
    () => models.filter((model) => pricingIssues.has(model.name)).length,
    [models, pricingIssues]
  )
  const defaultColumnFilters = useMemo<ColumnFiltersState>(
    () =>
      filterMode === 'all' && attentionCount > 0
        ? [{ id: 'name', value: [PRICE_ATTENTION_FILTER] }]
        : [],
    [filterMode, attentionCount]
  )
  const columnFilters = columnFiltersOverride ?? defaultColumnFilters
  const handleColumnFiltersChange = useCallback<OnChangeFn<ColumnFiltersState>>(
    (updater) => {
      setColumnFiltersOverride((previous) =>
        typeof updater === 'function'
          ? updater(previous ?? defaultColumnFilters)
          : updater
      )
      setPagination((previous) => ({ ...previous, pageIndex: 0 }))
    },
    [defaultColumnFilters]
  )
  const showingAttention = columnFilters.some(
    (filter) =>
      filter.id === 'name' &&
      Array.isArray(filter.value) &&
      filter.value.includes(PRICE_ATTENTION_FILTER)
  )

  const closeEditor = useCallback(() => {
    setEditData(null)
    setEditorMode(null)
    setPanelDirty(false)
    setPendingAction(null)
  }, [])

  useEffect(() => {
    onEditorDirtyChange?.(editorOpen && panelDirty)
  }, [editorOpen, panelDirty, onEditorDirtyChange])

  const requestChange = useCallback(
    (action: () => void) => {
      if (isSaving) return
      if (editorState.current.open && editorState.current.dirty) {
        setPendingAction(() => action)
      } else action()
    },
    [isSaving]
  )

  const openEditor = useCallback(
    (model: ModelRow | null) => {
      const source = model?.draft ?? model?.saved ?? model
      setEditData(
        source
          ? {
              name: source.name,
              billingExpr: source.billingExpr,
              pluginBillingExpr: source.pluginBillingExpr,
              requestRuleExpr: source.requestRuleExpr,
            }
          : null
      )
      setPanelDirty(false)
      setEditorMode(editsInSheet ? 'sheet' : 'inline')
    },
    [editsInSheet]
  )

  const handleEdit = useCallback(
    (model: ModelRow) => {
      if (
        model.isDraftDeleted ||
        (editorState.current.open && editorState.current.name === model.name)
      ) {
        return
      }
      opener.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null
      requestChange(() => openEditor(model))
    },
    [openEditor, requestChange]
  )

  const handleAdd = useCallback(() => {
    if (editorState.current.open && !editorState.current.name) return
    opener.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
    requestChange(() => openEditor(null))
  }, [openEditor, requestChange])

  const hideEditor = () =>
    requestChange(() => {
      backToList.current = editorMode === 'inline'
      // Keep the selected source available for batch copy after closing.
      setEditorMode(null)
      setPanelDirty(false)
    })

  const handleGlobalFilterChange = useCallback<OnChangeFn<string>>(
    (updater) => {
      setGlobalFilter(updater)
      if (!panelDirty) closeEditor()
    },
    [panelDirty, closeEditor]
  )

  const handleDelete = useCallback(
    (name: string) => {
      const billingModeMap = safeJsonParse<Record<string, string>>(
        billingMode,
        { fallback: {}, silent: true }
      )
      const billingExprMap = safeJsonParse<Record<string, string>>(
        billingExpr,
        { fallback: {}, silent: true }
      )
      const pluginExprMap = safeJsonParse<Record<string, string>>(
        pluginBillingExpr,
        { fallback: {} }
      )
      delete billingModeMap[name]
      delete billingExprMap[name]
      for (const variant of Object.keys(pluginExprMap)) {
        if (splitPluginBillingExprKey(variant)?.[1] === name) {
          delete pluginExprMap[variant]
        }
      }
      onChange(
        'billing_setting.plugin_billing_expr',
        JSON.stringify(pluginExprMap)
      )
      onChange(
        'billing_setting.billing_mode',
        JSON.stringify(billingModeMap, null, 2)
      )
      onChange(
        'billing_setting.billing_expr',
        JSON.stringify(billingExprMap, null, 2)
      )

      if (editorState.current.name === name) closeEditor()
    },
    [closeEditor, billingMode, billingExpr, pluginBillingExpr, onChange]
  )

  // Puts one model's saved price, provider prices included, back into the
  // draft. An open editor shows the saved price again.
  const handleRestore = useCallback(
    (name: string) => {
      for (const key of PRICING_KEYS) {
        const draft = safeJsonParse<Record<string, unknown>>(
          draftOptions[key],
          { fallback: {}, silent: true }
        )
        const saved = safeJsonParse<Record<string, unknown>>(
          savedOptions[key],
          { fallback: {}, silent: true }
        )
        for (const entry of new Set([
          ...Object.keys(draft),
          ...Object.keys(saved),
        ])) {
          const model =
            key === 'billing_setting.plugin_billing_expr'
              ? splitPluginBillingExprKey(entry)?.[1]
              : entry
          if (model !== name) continue
          if (Object.hasOwn(saved, entry)) draft[entry] = saved[entry]
          else delete draft[entry]
        }
        onChange(key, JSON.stringify(draft, null, 2))
      }
      if (editorState.current.name !== name) return
      const saved = pricingRows(savedOptions).find((row) => row.name === name)
      if (saved) openEditor(buildModelRow(name, saved, saved))
      else closeEditor()
    },
    [draftOptions, savedOptions, onChange, openEditor, closeEditor]
  )

  const columns = useMemo(
    () =>
      buildModelRatioColumns({
        mobileList: mobile,
        onDelete: (name) => {
          if (editorState.current.name === name) {
            requestChange(() => handleDelete(name))
          } else handleDelete(name)
        },
        onRestore: handleRestore,
        onEdit: handleEdit,
        onEditButton: (name, button) => {
          if (button) editButtons.current.set(name, button)
          else editButtons.current.delete(name)
        },
        deleteDisabled: filterMode === 'unset',
        taskModelNames,
        pricingIssues,
        t,
      }),
    [
      handleEdit,
      requestChange,
      handleDelete,
      handleRestore,
      filterMode,
      mobile,
      t,
      taskModelNames,
      pricingIssues,
    ]
  )

  const ensurePageInRange = useCallback((pageCount: number) => {
    setPagination((prev) =>
      pageCount > 0 && prev.pageIndex >= pageCount
        ? { ...prev, pageIndex: pageCount - 1 }
        : prev
    )
  }, [])

  const { table } = useDataTable({
    data: models,
    columns,
    getRowId: (row) => row.name,
    ensurePageInRange,
    sorting,
    columnFilters,
    globalFilter,
    columnVisibility,
    pagination,
    rowSelection,
    enableRowSelection: true,
    onSortingChange: setSorting,
    onColumnFiltersChange: handleColumnFiltersChange,
    onGlobalFilterChange: handleGlobalFilterChange,
    onColumnVisibilityChange: setColumnVisibility,
    onPaginationChange: setPagination,
    onRowSelectionChange: setRowSelection,
    autoResetPageIndex: false,
    globalFilterFn: (row, _columnId, filterValue) => {
      const searchValue = String(filterValue).toLowerCase()
      return row.original.name.toLowerCase().includes(searchValue)
    },
  })

  const persistPricingData = useCallback(
    (data: ModelRatioData, targetNames: string[] = [data.name]) => {
      const updated = applyPricingDraft(draftOptions, data, targetNames)
      for (const [key, value] of Object.entries(updated)) onChange(key, value)
    },
    [draftOptions, onChange]
  )

  const handleBatchCopy = useCallback(async () => {
    if (!editData) {
      toast.error(t('Open a source model first'))
      return
    }

    let sourceData = editData
    if (editorOpen && editorPanelRef.current) {
      const committed = await editorPanelRef.current.commitDraft()
      if (!committed) return
      sourceData = committed
      setEditData(committed)
    }

    const targetNames = table
      .getFilteredSelectedRowModel()
      .rows.map((row) => row.original.name)

    if (targetNames.length === 0) {
      toast.error(t('Select at least one target model'))
      return
    }

    // Persist to the source model too, so targets never carry pricing the
    // source itself would lose if the editor draft were abandoned.
    persistPricingData(sourceData, [
      ...new Set([sourceData.name, ...targetNames]),
    ])
    table.resetRowSelection()
    toast.success(
      t('Applied {{name}} pricing to {{count}} models', {
        name: sourceData.name,
        count: targetNames.length,
      })
    )
  }, [editData, editorOpen, persistPricingData, t, table])

  useImperativeHandle(
    ref,
    () => ({
      commitOpenEditor: async () => {
        if (!editorOpen || !editorPanelRef.current) return true
        const data = await editorPanelRef.current.commitDraft()
        if (!data) return false
        persistPricingData(data)
        setEditData(data)
        return true
      },
      closeEditor,
    }),
    [editorOpen, persistPricingData, closeEditor]
  )

  const hasRows = table.getRowModel().rows.length > 0

  let emptyStateText = t('No models configured. Use Add model to get started.')
  if (table.getState().globalFilter) {
    emptyStateText = t('No models match your search')
  } else if (table.getState().columnFilters.length > 0) {
    emptyStateText = t('No models match the selected filters')
  } else if (filterMode === 'unset') {
    emptyStateText = candidateModelsLoading
      ? t('Loading...')
      : t('No models with unset prices')
  }

  const inlineActive = editorMode === 'inline'
  const singleColumnEditor = inlineActive && editsInSheet
  const entry = pricingConfig.data?.entries.find(
    (model) => model.model_name === editData?.name
  )
  const editIssues = editData ? pricingIssues.get(editData.name) : undefined
  const editRow = editData
    ? models.find((model) => model.name === editData.name)
    : undefined
  const changedEditRow = editRow?.isDraftChanged ? editRow : undefined
  const scrollHeader =
    changedEditRow || editIssues ? (
      <>
        {changedEditRow && (
          <PriceChangeCard
            row={changedEditRow}
            onUndo={() => handleRestore(changedEditRow.name)}
          />
        )}
        {editIssues && <ModelPricingIssueDetails issues={editIssues} />}
      </>
    ) : undefined

  return (
    <div
      className={cn(
        'flex min-h-0 flex-1 flex-col gap-4',
        mobile && !singleColumnEditor && 'overflow-y-auto overscroll-contain',
        inlineActive && !singleColumnEditor && 'min-h-80'
      )}
    >
      {filterMode === 'all' && (
        <ModelPricingIssueSummary
          count={attentionCount}
          showingAttention={showingAttention}
          onShowAll={() => {
            setToolbarVersion((version) => version + 1)
            table.setColumnFilters([])
            table.setGlobalFilter('')
            table.setPageIndex(0)
          }}
          onReview={() => {
            const model = models.find((row) => pricingIssues.has(row.name))
            if (!model) return
            setToolbarVersion((version) => version + 1)
            setGlobalFilter('')
            table.setColumnFilters([
              { id: 'name', value: [PRICE_ATTENTION_FILTER] },
            ])
            table.setPageIndex(0)
            handleEdit(model)
          }}
        />
      )}
      <div
        role='region'
        aria-label={t('Model prices')}
        className={
          mobile || singleColumnEditor
            ? 'grid shrink-0 gap-4'
            : 'grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,min(34rem,50%))_minmax(0,1fr)]'
        }
      >
        <div
          className={cn(
            '@container/model-list flex min-h-0 min-w-0 flex-col gap-3',
            inlineActive && editsInSheet && 'hidden'
          )}
        >
          <DataTableToolbar
            key={toolbarVersion}
            table={table}
            searchPlaceholder={t('Search models')}
            searchDebounceMs={250}
            filters={[
              {
                columnId: 'priceSummary',
                title: t('Mode'),
                options: [
                  {
                    label: 'Task pricing',
                    value: TASK_PRICING_MODE_FILTER,
                    count: taskPricingCount,
                  },
                ],
              },
              {
                columnId: 'name',
                title: t('Price status'),
                options: [
                  {
                    label: 'Price needs attention',
                    value: PRICE_ATTENTION_FILTER,
                    count: attentionCount,
                  },
                ],
              },
            ]}
            preActions={
              filterMode === 'unset' ? undefined : (
                <Button
                  ref={addButton}
                  onClick={handleAdd}
                  className='@max-md/toolbar:flex-1'
                >
                  <PlusIcon data-icon='inline-start' />
                  {t('Add model')}
                </Button>
              )
            }
          />

          {!hasRows && (
            <div className='text-muted-foreground rounded-lg border border-dashed p-8 text-center'>
              {emptyStateText}
            </div>
          )}
          {hasRows && mobile && <ModelPriceMobileList table={table} />}
          {hasRows && !mobile && (
            <DataTableView
              table={table}
              containerClassName='min-h-0 flex-1 rounded-md'
              tableContainerClassName='h-full'
              tableClassName='w-full table-fixed'
              tableHeaderClassName='[&_tr]:border-b-0'
              splitHeaderScrollClassName='h-full'
              bodyContainerClassName='[scrollbar-gutter:stable]'
              splitHeader
              pinnedColumns={[
                {
                  columnId: 'actions',
                  side: 'right',
                },
              ]}
              getColumnClassName={getModelPriceColumnClassName}
              colgroup={
                <colgroup>
                  {table.getVisibleLeafColumns().map((column) => (
                    <col
                      key={column.id}
                      className={MODEL_PRICE_COLUMN_WIDTHS[column.id]}
                    />
                  ))}
                </colgroup>
              }
              renderRow={(row, { getCellClassName }) => (
                <DataTableRow
                  key={row.id}
                  row={row}
                  className={
                    editData?.name === row.original.name
                      ? 'bg-muted/45 hover:bg-muted/50 data-[state=selected]:bg-muted group'
                      : 'group'
                  }
                  getColumnClassName={(columnId) =>
                    columnId === 'actions' &&
                    editData?.name === row.original.name
                      ? getCellClassName(columnId, 'bg-muted')
                      : getCellClassName(columnId)
                  }
                  onClick={(event) => {
                    const target = event.target as HTMLElement
                    // Clicks in the portaled row menu bubble here too; Delete
                    // must not reopen the row it just deleted.
                    if (!event.currentTarget.contains(target)) return
                    if (target.closest('button, [role="checkbox"]')) return
                    handleEdit(row.original)
                  }}
                />
              )}
            />
          )}

          {hasRows && <DataTablePagination table={table} />}
        </div>

        <div
          className={cn(
            'min-h-0 min-w-0',
            inlineActive ? 'flex flex-col gap-2' : 'hidden xl:block'
          )}
        >
          {inlineActive && editsInSheet && (
            <Button type='button' variant='outline' onClick={hideEditor}>
              <ArrowLeftIcon />
              {t('Back to models')}
            </Button>
          )}
          {inlineActive ? (
            <ModelPricingEditorPanel
              ref={editorPanelRef}
              editData={editData}
              scrollHeader={scrollHeader}
              onDirtyChange={setPanelDirty}
              pluginVariants={entry?.plugin_variants}
              usageSchema={entry?.usage_schema}
              onSave={onSave}
              isSaving={isSaving}
              className={singleColumnEditor ? 'flex-none' : 'h-full min-h-0'}
            />
          ) : (
            <div className='bg-card text-muted-foreground flex h-full min-h-0 flex-col items-center justify-center gap-3 rounded-lg border border-dashed p-6 text-center'>
              <div className='text-foreground text-base font-medium'>
                {t('Select a model to edit pricing')}
              </div>
              <p className='max-w-sm text-sm'>
                {t(
                  'Use the full-width table to scan prices, then select a row to edit it here.'
                )}
              </p>
              {filterMode !== 'unset' && (
                <Button variant='outline' onClick={handleAdd}>
                  <PlusIcon data-icon='inline-start' />
                  {t('Add model')}
                </Button>
              )}
            </div>
          )}
        </div>
      </div>

      <DataTableBulkActions table={table} placement='floating'>
        <Button size='sm' disabled={!editData} onClick={handleBatchCopy}>
          <CopyIcon data-icon='inline-start' />
          {editData
            ? t('Copy {{name}} pricing', { name: editData.name })
            : t('Open a source model first')}
        </Button>
      </DataTableBulkActions>

      <ConfirmDialog
        open={pendingAction !== null}
        onOpenChange={(open) => {
          if (!open) setPendingAction(null)
        }}
        title={t('Discard unsaved changes?')}
        desc={t('Your changes have not been saved.')}
        cancelBtnText={t('Stay')}
        confirmText={t('Discard changes')}
        destructive
        handleConfirm={() => {
          setPendingAction(null)
          pendingAction?.()
        }}
      />
      {editorMode === 'sheet' && (
        <ModelPricingSheet
          ref={editorPanelRef}
          returnFocus={returnFocus}
          open
          onOpenChange={(open) => {
            if (!open) hideEditor()
          }}
          editData={editData}
          scrollHeader={scrollHeader}
          onDirtyChange={setPanelDirty}
          pluginVariants={entry?.plugin_variants}
          usageSchema={entry?.usage_schema}
          onSave={onSave}
          isSaving={isSaving}
        />
      )}
    </div>
  )
})

export const ModelRatioVisualEditor = memo(
  ModelRatioVisualEditorComponent,
  // Custom equality check - only re-render if JSON props actually changed
  (prevProps, nextProps) => {
    return (
      prevProps.savedBillingMode === nextProps.savedBillingMode &&
      prevProps.savedBillingExpr === nextProps.savedBillingExpr &&
      prevProps.savedPluginBillingExpr === nextProps.savedPluginBillingExpr &&
      prevProps.billingMode === nextProps.billingMode &&
      prevProps.billingExpr === nextProps.billingExpr &&
      prevProps.pluginBillingExpr === nextProps.pluginBillingExpr &&
      prevProps.candidateModelNames === nextProps.candidateModelNames &&
      prevProps.candidateModelsLoading === nextProps.candidateModelsLoading &&
      prevProps.filterMode === nextProps.filterMode &&
      prevProps.onChange === nextProps.onChange &&
      prevProps.onSave === nextProps.onSave &&
      prevProps.isSaving === nextProps.isSaving &&
      prevProps.onEditorDirtyChange === nextProps.onEditorDirtyChange
    )
  }
)
