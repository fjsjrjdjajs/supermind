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
import { useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'

import { ignoreHandledServerError } from '@/lib/handle-server-error'

import type { useUpdateOption } from '../hooks/use-update-option'
import type { ContentSettings } from '../types'

type ListKey = {
  [K in keyof ContentSettings]: ContentSettings[K] extends string ? K : never
}[keyof ContentSettings]

export function useContentList<T extends { id: string | number }>(
  data: string,
  key: ListKey,
  updateOption: ReturnType<typeof useUpdateOption>,
  successMessage: string,
  missingId?: (item: Record<string, unknown>, index: number) => T['id']
) {
  const saved = useMemo<T[]>(() => {
    try {
      const parsed = JSON.parse(data || '[]')
      if (!Array.isArray(parsed)) return []
      // Imported rows may share an ID. Reserve explicit IDs first so a
      // fallback can't take a later row's key (React stringifies keys).
      const reserved = new Set(parsed.map((item) => String(item.id)))
      const seen = new Set<string>()
      return parsed.map((item, index) => {
        const key = String(item.id)
        if (item.id != null && !seen.has(key)) {
          seen.add(key)
          return item
        }

        let id: string | number
        do {
          id = missingId?.(item, index) ?? index + 1
          index++
        } while (reserved.has(String(id)))
        reserved.add(String(id))
        return { ...item, id }
      })
    } catch {
      return []
    }
  }, [data, missingId])
  const [draft, setDraft] = useState<T[] | null>(null)
  const saving = useRef(false)
  const items = draft ?? saved
  const itemIds = useMemo(() => new Set(items.map((item) => item.id)), [items])
  const [selectedIds, setSelectedIds] = useState<Set<T['id']>>(() => new Set())

  // Forget removed IDs before a later addition can reuse them.
  const remaining = [...selectedIds].filter((id) => itemIds.has(id))
  if (remaining.length !== selectedIds.size) {
    setSelectedIds(new Set(remaining))
  }

  function toggleSelectAll(checked: boolean) {
    setSelectedIds(checked ? itemIds : new Set())
  }

  function toggleSelectOne(id: T['id'], checked: boolean) {
    setSelectedIds((previous) => {
      const next = new Set(previous)
      if (checked) next.add(id)
      else next.delete(id)
      return next
    })
  }

  async function save() {
    if (!draft || saving.current) return
    saving.current = true
    try {
      await updateOption.mutateAsync({ key, value: JSON.stringify(draft) })
      // A newer edit made while the request was in flight is still unsaved.
      setDraft((current) => (current === draft ? null : current))
      toast.success(successMessage)
    } finally {
      saving.current = false
    }
  }

  return {
    items,
    selectedIds,
    allSelected: itemIds.size > 0 && selectedIds.size === itemIds.size,
    toggleSelectAll,
    toggleSelectOne,
    setDraft,
    hasChanges: draft !== null,
    save: () => ignoreHandledServerError(save()),
  }
}
