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
import { PlusIcon, TrashIcon } from '@phosphor-icons/react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { DraftDialog } from '@/components/draft-dialog'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DialogClose } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { handleServerError } from '@/lib/handle-server-error'

import { listMarketplaceSources, updateMarketplaceSources } from '../api'
import { marketplaceSourceKind } from '../lib/marketplace'
import type { MarketplaceSource } from '../types'

type MarketplaceSourcesDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * Rows carry a client-only identity so React keys survive edits and removals.
 * Keying by position would hand a deleted row's input state to its successor,
 * and an index URL is not unique until the administrator finishes typing it.
 */
type DraftRow = MarketplaceSource & { rowId: string }

export function MarketplaceSourcesDialog(props: MarketplaceSourcesDialogProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [edited, setEdited] = useState<DraftRow[] | null>(null)
  const nextRowId = useRef(0)
  const makeRowId = () => {
    nextRowId.current += 1
    return `row-${nextRowId.current}`
  }
  const sourcesQuery = useQuery({
    queryKey: ['task-plugin-marketplace-sources'],
    queryFn: listMarketplaceSources,
    enabled: props.open,
  })

  const sources = sourcesQuery.data ?? []
  const draft =
    edited ??
    sources.map((source, index) => ({ ...source, rowId: `saved-${index}` }))
  useEffect(() => {
    if (!props.open) setEdited(null)
  }, [props.open])

  const saveMutation = useMutation({
    mutationFn: updateMarketplaceSources,
    onSuccess: (saved) => {
      queryClient.setQueryData(['task-plugin-marketplace-sources'], saved)
      queryClient.invalidateQueries({ queryKey: ['task-plugin-marketplace'] })
      toast.success(t('Marketplace sources updated'))
      props.onOpenChange(false)
    },
    onError: (error) => handleServerError(error),
  })

  const updateRow = (index: number, patch: Partial<MarketplaceSource>) => {
    setEdited(
      draft.map((row, position) =>
        position === index ? { ...row, ...patch } : row
      )
    )
  }

  const invalidRow = draft.some(
    (row) => !row.name.trim() || !row.index_url.trim()
  )

  return (
    <DraftDialog
      saving={saveMutation.isPending}
      hasChanges={() =>
        draft.length !== sources.length ||
        draft.some(
          (row, index) =>
            row.name !== sources[index].name ||
            row.index_url !== sources[index].index_url
        )
      }
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={t('Marketplace sources')}
      description={t('The marketplace lists the plugins these sources offer.')}
      contentClassName='sm:max-w-2xl'
      bodyClassName='space-y-3'
      footer={
        <>
          <DialogClose
            render={
              <Button variant='outline' disabled={saveMutation.isPending} />
            }
          >
            {t('Cancel')}
          </DialogClose>
          <Button
            disabled={
              !sourcesQuery.data || invalidRow || saveMutation.isPending
            }
            onClick={() =>
              saveMutation.mutate(
                draft.map((row) => ({
                  name: row.name.trim(),
                  index_url: row.index_url.trim(),
                }))
              )
            }
          >
            {saveMutation.isPending ? t('Saving...') : t('Save')}
          </Button>
        </>
      }
    >
      {draft.length === 0 && (
        <p className='text-muted-foreground text-sm'>
          {t('No marketplace sources configured.')}
        </p>
      )}
      {draft.map((row, index) => (
        <div key={row.rowId} className='space-y-2 rounded-md border p-3'>
          <div className='flex items-center justify-between gap-2'>
            <Label htmlFor={`marketplace-source-name-${row.rowId}`}>
              {t('Source name')}
            </Label>
            <div className='flex items-center gap-2'>
              {marketplaceSourceKind(row.index_url) === 'official' && (
                <Badge>{t('Official')}</Badge>
              )}
              {marketplaceSourceKind(row.index_url) === 'community' && (
                <Badge>{t('Community')}</Badge>
              )}
              <Button
                variant='ghost'
                size='icon-sm'
                aria-label={t('Remove source {{name}}', {
                  name: row.name || row.index_url,
                })}
                onClick={() =>
                  setEdited(draft.filter((_, position) => position !== index))
                }
              >
                <TrashIcon />
              </Button>
            </div>
          </div>
          <Input
            id={`marketplace-source-name-${row.rowId}`}
            value={row.name}
            onChange={(event) => updateRow(index, { name: event.target.value })}
          />
          <Label htmlFor={`marketplace-source-url-${row.rowId}`}>
            {t('Source address')}
          </Label>
          <Input
            id={`marketplace-source-url-${row.rowId}`}
            type='url'
            inputMode='url'
            value={row.index_url}
            placeholder='https://example.com/index.json'
            onChange={(event) =>
              updateRow(index, { index_url: event.target.value })
            }
          />
        </div>
      ))}
      <Button
        variant='outline'
        disabled={!sourcesQuery.data}
        onClick={() =>
          setEdited([...draft, { name: '', index_url: '', rowId: makeRowId() }])
        }
      >
        <PlusIcon />
        {t('Add source')}
      </Button>
      <Alert>
        <AlertTitle>{t('Third-party source risk')}</AlertTitle>
        <AlertDescription>
          {t(
            'Third-party sources are run by others. Read the plugin code before installing it.'
          )}
        </AlertDescription>
      </Alert>
    </DraftDialog>
  )
}
