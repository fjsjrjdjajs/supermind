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
  useRouter,
  type HistoryLocation,
  type RouterHistory,
} from '@tanstack/react-router'
import { useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'

// A replay can reach more than one dirty form. Carry only the decisions made
// for this traversal, then forget them when history commits or rejects it.
const confirmedTraversals = new WeakMap<
  RouterHistory,
  {
    from: string
    to: string
    guards: Set<symbol>
    location?: HistoryLocation
  }
>()

type FormNavigationGuardProps = {
  when: boolean
  title?: string
  message?: string
}

/**
 * Form navigation guard with custom dialog
 *
 * Prevents navigation when form has unsaved changes.
 * Uses project's native ConfirmDialog instead of browser's window.confirm()
 *
 * @param when - Whether to block navigation (typically form.formState.isDirty)
 * @param title - Dialog title
 * @param message - Dialog message
 *
 * @example
 * ```tsx
 * <FormNavigationGuard when={form.formState.isDirty} />
 * ```
 */
export function FormNavigationGuard({
  when,
  title,
  message,
}: FormNavigationGuardProps) {
  const { t } = useTranslation()
  const resolvedTitle = title ?? t('Unsaved changes')
  const resolvedMessage =
    message ?? t('You have unsaved changes. Are you sure you want to leave?')
  const { history } = useRouter()
  const dirty = useRef(when)
  const pending = useRef<((block: boolean) => void) | null>(null)
  const [showDialog, setShowDialog] = useState(false)

  useLayoutEffect(() => {
    dirty.current = when
    if (!when) pending.current?.(false)
  }, [when])

  useLayoutEffect(() => {
    let active = true
    const guard = Symbol()
    const unsubscribe = history.subscribe(() =>
      confirmedTraversals.delete(history)
    )
    let resumeAfterRestore: (() => void) | undefined
    const unregister = history.block({
      enableBeforeUnload: () => active && dirty.current,
      blockerFn: ({ action, currentLocation, nextLocation }) => {
        if (!active) return false
        const pop = action !== 'PUSH' && action !== 'REPLACE'
        const from =
          currentLocation.state.__TSR_key ?? currentLocation.state.key
        const to = nextLocation.state.__TSR_key ?? nextLocation.state.key
        const replay = confirmedTraversals.get(history)
        if (replay && !replay.location) replay.location = nextLocation
        const confirmed =
          pop &&
          replay?.location === nextLocation &&
          replay.from === from &&
          replay.to === to
            ? replay.guards
            : undefined
        if (!dirty.current || confirmed?.has(guard)) return false
        if (pending.current) return true
        setShowDialog(true)

        if (pop && from && to) {
          // A POP has already moved the browser. Reject it now so further Back
          // presses start from the displayed page. Replay only the chosen entry.
          const delta =
            nextLocation.state.__TSR_index - currentLocation.state.__TSR_index
          pending.current = (block) => {
            pending.current = null
            setShowDialog(false)
            if (block) return
            const resume = () => {
              const state = window.history.state
              if ((state?.__TSR_key ?? state?.key) !== from) return
              window.removeEventListener('popstate', resume)
              resumeAfterRestore = undefined
              confirmedTraversals.set(history, {
                from,
                to,
                guards: new Set(confirmed).add(guard),
              })
              history.go(delta)
            }
            // Saving can clear the draft before history finishes its rollback.
            resumeAfterRestore = resume
            window.addEventListener('popstate', resume)
            resume()
          }
          return true
        }

        return new Promise<boolean>((resolve) => {
          pending.current = (block) => {
            pending.current = null
            setShowDialog(false)
            resolve(block)
          }
        })
      },
    })
    return () => {
      active = false
      unregister()
      unsubscribe()
      if (resumeAfterRestore) {
        window.removeEventListener('popstate', resumeAfterRestore)
      }
      pending.current?.(true)
    }
  }, [history])

  return (
    <ConfirmDialog
      open={when && showDialog}
      onOpenChange={(open) => {
        if (!open && when) pending.current?.(true)
      }}
      title={resolvedTitle}
      desc={resolvedMessage}
      confirmText={t('Leave')}
      cancelBtnText={t('Stay')}
      destructive
      handleConfirm={() => pending.current?.(false)}
    />
  )
}
