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
import {
  flexRender,
  type ColumnDef,
  type RowSelectionState,
  type Table as TanstackTable,
} from '@tanstack/react-table'
import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  DataTablePagination,
  DataTableView,
  useDataTable,
  DataTableSelectAllCheckbox,
} from '@/components/data-table'
import { Dialog } from '@/components/dialog'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useDebounce } from '@/hooks/use-debounce'
import { useIsMobile } from '@/hooks/use-mobile'
import { cn } from '@/lib/utils'

import type { UpstreamChannel } from '../types'
import {
  CHANNEL_STATUS_CONFIG,
  DEFAULT_ENDPOINT,
  ENDPOINT_OPTIONS,
  MODELS_DEV_PRESET_ID,
} from './constants'
import { getUpstreamDisplayName } from './upstream-ratio-sync-helpers'

type ChannelSelectorDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  channels: UpstreamChannel[]
  selectedChannelIds: number[]
  onSelectedChannelIdsChange: (ids: number[]) => void
  channelEndpoints: Record<number, string>
  onChannelEndpointsChange: (endpoints: Record<number, string>) => void
  onConfirm: (selectedIds: number[]) => void
}

// The synthesized preset from `controller/ratio_sync.go` carries a stable
// negative ID, so matching by ID alone is reliable and self-documenting.
function isOfficialChannel(channel: UpstreamChannel): boolean {
  return channel.id === MODELS_DEV_PRESET_ID
}

// Keep the column renderer mounted while a custom endpoint is being typed.
const ChannelEndpointsContext = createContext<Pick<
  ChannelSelectorDialogProps,
  'channelEndpoints' | 'onChannelEndpointsChange'
> | null>(null)

function SyncEndpointPicker({ channelId }: { channelId: number }) {
  const { t } = useTranslation()
  const endpoints = useContext(ChannelEndpointsContext)
  if (!endpoints) throw new Error('Missing channel endpoint settings')
  const endpoint = endpoints.channelEndpoints[channelId] ?? DEFAULT_ENDPOINT
  const endpointType = ENDPOINT_OPTIONS.some(
    (option) => option.value === endpoint
  )
    ? endpoint
    : 'custom'
  const updateEndpoint = (value: string) =>
    endpoints.onChannelEndpointsChange({
      ...endpoints.channelEndpoints,
      [channelId]: value,
    })
  return (
    <div className='flex min-w-0 items-center gap-2 max-md:flex-col max-md:items-stretch'>
      <Select
        items={ENDPOINT_OPTIONS.map((option) => ({
          value: option.value,
          label: option.label,
        }))}
        value={endpointType}
        onValueChange={(value) => {
          if (value !== null) updateEndpoint(value === 'custom' ? '' : value)
        }}
      >
        <SelectTrigger
          aria-label={t('Sync Endpoint')}
          className='h-8 w-full md:w-32'
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false}>
          <SelectGroup>
            {ENDPOINT_OPTIONS.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      {endpointType === 'custom' && (
        <Input
          aria-label={t('Sync Endpoint')}
          value={endpoint}
          onChange={(event) => updateEndpoint(event.target.value)}
          placeholder={t('/your/endpoint')}
          className='h-8 min-w-0 font-mono text-xs md:flex-1'
        />
      )}
    </div>
  )
}

export function ChannelSelectorDialog({
  open,
  onOpenChange,
  channels,
  selectedChannelIds,
  onSelectedChannelIdsChange,
  channelEndpoints,
  onChannelEndpointsChange,
  onConfirm,
}: ChannelSelectorDialogProps) {
  const { t } = useTranslation()
  const mobile = useIsMobile()
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebounce(search, 200)
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({})

  useEffect(() => {
    if (!selectedChannelIds.length) {
      setRowSelection({})
      return
    }

    const availableChannelIds = new Set(channels.map((channel) => channel.id))
    const newSelection: RowSelectionState = {}

    selectedChannelIds.forEach((id) => {
      if (availableChannelIds.has(id)) {
        newSelection[id.toString()] = true
      }
    })

    setRowSelection(newSelection)
  }, [selectedChannelIds, channels])

  const columns = useMemo<ColumnDef<UpstreamChannel>[]>(
    () => [
      {
        id: 'select',
        size: 44,
        minSize: 44,
        header: ({ table }) => <DataTableSelectAllCheckbox table={table} />,
        cell: ({ row }) => (
          <Checkbox
            checked={row.getIsSelected()}
            onCheckedChange={(value) => row.toggleSelected(!!value)}
            aria-label={t('Select {{name}}', {
              name: getUpstreamDisplayName(row.original.name, t),
            })}
          />
        ),
        enableSorting: false,
        enableHiding: false,
      },
      {
        accessorKey: 'name',
        header: t('Name'),
        size: 300,
        minSize: 220,
        cell: ({ row }) => {
          const name = getUpstreamDisplayName(row.getValue('name') as string, t)
          const channel = row.original
          const isOfficial = isOfficialChannel(channel)

          return (
            <div className='flex min-w-0 items-center gap-2 max-md:flex-wrap'>
              <span className='font-medium max-md:wrap-anywhere'>{name}</span>
              {isOfficial && (
                <StatusBadge
                  label={t('Official')}
                  variant='success'
                  size='sm'
                  copyable={false}
                />
              )}
            </div>
          )
        },
      },
      {
        accessorKey: 'base_url',
        header: t('Base URL'),
        size: 340,
        minSize: 260,
        cell: ({ row }) => {
          const url = row.getValue('base_url') as string
          return (
            <span
              className='text-muted-foreground block max-w-xs font-mono text-xs max-md:wrap-anywhere md:truncate'
              title={url}
            >
              {url}
            </span>
          )
        },
      },
      {
        accessorKey: 'status',
        header: t('Status'),
        size: 140,
        minSize: 120,
        cell: ({ row }) => {
          const status = row.getValue('status') as number
          const config =
            CHANNEL_STATUS_CONFIG[status as keyof typeof CHANNEL_STATUS_CONFIG]

          if (!config) {
            return (
              <StatusBadge
                label={t('Unknown')}
                variant='neutral'
                size='sm'
                copyable={false}
              />
            )
          }

          return (
            <StatusBadge
              label={t(config.label)}
              variant={config.variant}
              size='sm'
              copyable={false}
            />
          )
        },
      },
      {
        id: 'endpoint',
        header: t('Sync Endpoint'),
        size: 460,
        minSize: 360,
        cell: ({ row }) => <SyncEndpointPicker channelId={row.original.id} />,
      },
    ],
    [t]
  )

  const sortedChannels = useMemo(() => {
    return [...channels].sort((a, b) => {
      const aIsOfficial = isOfficialChannel(a)
      const bIsOfficial = isOfficialChannel(b)
      if (aIsOfficial && !bIsOfficial) return -1
      if (!aIsOfficial && bIsOfficial) return 1
      return 0
    })
  }, [channels])

  const filteredChannels = useMemo(() => {
    if (!debouncedSearch.trim()) return sortedChannels

    const searchLower = debouncedSearch.toLowerCase()
    return sortedChannels.filter(
      (ch) =>
        getUpstreamDisplayName(ch.name, t)
          .toLowerCase()
          .includes(searchLower) ||
        ch.base_url.toLowerCase().includes(searchLower)
    )
  }, [sortedChannels, debouncedSearch, t])

  const { table } = useDataTable({
    data: filteredChannels,
    columns,
    rowSelection,
    getRowId: (row) => row.id.toString(),
    enableRowSelection: true,
    onRowSelectionChange: setRowSelection,
    initialPagination: { pageIndex: 0, pageSize: 10 },
    withSortedRowModel: false,
    withFacetedRowModel: false,
  })

  const handleConfirm = () => {
    const selectedIds = sortedChannels
      .filter((channel) => rowSelection[channel.id])
      .map((channel) => channel.id)
    onSelectedChannelIdsChange(selectedIds)
    onOpenChange(false)
    onConfirm(selectedIds)
  }

  return (
    <ChannelEndpointsContext.Provider
      value={{ channelEndpoints, onChannelEndpointsChange }}
    >
      <Dialog
        open={open}
        onOpenChange={onOpenChange}
        title={t('Select price sources')}
        contentClassName='flex max-h-[min(90dvh,var(--dialog-available-height))] max-w-[calc(100%-2rem)] flex-col sm:max-w-[90vw] xl:max-w-[1400px]'
        contentHeight='min(72vh, 720px)'
        footerClassName='max-md:grid max-md:grid-cols-2 max-md:gap-2 max-md:[&>button]:h-auto max-md:[&>button]:min-h-9 max-md:[&>button]:py-1.5 max-md:[&>button]:whitespace-normal'
        bodyClassName='flex min-w-0 flex-col md:h-full md:min-h-0 md:overflow-hidden'
        footer={
          <>
            <Button variant='outline' onClick={() => onOpenChange(false)}>
              {t('Cancel')}
            </Button>
            <Button onClick={handleConfirm}>{t('Confirm Selection')}</Button>
          </>
        }
      >
        <div className='flex min-w-0 flex-col gap-4 md:h-full md:min-h-0 md:overflow-hidden'>
          <div className='flex shrink-0 items-center gap-2'>
            <div className='relative flex-1'>
              <MagnifyingGlassIcon className='text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2' />
              <Input
                aria-label={t('Search by name or URL')}
                placeholder={t('Search by name or URL')}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className='ps-9'
              />
            </div>
          </div>

          {mobile ? (
            <div className='min-w-0 space-y-2'>
              <label className='flex items-center gap-2 text-sm'>
                <DataTableSelectAllCheckbox table={table} labelledByParent />
                {t('Select all')}
              </label>
              <ul
                aria-label={t('Select price sources')}
                className='bg-card divide-y rounded-md border'
              >
                {table.getRowModel().rows.map((row) => (
                  <li
                    key={row.id}
                    className='grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2 gap-y-1.5 px-3 py-3'
                  >
                    {row.getVisibleCells().map((cell) => {
                      const id = cell.column.id
                      return (
                        <div
                          key={id}
                          className={cn(
                            'min-w-0',
                            (id === 'base_url' || id === 'status') &&
                              'col-start-2',
                            id === 'endpoint' && 'col-span-full grid gap-1 pt-1'
                          )}
                        >
                          {id === 'endpoint' && (
                            <span className='text-muted-foreground text-xs'>
                              {t('Sync Endpoint')}
                            </span>
                          )}
                          {flexRender(
                            cell.column.columnDef.cell,
                            cell.getContext()
                          )}
                        </div>
                      )
                    })}
                  </li>
                ))}
              </ul>
              {table.getRowModel().rows.length === 0 && (
                <p className='text-muted-foreground py-4 text-center text-sm'>
                  {t('No channels found')}
                </p>
              )}
            </div>
          ) : (
            <DataTableView
              table={table}
              containerClassName='min-h-0 flex-1 rounded-md'
              tableContainerClassName='h-full min-h-0'
              tableHeaderClassName='[background-color:var(--table-header)]'
              splitHeaderScrollClassName='h-full'
              bodyContainerClassName='[scrollbar-gutter:stable]'
              splitHeader
              // Columns keep their share of the dialog, so choosing Custom, which
              // swaps in a URL field, does not move the other columns.
              colgroup={<ProportionalColgroup table={table} />}
              getColumnClassName={(columnId, part) => {
                if (columnId === 'select') {
                  return 'w-11 text-center align-middle'
                }
                return part === 'header' ? 'h-11 align-middle' : 'align-middle'
              }}
              emptyContent={t('No channels found')}
              emptyCellClassName='h-24 text-center'
            />
          )}

          <div className='shrink-0'>
            <DataTablePagination table={table} />
          </div>
        </div>
      </Dialog>
    </ChannelEndpointsContext.Provider>
  )
}

function ProportionalColgroup<TData>(props: { table: TanstackTable<TData> }) {
  const columns = props.table.getVisibleLeafColumns()
  const total = columns.reduce((sum, column) => sum + column.getSize(), 0)
  return (
    <colgroup>
      {columns.map((column) => (
        <col
          key={column.id}
          style={{ width: `${(column.getSize() / total) * 100}%` }}
        />
      ))}
    </colgroup>
  )
}
