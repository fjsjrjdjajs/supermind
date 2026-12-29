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

import { DraftDialogDirtyContext } from '@/components/draft-dialog-dirty-context'

import { FormNavigationGuard } from './form-navigation-guard'

export function SettingsDraftGuard({
  dirty,
  children,
}: {
  dirty: boolean
  children: ReactNode
}) {
  const [dialogDirty, setDialogDirty] = useState(false)
  return (
    <DraftDialogDirtyContext.Provider value={setDialogDirty}>
      {children}
      <FormNavigationGuard when={dirty || dialogDirty} />
    </DraftDialogDirtyContext.Provider>
  )
}
