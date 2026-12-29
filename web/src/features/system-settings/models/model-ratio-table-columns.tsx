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
import { ArrowUUpLeftIcon } from '@phosphor-icons/react'
import type { ColumnDef } from '@tanstack/react-table'

import { DataTableSelectAllCheckbox } from '@/components/data-table'
import { DataTableColumnHeader } from '@/components/data-table/core/column-header'
import { StaticRowActions } from '@/components/data-table/static/static-row-actions'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { cn } from '@/lib/utils'

import {
  getPriceChangeKind,
  getPriceDetail,
  getPriceSummary,
  type ModelRow,
} from './model-pricing-snapshots'
import { PriceChangeBadge, PriceChangeSummary } from './price-change-diff'
import { PRICING_ISSUE_REASONS, type ModelPricingIssue } from './pricing-issues'

export const TASK_PRICING_MODE_FILTER = 'tiered_expr_task'
export const PRICE_ATTENTION_FILTER = 'needs-attention'

// The table shares the page with the editor, so it fits its pane instead of
// scrolling sideways. From 33rem the price summary has its own column; a
// narrower pane (`@container/model-list`) shows it under the model name.
export const MODEL_PRICE_COLUMN_WIDTHS: Record<string, string | undefined> = {
  select: 'w-9',
  priceSummary: 'hidden w-44 @min-[33rem]/model-list:table-column',
  actions: 'w-24',
}
const PRICE_SUMMARY_COLUMN_CLASS = 'hidden @min-[33rem]/model-list:table-cell'
const PRICE_SUMMARY_INLINE_CLASS = '@min-[33rem]/model-list:hidden'

export function getModelPriceColumnClassName(
  columnId: string
): string | undefined {
  if (columnId === 'name') return 'overflow-hidden'
  return columnId === 'priceSummary' ? PRICE_SUMMARY_COLUMN_CLASS : undefined
}

type BuildModelRatioColumnsOptions = {
  mobileList?: boolean
  onDelete: (name: string) => void
  /** Puts a pending deletion's saved price back into the draft. */
  onRestore: (name: string) => void
  onEdit: (model: ModelRow) => void
  onEditButton?: (name: string, button: HTMLButtonElement | null) => void
  deleteDisabled?: boolean
  taskModelNames?: Set<string>
  /** Task model prices the gateway reports a plugin cannot charge, by model. */
  pricingIssues?: Map<string, ModelPricingIssue[]>
  t: (key: string, options?: Record<string, unknown>) => string
}

export function buildModelRatioColumns({
  onDelete,
  onRestore,
  onEdit,
  onEditButton,
  deleteDisabled,
  mobileList,
  taskModelNames,
  pricingIssues,
  t,
}: BuildModelRatioColumnsOptions): ColumnDef<ModelRow>[] {
  return [
    {
      id: 'select',
      header: ({ table }) => (
        <DataTableSelectAllCheckbox
          table={table}
          className='translate-y-[2px]'
        />
      ),
      cell: ({ row }) => (
        <Checkbox
          checked={row.getIsSelected()}
          onCheckedChange={(value) => row.toggleSelected(!!value)}
          aria-label={
            mobileList
              ? t('Select {{name}}', { name: row.original.name })
              : t('Select row')
          }
          className='translate-y-[2px]'
        />
      ),
      enableSorting: false,
      enableHiding: false,
      size: 40,
    },
    {
      accessorKey: 'name',
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('Model name')} />
      ),
      cell: ({ row, table }) => {
        const issues = pricingIssues?.get(row.original.name)
        const isTaskModel = Boolean(taskModelNames?.has(row.original.name))
        // A price that needs attention must not look configured.
        const showTaskPricingBadge =
          !issues && isTaskModel && Boolean(row.original.billingExpr)
        const issueText = issues
          ?.map((issue) =>
            t('{{name}}: {{reason}}', {
              name: issue.plugin_name,
              reason: t(PRICING_ISSUE_REASONS[issue.reason]),
            })
          )
          .join(' · ')
        const changeKind = getPriceChangeKind(row.original)
        // In a narrow pane the price summary column is hidden by a container
        // query and the summary sits under the name instead.
        const inlineSummary = table.getColumn('priceSummary')?.getIsVisible()
          ? [getPriceSummary(row.original, t), getPriceDetail(row.original, t)]
              .filter(Boolean)
              .join(' · ')
          : ''

        return (
          <div className='flex max-w-full min-w-0 flex-col gap-0.5'>
            <div
              className={cn(
                'flex min-w-0 items-center gap-2 font-medium',
                mobileList && 'flex-wrap'
              )}
            >
              <span
                className={cn(
                  mobileList ? 'min-w-0 wrap-anywhere' : 'min-w-0 truncate',
                  row.original.isDraftDeleted && 'line-through'
                )}
              >
                {row.getValue('name')}
              </span>
              {changeKind && <PriceChangeBadge kind={changeKind} />}
              {showTaskPricingBadge && !row.original.isDraftDeleted ? (
                <StatusBadge
                  label={t('Task pricing')}
                  copyable={false}
                  className='bg-muted text-foreground shrink-0 px-2 font-normal'
                />
              ) : null}
              {issues ? (
                <StatusBadge
                  label={t('Price needs attention')}
                  variant='warning'
                  copyable={false}
                  className='shrink-0'
                />
              ) : null}
            </div>
            {inlineSummary ? (
              <span
                className={cn(
                  'text-muted-foreground max-w-full text-xs wrap-anywhere whitespace-normal text-pretty',
                  row.original.isDraftDeleted && 'line-through',
                  !mobileList && PRICE_SUMMARY_INLINE_CLASS
                )}
                title={inlineSummary}
              >
                {inlineSummary}
              </span>
            ) : null}
            {changeKind === 'modified' ? (
              <PriceChangeSummary row={row.original} />
            ) : null}
            {issueText ? (
              <span
                className={cn(
                  'text-muted-foreground text-xs',
                  mobileList ? 'wrap-anywhere' : 'truncate'
                )}
                title={issueText}
              >
                {issueText}
              </span>
            ) : null}
          </div>
        )
      },
      // The only option is PRICE_ATTENTION_FILTER.
      filterFn: (row) => Boolean(pricingIssues?.has(row.original.name)),
      enableHiding: false,
    },
    {
      id: 'priceSummary',
      accessorFn: (row) => getPriceSummary(row, t),
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('Price summary')} />
      ),
      cell: ({ row }) => (
        <div
          className={cn(
            'flex min-w-0 flex-col gap-1',
            row.original.isDraftDeleted && 'line-through'
          )}
        >
          <span className='truncate font-medium'>
            {getPriceSummary(row.original, t)}
          </span>
          <span className='text-muted-foreground truncate text-xs'>
            {getPriceDetail(row.original, t)}
          </span>
        </div>
      ),
      // The only filter option is TASK_PRICING_MODE_FILTER.
      filterFn: (row) =>
        Boolean(taskModelNames?.has(row.original.name)) &&
        Boolean(row.original.billingExpr),
      meta: { label: t('Price summary') },
    },
    {
      id: 'actions',
      header: () => <div>{t('Actions')}</div>,
      cell: ({ row }) => {
        if (row.original.isDraftDeleted) {
          return (
            <div className='flex justify-end'>
              <Button
                variant='ghost'
                size='sm'
                onClick={() => onRestore(row.original.name)}
              >
                <ArrowUUpLeftIcon data-icon='inline-start' />
                {t('Undo')}
              </Button>
            </div>
          )
        }
        return (
          <StaticRowActions
            editLabel={t('Edit')}
            editRef={(button) => onEditButton?.(row.original.name, button)}
            deleteLabel={t('Delete')}
            menuLabel={t('Open menu')}
            onEdit={() => onEdit(row.original)}
            // Only a saved price can be removed; an unpriced row has none.
            onDelete={
              row.original.saved ? () => onDelete(row.original.name) : undefined
            }
            deleteDisabled={deleteDisabled}
          />
        )
      },
      enableHiding: false,
    },
  ]
}
