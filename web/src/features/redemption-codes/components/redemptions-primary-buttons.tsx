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
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import { handleServerError } from '@/lib/handle-server-error'

import { deleteInvalidRedemptions, getRedemptionCleanupStatus } from '../api'
import { ERROR_MESSAGES } from '../constants'
import { useRedemptions } from './redemptions-provider'

export function RedemptionsPrimaryButtons() {
  const { t } = useTranslation()
  const { setOpen, refreshTrigger, triggerRefresh } = useRedemptions()
  const [showDeleteInvalidConfirm, setShowDeleteInvalidConfirm] =
    useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const client = useQueryClient()
  const cleanup = useQuery({
    queryKey: ['redemptions', 'invalid', refreshTrigger],
    queryFn: ({ signal }) => getRedemptionCleanupStatus(signal),
    refetchOnWindowFocus: true,
    staleTime: 0,
    retry: 1,
    meta: { errorToast: false, redirectOn500: false },
    // Check for redemptions in other sessions.
    refetchInterval: 60_000,
  })
  const status =
    cleanup.isFetchedAfterMount && cleanup.isSuccess ? cleanup.data : undefined
  const previous = useRef<{
    refreshTrigger: number
    updatedAt: number
  } | null>(null)
  useEffect(() => {
    if (!status) return
    const updatedAt = cleanup.dataUpdatedAt
    const last = previous.current
    previous.current = { refreshTrigger, updatedAt }
    // A poll can see the same global status after a different code was used.
    // Local mutations already fetch the list under a new refreshTrigger.
    if (
      last?.refreshTrigger === refreshTrigger &&
      last.updatedAt !== updatedAt
    ) {
      void client.invalidateQueries(
        { queryKey: ['redemptions', 'list'] },
        { cancelRefetch: false }
      )
    }
  }, [client, refreshTrigger, status, cleanup.dataUpdatedAt])

  const secondsToExpiry = status?.next_expiry_in ?? 0
  useEffect(() => {
    // Refresh the filtered list and the action together, even if an expired
    // code was outside the current page or the list was initially empty.
    if (secondsToExpiry <= 0) return
    const delay = cleanup.dataUpdatedAt + secondsToExpiry * 1000 - Date.now()
    // Longer delays would overflow the browser timer. Each poll checks again.
    if (delay > 2_147_483_647) return
    const timer = setTimeout(triggerRefresh, Math.max(0, delay))
    return () => clearTimeout(timer)
  }, [cleanup.dataUpdatedAt, secondsToExpiry, triggerRefresh])

  const canDelete = status?.has_invalid === true && !isDeleting

  const handleDeleteInvalid = async () => {
    if (!canDelete) return
    setIsDeleting(true)
    try {
      const result = await deleteInvalidRedemptions()
      if (result.success) {
        const count = result.data || 0
        if (count > 0) {
          toast.success(
            t('Successfully deleted {{count}} invalid redemption codes', {
              count,
            })
          )
        }
        triggerRefresh()
        setShowDeleteInvalidConfirm(false)
      } else {
        handleServerError(result, t(ERROR_MESSAGES.DELETE_INVALID_FAILED))
      }
    } catch (error) {
      handleServerError(error, t(ERROR_MESSAGES.DELETE_INVALID_FAILED))
    } finally {
      setIsDeleting(false)
    }
  }

  return (
    <>
      <div className='flex max-w-full flex-wrap gap-2 @max-[40rem]/content:w-screen @max-[40rem]/content:*:min-h-9 @max-[40rem]/content:*:flex-1'>
        <Button
          variant='outline'
          disabled={!canDelete}
          onClick={() => setShowDeleteInvalidConfirm(true)}
        >
          <TrashIcon
            className={canDelete ? 'text-destructive size-4' : 'size-4'}
          />
          {t('Delete Invalid')}
        </Button>
        <Button onClick={() => setOpen('create')}>
          <PlusIcon className='size-4' />
          {t('Create Code')}
        </Button>
      </div>

      <ConfirmDialog
        destructive
        open={showDeleteInvalidConfirm}
        onOpenChange={setShowDeleteInvalidConfirm}
        handleConfirm={handleDeleteInvalid}
        disabled={!canDelete}
        isLoading={isDeleting}
        className='max-w-md'
        title={t('Delete Invalid Redemption Codes?')}
        desc={
          <>
            <Trans
              t={t}
              i18nKey='This will delete all <strong>used</strong>, <strong>disabled</strong>, and <strong>expired</strong> redemption codes.'
              components={{ strong: <strong /> }}
            />
            <br />
            {t('This action cannot be undone.')}
          </>
        }
        confirmText={t('Delete Invalid')}
      />
    </>
  )
}
