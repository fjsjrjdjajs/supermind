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
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Dialog } from '@/components/dialog'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'

type ContentEditorDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  dirty: boolean
  editing: boolean
  formId: string
  title: string
  description: string
  children: ReactNode
}

export function ContentEditorDialog(props: ContentEditorDialogProps) {
  const { t } = useTranslation()
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const changeOpen = (open: boolean) => {
    if (!open && props.dirty) {
      setConfirmDiscard(true)
      return
    }
    props.onOpenChange(open)
  }

  return (
    <>
      <Dialog
        open={props.open}
        onOpenChange={changeOpen}
        title={props.title}
        description={props.description}
        bodyClassName='space-y-4'
        footer={
          <>
            <Button
              type='button'
              variant='outline'
              onClick={() => changeOpen(false)}
            >
              {t('Cancel')}
            </Button>
            <Button type='submit' form={props.formId}>
              {props.editing ? t('Update') : t('Add')}
            </Button>
          </>
        }
      >
        {props.children}
      </Dialog>
      <ConfirmDialog
        open={confirmDiscard}
        onOpenChange={setConfirmDiscard}
        title={t('Discard unsaved changes?')}
        cancelBtnText={t('Stay')}
        desc={t('Your changes have not been saved.')}
        confirmText={t('Discard changes')}
        handleConfirm={() => {
          setConfirmDiscard(false)
          props.onOpenChange(false)
        }}
      />
    </>
  )
}

export function ContentListConflict() {
  const { t } = useTranslation()
  return (
    <Alert tone='warning'>
      <AlertDescription>
        {t(
          'The published list changed. Open the latest version in a new tab, copy your edits there and save.'
        )}{' '}
        <a
          href={window.location.href}
          rel='noopener noreferrer'
          target='_blank'
        >
          {t('Open latest version')}
        </a>
      </AlertDescription>
    </Alert>
  )
}
