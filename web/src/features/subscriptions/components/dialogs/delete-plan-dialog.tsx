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
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { isAxiosError } from 'axios'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { subscriptionPlansQueryOptions } from '@/features/wallet/lib/queries'
import {
  getServerErrorMessage,
  requireServerSuccess,
} from '@/lib/server-error-message'

import { deletePlan } from '../../api'
import type { PlanRecord } from '../../types'

function planChanged(error: unknown) {
  if (!isAxiosError(error)) return false
  const status = error.response?.status
  return status === 404 || status === 409
}

export function DeletePlanDialog({
  plan,
  onClose,
}: {
  plan: PlanRecord['plan']
  onClose: () => void
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const mutation = useMutation({
    mutationFn: async () => requireServerSuccess(await deletePlan(plan.id)),
    meta: { errorToast: false },
    onError: (error) => {
      if (planChanged(error)) {
        void client.invalidateQueries({
          queryKey: ['admin-subscription-plans'],
        })
      }
    },
    onSuccess: async () => {
      const catalog = { queryKey: subscriptionPlansQueryOptions.queryKey }
      await client.cancelQueries(catalog)
      client.setQueryData(catalog.queryKey, (plans) =>
        plans?.filter((item) => item.plan.id !== plan.id)
      )
      void client.invalidateQueries({ queryKey: ['admin-subscription-plans'] })
      void client.invalidateQueries(catalog)
      void client.invalidateQueries({
        queryKey: ['usage-log-billing-source', true],
      })
      toast.success(t('Plan deleted'))
      onClose()
    },
  })

  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (!open && !mutation.isPending) onClose()
      }}
      title={t('Delete plan')}
      desc={
        <>
          {t(
            '“{{title}}” will be removed from all lists. Order history will be preserved.',
            {
              title: plan.title || `#${plan.id}`,
            }
          )}
          {mutation.isError && (
            <p role='alert' className='text-destructive mt-3'>
              {getServerErrorMessage(mutation.error, t('Operation failed'))}
            </p>
          )}
        </>
      }
      confirmText={t('Delete')}
      destructive
      disabled={planChanged(mutation.error)}
      isLoading={mutation.isPending}
      handleConfirm={() => mutation.mutate()}
    />
  )
}
