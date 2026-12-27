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
  CaretLeftIcon as ChevronLeftIcon,
  CaretRightIcon as ChevronRightIcon,
  CaretDoubleLeftIcon as DoubleArrowLeftIcon,
  CaretDoubleRightIcon as DoubleArrowRightIcon,
} from '@phosphor-icons/react'
import type { Table } from '@tanstack/react-table'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { getPageNumbers } from '@/lib/utils'

type DataTablePaginationProps<TData> = {
  table: Table<TData>
  compact?: boolean
  totalKnown?: boolean
  onPageRequest?: (pageIndex: number) => void
}

const PAGE_SIZE_OPTIONS = [10, 20, 30, 40, 50, 100] as const
const PAGE_SIZE_SELECT_ITEMS = PAGE_SIZE_OPTIONS.map((pageSize) => ({
  value: `${pageSize}`,
  label: pageSize,
}))

export function DataTablePagination<TData>({
  table,
  compact = false,
  totalKnown = true,
  onPageRequest,
}: DataTablePaginationProps<TData>) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const pagination = table.getState().pagination
  const currentPage = pagination.pageIndex + 1
  const pageSize = pagination.pageSize
  const totalPages = table.getPageCount()
  const totalRows = table.getRowCount()
  const pageNumbers = getPageNumbers(currentPage, totalPages)
  const pageItems = pageNumbers.map((page, index) => ({
    page,
    key: page === '...' ? `gap-after-${pageNumbers[index - 1]}` : String(page),
  }))

  const goToPage = (index: number) => {
    if (index === pagination.pageIndex) return
    onPageRequest?.(index)
    table.setPageIndex(index)
  }
  if (compact) {
    return (
      <CompactPagination
        totalRows={totalKnown ? totalRows : undefined}
        pageIndex={pagination.pageIndex}
        totalPages={totalPages}
        canPrevious={table.getCanPreviousPage()}
        canNext={table.getCanNextPage()}
        onPageChange={goToPage}
      />
    )
  }

  const totalLabel = totalKnown ? formatNumber(totalRows, locale) : '—'
  return (
    <nav aria-label={t('Page')} className='@container/pagination min-w-0'>
      <div className='text-ui flex min-w-0 flex-wrap items-center justify-end gap-2 @xl/pagination:gap-4'>
        <div className='me-auto flex min-w-0 flex-wrap items-baseline gap-x-1.5'>
          <span className='text-muted-foreground'>{t('Total:')}</span>
          <span className='text-foreground font-mono font-medium [overflow-wrap:anywhere] tabular-nums'>
            {totalLabel}
          </span>
        </div>

        <div className='flex shrink-0 items-center gap-1.5 @lg/pagination:gap-2'>
          <p className='text-muted-foreground hidden whitespace-nowrap @2xl/pagination:block'>
            {t('Rows per page')}
          </p>
          <Select
            items={PAGE_SIZE_SELECT_ITEMS}
            value={`${pageSize}`}
            onValueChange={(value) => {
              table.setPageSize(Number(value))
            }}
          >
            <SelectTrigger
              aria-label={t('Rows per page')}
              className='text-foreground min-w-[4.25rem] font-mono font-medium tabular-nums'
            >
              <SelectValue placeholder={pageSize} />
            </SelectTrigger>
            <SelectContent side='top' alignItemWithTrigger={false}>
              <SelectGroup>
                {PAGE_SIZE_OPTIONS.map((pageSize) => (
                  <SelectItem key={pageSize} value={`${pageSize}`}>
                    {pageSize}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>

        <div className='flex max-w-full min-w-0 flex-wrap items-center justify-end gap-1 @xl/pagination:gap-1.5'>
          <Button
            variant='ghost'
            size='icon'
            className='text-muted-foreground @max-lg/pagination:hidden'
            onClick={() => goToPage(0)}
            disabled={!table.getCanPreviousPage()}
          >
            <span className='sr-only'>{t('Go to first page')}</span>
            <DoubleArrowLeftIcon className='size-4' />
          </Button>
          <Button
            variant='ghost'
            size='icon'
            className='text-muted-foreground'
            onClick={() => goToPage(pagination.pageIndex - 1)}
            disabled={!table.getCanPreviousPage()}
          >
            <span className='sr-only'>{t('Go to previous page')}</span>
            <ChevronLeftIcon className='size-4' />
          </Button>

          {pageItems.map(({ page: pageNumber, key }) => (
            <div key={key} className='flex items-center'>
              {typeof pageNumber !== 'number' ? (
                <span
                  className='text-subtle-foreground px-0.5 @lg/pagination:px-1'
                  aria-hidden='true'
                >
                  …
                </span>
              ) : (
                <Button
                  aria-label={t('Go to page {{page}}', { page: pageNumber })}
                  aria-current={currentPage === pageNumber ? 'page' : undefined}
                  variant='ghost'
                  className='text-muted-foreground aria-[current=page]:border-brand-border aria-[current=page]:bg-brand-subtle aria-[current=page]:text-signal min-w-8 px-1.5 font-mono tabular-nums aria-[current=page]:font-semibold'
                  onClick={() => goToPage(pageNumber - 1)}
                >
                  {pageNumber}
                </Button>
              )}
            </div>
          ))}

          <Button
            variant='ghost'
            size='icon'
            className='text-muted-foreground'
            onClick={() => goToPage(pagination.pageIndex + 1)}
            disabled={!table.getCanNextPage()}
          >
            <span className='sr-only'>{t('Go to next page')}</span>
            <ChevronRightIcon className='size-4' />
          </Button>
          <Button
            variant='ghost'
            size='icon'
            className='text-muted-foreground @max-lg/pagination:hidden'
            onClick={() => goToPage(totalPages - 1)}
            disabled={!table.getCanNextPage()}
          >
            <span className='sr-only'>{t('Go to last page')}</span>
            <DoubleArrowRightIcon className='size-4' />
          </Button>
        </div>
      </div>
    </nav>
  )
}

export function CompactPagination({
  totalRows,
  summary,
  pageIndex,
  totalPages,
  canPrevious = pageIndex > 0,
  canNext = pageIndex + 1 < totalPages,
  onPageChange,
}: {
  totalRows?: number
  summary?: string
  pageIndex: number
  totalPages: number
  canPrevious?: boolean
  canNext?: boolean
  onPageChange: (pageIndex: number) => void
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const totalLabel = totalRows == null ? '—' : formatNumber(totalRows, locale)
  return (
    <nav
      aria-label={t('Page')}
      className='text-ui flex w-full min-w-0 flex-wrap items-center justify-between gap-2'
    >
      {summary ? (
        <span className='text-muted-foreground min-w-0 flex-1 text-sm [overflow-wrap:anywhere]'>
          {summary}
        </span>
      ) : (
        <span className='text-muted-foreground min-w-0 [overflow-wrap:anywhere]'>
          {t('Total:')}{' '}
          <span className='text-foreground font-mono font-medium tabular-nums'>
            {totalLabel}
          </span>
        </span>
      )}
      <div className='ms-auto flex max-w-full min-w-0 items-center gap-2'>
        <Button
          variant='outline'
          size='icon'
          className='size-11'
          aria-label={t('Go to previous page')}
          onClick={() => onPageChange(pageIndex - 1)}
          disabled={!canPrevious}
        >
          <ChevronLeftIcon />
        </Button>
        <span
          className='min-w-0 text-center font-mono font-medium [overflow-wrap:anywhere] tabular-nums'
          aria-live='polite'
        >
          {pageIndex + 1} / {Math.max(1, totalPages)}
        </span>
        <Button
          variant='outline'
          size='icon'
          className='size-11'
          aria-label={t('Go to next page')}
          onClick={() => onPageChange(pageIndex + 1)}
          disabled={!canNext}
        >
          <ChevronRightIcon />
        </Button>
      </div>
    </nav>
  )
}
