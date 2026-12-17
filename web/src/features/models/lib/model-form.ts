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
import { z } from 'zod'

import type { Model } from '../types'
import {
  modelVendorChoice,
  parseModelTags as parseTagsFromUtils,
} from './model-utils'

// ============================================================================
// Model Form Schema
// ============================================================================

/**
 * Model form validation schema
 */
export const modelFormSchema = z.object({
  id: z.number().optional(),
  // Matches the server's catalog name rule (trimmed, at most 128 characters).
  model_name: z
    .string()
    .trim()
    .min(1, 'Model name is required')
    .max(128, 'Enter at most 128 characters'),
  description: z.string().default(''),
  // The icon and tags columns hold 128 and 255 characters; the server checks both.
  icon: z
    .string()
    .refine(
      (icon) => [...icon].length <= 128,
      'Icon must be 128 characters or fewer'
    )
    .default(''),
  tags: z
    .array(z.string())
    .refine(
      (tags) => [...formatTagsArray(tags)].length <= 255,
      'Tags must be 255 characters or fewer in total'
    )
    .default([]),
  // Undefined means follow the inherited choice until the admin overrides it.
  vendor: z
    .union([z.literal('auto'), z.number().int().nonnegative()])
    .optional(),
  endpoints: z.string().default(''),
  name_rule: z.number().min(0).max(3).default(0),
  status: z.boolean().optional(),
  sync_official: z.boolean().default(true),
  enable_groups: z.array(z.string()).default([]),
})

export type ModelFormValues = z.infer<typeof modelFormSchema>

export const MODEL_FORM_DEFAULT_VALUES: ModelFormValues = {
  model_name: '',
  description: '',
  icon: '',
  tags: [],
  vendor: undefined,
  endpoints: '',
  name_rule: 0,
  status: undefined,
  sync_official: true,
  enable_groups: [],
}

// ============================================================================
// Vendor Form Schema
// ============================================================================

/**
 * Vendor form validation schema
 */
export const vendorFormSchema = z.object({
  id: z.number().optional(),
  // The server trims the name and allows 128 characters in the name and the icon.
  name: z
    .string()
    .trim()
    .min(1, 'Vendor name is required')
    .refine((name) => [...name].length <= 128, 'Enter at most 128 characters'),
  description: z.string().default(''),
  icon: z
    .string()
    .refine(
      (icon) => [...icon].length <= 128,
      'Icon must be 128 characters or fewer'
    )
    .default(''),
  status: z.number().default(1),
})

export type VendorFormValues = z.infer<typeof vendorFormSchema>

// ============================================================================
// Form Data Transformation
// ============================================================================

/**
 * Transform model to form default values
 */
export function transformModelToFormDefaults(model: Model): ModelFormValues {
  return {
    id: model.id,
    model_name: model.model_name,
    description: model.description || '',
    icon: model.icon || '',
    tags: parseTagsFromUtils(model.tags),
    vendor: modelVendorChoice(model),
    endpoints: model.endpoints || '',
    name_rule: model.name_rule || 0,
    status: model.status === 1,
    sync_official: model.sync_official === 1,
    enable_groups: model.enable_groups || [],
  }
}

/**
 * Transform form data to model create/update payload
 */
export function transformFormDataToModelPayload(
  formData: ModelFormValues
): Partial<Model> {
  return {
    id: formData.id,
    model_name: formData.model_name,
    description: formData.description || '',
    icon: formData.icon || '',
    tags: formatTagsArray(formData.tags),
    vendor_id: typeof formData.vendor === 'number' ? formData.vendor : 0,
    vendor_auto: (formData.vendor ?? 'auto') === 'auto',
    endpoints: formData.endpoints || '',
    name_rule: formData.name_rule,
    status: formData.status === false ? 0 : 1,
    sync_official: formData.sync_official ? 1 : 0,
    enable_groups: formData.enable_groups,
  }
}

// ============================================================================
// Parsing and Formatting Helpers
// ============================================================================

/**
 * Format tags array to string
 */
export function formatTagsArray(tags: string[]): string {
  return tags.filter(Boolean).join(',')
}

/**
 * Validate JSON string
 */
export function validateJSON(value: string): boolean {
  if (!value || value.trim() === '') return true

  try {
    JSON.parse(value)
    return true
  } catch {
    return false
  }
}

/**
 * Validate endpoints JSON
 */
export function validateEndpoints(endpoints: string): boolean {
  return validateJSON(endpoints)
}
