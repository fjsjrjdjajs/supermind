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
import { useContext, useEffect, useState, type ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Dialog } from '@/components/dialog'
import { DraftDialogDirtyContext } from '@/components/draft-dialog-dirty-context'

type DraftDialogProps = Omit<ComponentProps<typeof Dialog>, 'onOpenChange'> & {
  hasChanges?: () => boolean
  dirty?: boolean
  saving?: boolean
  onOpenChange: (open: boolean) => void
}

export function DraftDialog({
  dirty = false,
  hasChanges,
  saving,
  onOpenChange,
  children,
  ...props
}: DraftDialogProps) {
  const { t } = useTranslation()
  const reportDirty = useContext(DraftDialogDirtyContext)
  const open = props.open
  useEffect(() => {
    if (!open || !dirty || !reportDirty) return
    reportDirty(true)
    return () => reportDirty(false)
  }, [open, dirty, reportDirty])
  const [confirmClose, setConfirmClose] = useState(false)
  return (
    <Dialog
      {...props}
      onOpenChange={(open) => {
        if (!open && saving) return
        if (!open && (dirty || hasChanges?.())) setConfirmClose(true)
        else onOpenChange(open)
      }}
    >
      {children}
      <ConfirmDialog
        open={confirmClose && !!props.open}
        onOpenChange={setConfirmClose}
        title={t('Discard unsaved changes?')}
        desc={t('Your changes have not been saved.')}
        confirmText={t('Discard changes')}
        handleConfirm={() => {
          setConfirmClose(false)
          onOpenChange(false)
        }}
      />
    </Dialog>
  )
}
