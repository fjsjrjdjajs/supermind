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
import i18next from 'i18next'
import { useEffect, useMemo, useRef } from 'react'
import {
  useForm,
  type UseFormProps,
  type FieldValues,
  type FieldNamesMarkedBoolean,
} from 'react-hook-form'
import { toast } from 'sonner'

type SettingsFormOptions<
  T extends FieldValues,
  TOutput extends FieldValues,
> = UseFormProps<T, unknown, TOutput> & {
  onSubmit: (
    data: TOutput,
    changedFields: Record<string, unknown>,
    onSaved: (key: string) => void
  ) => Promise<void>
  compareValues?: (a: unknown, b: unknown, key: string) => boolean
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function sameFormValue(a: unknown, b: unknown): boolean {
  if (a === b) return true
  return (
    a !== null &&
    b !== null &&
    typeof a === 'object' &&
    typeof b === 'object' &&
    JSON.stringify(a) === JSON.stringify(b)
  )
}

function flattenValues<T extends FieldValues>(
  values: T,
  parentKey?: string,
  result: Record<string, unknown> = {}
): Record<string, unknown> {
  if (!isPlainObject(values)) {
    if (typeof parentKey === 'string') {
      result[parentKey] = values
    }
    return result
  }

  Object.entries(values).forEach(([key, value]) => {
    const nextKey = parentKey ? `${parentKey}.${key}` : key

    if (isPlainObject(value)) {
      flattenValues(value as FieldValues, nextKey, result)
      return
    }

    if (Array.isArray(value)) {
      result[nextKey] = value
      return
    }

    result[nextKey] = value
  })

  return result
}

function collectDirtyValues<TFieldValues extends FieldValues>(
  dirtyFields: Partial<FieldNamesMarkedBoolean<TFieldValues>> | boolean,
  values: unknown,
  parentKey?: string,
  result: Record<string, unknown> = {}
) {
  if (dirtyFields === true) {
    if (typeof parentKey === 'string') {
      result[parentKey] = values
    }
    return result
  }

  if (!dirtyFields || typeof dirtyFields !== 'object') {
    return result
  }

  Object.entries(dirtyFields).forEach(([key, value]) => {
    const nextKey = parentKey ? `${parentKey}.${key}` : key
    const source =
      values && (isPlainObject(values) || Array.isArray(values))
        ? (values as Record<string, unknown>)[key]
        : undefined

    if (value === true) {
      result[nextKey] = source
      return
    }

    if (value && typeof value === 'object') {
      collectDirtyValues(
        value as Partial<FieldNamesMarkedBoolean<FieldValues>>,
        source as FieldValues,
        nextKey,
        result
      )
    }
  })

  return result
}

function setDeepValue(
  target: Record<string, unknown>,
  path: string,
  value: unknown
) {
  const segments = path.split('.')
  let current: Record<string, unknown> = target

  segments.forEach((segment, index) => {
    const isLast = index === segments.length - 1
    if (isLast) {
      current[segment] = value
      return
    }

    const next = current[segment]
    if (isPlainObject(next)) {
      current = next as Record<string, unknown>
      return
    }

    current[segment] = {}
    current = current[segment] as Record<string, unknown>
  })
}

function expandDotPaths<T extends FieldValues>(
  values: T | undefined
): T | undefined {
  if (!values || !isPlainObject(values)) {
    return values
  }

  const result: Record<string, unknown> = {}

  Object.entries(values).forEach(([key, value]) => {
    if (key.includes('.')) {
      setDeepValue(result, key, value)
      return
    }

    if (isPlainObject(value)) {
      result[key] = expandDotPaths(value as FieldValues)
      return
    }

    result[key] = value
  })

  return result as T
}

/**
 * Unified hook for system settings forms
 *
 * Key features:
 * - Applies refreshed defaults without discarding unsaved edits
 * - Tracks changed fields to minimize API calls
 * - Provides manual reset functionality
 *
 * @example
 * ```tsx
 * const { form, handleSubmit, handleReset } = useSettingsForm({
 *   resolver: zodResolver(schema),
 *   defaultValues,
 *   onSubmit: (_data, changed) => updateOption.saveOptions(
 *     Object.entries(changed).map(([key, value]) => ({ key, value: String(value) }))
 *   ),
 * })
 * ```
 */
export function useSettingsForm<
  T extends FieldValues,
  TOutput extends FieldValues = T,
>({
  onSubmit,
  compareValues,
  defaultValues,
  ...formOptions
}: SettingsFormOptions<T, TOutput>) {
  const expandedDefaults = useMemo(
    () => expandDotPaths(defaultValues),
    [defaultValues]
  )

  const form = useForm<T, unknown, TOutput>({
    ...formOptions,
    defaultValues: expandedDefaults,
  })

  const saving = useRef(false)
  const defaultValuesRef = useRef((expandedDefaults ?? {}) as T)
  const incoming = useMemo(
    () => flattenValues((expandedDefaults ?? {}) as T),
    [expandedDefaults]
  )
  const baselineRef = useRef(incoming)

  // Incoming props may still contain the old value of a confirmed PUT while
  // a different setting refreshes. Apply only fields that changed in props.
  const lastIncoming = useRef(incoming)

  useEffect(() => {
    if (!expandedDefaults || sameFormValue(incoming, lastIncoming.current)) {
      return
    }

    const saved = { ...incoming }
    for (const [key, value] of Object.entries(incoming)) {
      if (
        Object.hasOwn(lastIncoming.current, key) &&
        sameFormValue(value, lastIncoming.current[key])
      ) {
        saved[key] = baselineRef.current[key]
      }
    }
    lastIncoming.current = incoming
    baselineRef.current = saved
    defaultValuesRef.current = expandDotPaths(saved) as T
    if (!saving.current) {
      form.reset(defaultValuesRef.current, { keepDirtyValues: true })
      // A refetch can acknowledge a local edit. Recompute its dirty flag so a
      // later change from another administrator is accepted as a clean field.
      form.reset(form.getValues(), { keepDefaultValues: true })
    }
  }, [expandedDefaults, form, incoming])

  const compare = compareValues ?? sameFormValue

  const handleSubmit = async (data: TOutput) => {
    if (saving.current) return
    const dirtyValues = collectDirtyValues(form.formState.dirtyFields, data)
    const changedEntries = Object.entries(dirtyValues).filter(
      ([key, value]) => !compare(value, baselineRef.current[key], key)
    )

    if (changedEntries.length === 0) {
      if (Object.keys(dirtyValues).length > 0) {
        form.reset(defaultValuesRef.current)
      }
      toast.info(i18next.t('No changes to save'))
      return
    }

    const changedFields = Object.fromEntries(changedEntries)
    const submitted = flattenValues(form.getValues())
    const before = baselineRef.current
    const confirmed = new Set<string>()
    saving.current = true
    let completed = false
    try {
      await onSubmit(data, changedFields, (key) => confirmed.add(key))
      completed = true
    } finally {
      saving.current = false
      const saved = { ...baselineRef.current }
      for (const [key, value] of changedEntries) {
        if (!completed && !confirmed.has(key)) continue
        if (sameFormValue(saved[key], before[key])) saved[key] = value
      }
      const current = flattenValues(form.getValues())
      baselineRef.current = saved
      defaultValuesRef.current = expandDotPaths(saved) as T
      form.reset(defaultValuesRef.current)

      for (const [key, value] of Object.entries(current)) {
        const edited = !sameFormValue(value, submitted[key])
        const retry =
          !completed && !confirmed.has(key) && Object.hasOwn(changedFields, key)
        if ((!edited && !retry) || sameFormValue(value, saved[key])) continue
        form.setValue(key as never, value as never, { shouldDirty: true })
      }
    }
  }

  const handleReset = () => {
    form.reset(defaultValuesRef.current)
    toast.success(i18next.t('Form reset to saved values'))
  }

  return {
    form,
    // eslint-disable-next-line react-hooks/refs
    handleSubmit: form.handleSubmit(handleSubmit),
    submitValues: handleSubmit,
    handleReset,
    isDirty: form.formState.isDirty,
    isSubmitting: form.formState.isSubmitting,
  }
}
