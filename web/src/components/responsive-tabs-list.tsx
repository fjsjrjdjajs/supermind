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
  type ReactNode,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useIsMobile } from '@/hooks/use-mobile'
import { cn } from '@/lib/utils'

type ResponsiveTabsListProps<T extends string> = {
  label: string
  value: T
  onValueChange: (value: T) => void
  options: readonly { value: T; label: string; content?: ReactNode }[]
  variant?: 'default' | 'line'
  listClassName?: string
  tabClassName?: string
  children?: ReactNode
}

export function ResponsiveTabsList<T extends string>(
  props: ResponsiveTabsListProps<T>
) {
  const mobile = useIsMobile()
  const [overflow, setOverflow] = useState(false)
  const narrow = mobile || overflow
  const tabs = useRef<HTMLDivElement>(null)
  const picker = useRef<HTMLButtonElement>(null)
  const restoreTab = useRef(false)
  const [restorePicker, setRestorePicker] = useState(false)
  const setPicker = useCallback((button: HTMLButtonElement | null) => {
    if (!button) {
      restoreTab.current =
        picker.current === document.activeElement ||
        picker.current?.getAttribute('aria-expanded') === 'true'
    }
    picker.current = button
  }, [])

  // The sidebar and drawers can leave much less room than the viewport.
  // Measure the actual strip, including localized labels and dynamic badges.
  useLayoutEffect(() => {
    const frame = tabs.current
    const strip = frame?.querySelector<HTMLElement>('[role="tablist"]')
    if (!frame || !strip) return
    const measure = () => {
      if (!frame.clientWidth) return
      setOverflow(
        Math.max(frame.scrollWidth, strip.scrollWidth) > frame.clientWidth + 1
      )
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(frame)
    observer.observe(strip)
    return () => observer.disconnect()
  }, [props.options])

  // Follow the control across a breakpoint. Leave focus in the panel when
  // the user is editing a field there.
  useLayoutEffect(() => {
    if (narrow && tabs.current?.contains(document.activeElement)) {
      picker.current?.focus({ preventScroll: true })
    } else if (!narrow && restoreTab.current) {
      tabs.current
        ?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
        ?.focus({ preventScroll: true })
    }
    restoreTab.current = false
  }, [narrow])
  return (
    <div className='relative min-w-0 shrink-0'>
      {narrow && (
        <Select<T>
          items={props.options}
          value={props.value}
          onOpenChange={(open, { reason }) => {
            setRestorePicker(
              !open && (reason === 'item-press' || reason === 'escape-key')
            )
          }}
          onValueChange={(value) => {
            if (value !== null) props.onValueChange(value)
          }}
        >
          <SelectTrigger
            ref={setPicker}
            aria-label={props.label}
            className='min-h-9 w-full shrink-0 py-1 whitespace-normal data-[size=default]:h-auto'
          >
            <SelectValue className='wrap-anywhere'>
              {
                props.options.find((option) => option.value === props.value)
                  ?.content
              }
            </SelectValue>
          </SelectTrigger>
          <SelectContent
            // Use the default restoration only on a deliberate close. It
            // respects focus moved to another field during the exit animation.
            finalFocus={restorePicker}
          >
            {props.options.map((option) => (
              <SelectItem
                key={option.value}
                value={option.value}
                label={option.label}
              >
                {option.content ?? option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {/* Keep the strip measurable and the panel labels mounted. Only the
          visible control participates in keyboard and pointer navigation. */}
      <div
        ref={tabs}
        inert={narrow}
        aria-hidden={narrow || undefined}
        className={cn(
          'max-w-full min-w-0 overflow-x-auto',
          narrow && 'invisible absolute inset-x-0 top-0 h-0 overflow-hidden'
        )}
      >
        {props.children ?? (
          <TabsList
            variant={props.variant}
            aria-label={props.label}
            className={props.listClassName}
          >
            {props.options.map((option) => (
              <TabsTrigger
                key={option.value}
                value={option.value}
                className={props.tabClassName}
              >
                {option.content ?? option.label}
              </TabsTrigger>
            ))}
          </TabsList>
        )}
      </div>
    </div>
  )
}
