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

import { textLengthState, trimUnicodeSpace } from '@/lib/text-length'

// ============================================================================
// Model Types
// ============================================================================

/**
 * Bound channel information
 */
export interface BoundChannel {
  name: string
  type: number
}

/**
 * Model entity from API
 */
export type ModelSquareState = 'visible' | 'unavailable' | 'hidden' | 'partial'

export interface Model {
  record_version?: string
  square_state?: ModelSquareState
  has_metadata?: boolean
  configured_channel_count?: number
  // Counts bound_channels, which is left out for admins who may not read channels
  available_channel_count?: number
  id: number
  model_name: string
  description?: string
  icon?: string
  tags?: string
  vendor_id?: number
  vendor_auto?: boolean
  display_vendor?: Pick<Vendor, 'name' | 'icon'>
  endpoints?: string
  supported_endpoints?: string[]
  status: number
  sync_official: number
  created_time: number
  updated_time: number
  name_rule: number
  // Runtime fields
  bound_channels?: BoundChannel[]
  enable_groups?: string[]
  matched_models?: string[]
  matched_count?: number
}

/**
 * Vendor entity from API
 */
export interface Vendor {
  model_count?: number
  version?: string
  id: number
  name: string
  description?: string
  icon?: string
  status: number
  created_time: number
  updated_time: number
}

export interface ModelVendorPreview {
  auto_vendor?: Model['display_vendor']
  inherited_rule?: Pick<
    Model,
    'model_name' | 'name_rule' | 'vendor_id' | 'vendor_auto' | 'status'
  >
  inherited_version: string
}

/**
 * Prefill group entity
 */
export interface PrefillGroup {
  id: number
  name: string
  type: 'model' | 'tag' | 'endpoint'
  items: string | string[]
  description?: string
}

// ============================================================================
// API Request/Response Types
// ============================================================================

/**
 * Get models list parameters
 */
export interface GetModelsParams {
  square_state?: ModelSquareState
  include_channel_models?: boolean
  p?: number
  page_size?: number
  vendor?: string // vendor ID to filter by
  status?: string // filter by status
  sync_official?: string // filter by sync_official status
}

/**
 * Search models parameters
 */
export interface SearchModelsParams {
  square_state?: ModelSquareState
  include_channel_models?: boolean
  keyword?: string
  vendor?: string // vendor ID to filter by
  vendor_mode?: 'auto' | 'none'
  status?: string // filter by status
  sync_official?: string // filter by sync_official status
  p?: number
  page_size?: number
}

/**
 * Get models response
 */
export interface GetModelsResponse {
  success: boolean
  message?: string
  data?: {
    items: Model[]
    total: number
    page: number
    page_size: number
    vendor_counts?: Record<string, number>
  }
}

/**
 * Get model detail response
 */
export interface GetModelResponse {
  success: boolean
  message?: string
  data?: Model
}

/**
 * Get vendors response
 */
export interface GetVendorsResponse {
  success: boolean
  message?: string
  data?: {
    items: Vendor[]
    total: number
    page: number
    page_size: number
  }
}

/**
 * Get vendor response
 */
export interface GetVendorResponse {
  success: boolean
  message?: string
  data?: Vendor
}

/**
 * Sync diff data
 */
export type MetadataSyncField =
  | 'description'
  | 'icon'
  | 'tags'
  | 'vendor'
  | 'endpoints'
  | 'name_rule'
  | 'status'
export type MetadataSyncValues = {
  description: string
  icon: string
  tags: string
  vendor: string
  endpoints: string
  name_rule: number
  status: number
}
export type MetadataSyncCandidate = {
  model_name: string
  kind:
    | 'create'
    | 'update'
    | 'unchanged'
    | 'blocked'
    | 'missing_upstream'
    | 'missing_vendor'
    | 'invalid_inherited_vendor'
  scope: 'site' | 'catalog'
  record_version: string
  fields: Array<{
    field: MetadataSyncField
    local: string | number
    upstream: string | number
  }>
  upstream?: MetadataSyncValues
  vendor_to_create?: string
  local_vendor_auto?: boolean
  upstream_vendor_auto?: boolean
  inherited_rule?: string
}
export type MetadataSyncSource = {
  locale: SyncLocale
  models_url: string
  vendors_url: string
  version: string
}
export type MetadataSyncPreview = {
  source: MetadataSyncSource
  candidates: MetadataSyncCandidate[]
}
export type MetadataSyncSelection = {
  model_name: string
  record_version: string
  create: boolean
  fields: MetadataSyncField[]
}
export type MetadataSyncRequest = {
  locale: SyncLocale
  source_version: string
  selections: MetadataSyncSelection[]
}
export type MetadataSyncResult = {
  created_models: string[]
  updated_models: MetadataSyncSelection[]
  created_vendors: string[]
}
export interface SyncUpstreamResponse {
  success: boolean
  message?: string
  data?: MetadataSyncResult
}
export interface PreviewUpstreamDiffResponse {
  success: boolean
  message?: string
  data?: MetadataSyncPreview
}

/**
 * Missing models response
 */
export interface MissingModelsResponse {
  success: boolean
  message?: string
  data?: string[]
}

/**
 * Prefill groups response
 */
export interface PrefillGroupsResponse {
  success: boolean
  message?: string
  data?: PrefillGroup[]
}

// ============================================================================
// Form Data Types
// ============================================================================

/**
 * Model form schema
 */
export { modelFormSchema, type ModelFormValues } from './lib/model-form'

/**
 * Vendor form schema
 */
export const vendorFormSchema = z.object({
  id: z.number().optional(),
  name: z
    .string()
    .trim()
    .min(1, 'Vendor name is required')
    .max(128, 'Vendor name and icon must not exceed 128 characters.'),
  description: z.string().default(''),
  icon: z
    .string()
    .max(128, 'Vendor name and icon must not exceed 128 characters.')
    .default(''),
  version: z.string().optional(),
})

export type VendorFormValues = z.infer<typeof vendorFormSchema>

// Preserve unchanged fields exactly. Older groups can differ only by a
// leading space, and removing that space is itself an explicit rename.
export function normalizePrefillGroupText(value = '', original?: string) {
  return value === original ? value : trimUnicodeSpace(value.trim())
}

export function getPrefillGroupFormSchema(
  original?: Pick<PrefillGroup, 'name' | 'description'> | null
) {
  return z.object({
    id: z.number().optional(),
    name: z
      .string()
      .transform((value) => normalizePrefillGroupText(value, original?.name))
      .refine((value) => value.length > 0, 'Group name is required')
      .refine(
        (value) =>
          !textLengthState({ value, max: 64, original: original?.name })
            .overLimit,
        'Name must be 64 characters or fewer'
      ),
    description: z
      .string()
      .transform((value) =>
        normalizePrefillGroupText(value, original?.description)
      )
      .refine(
        (value) =>
          !textLengthState({
            value,
            max: 255,
            original: original?.description,
          }).overLimit,
        'Description must be 255 characters or fewer'
      )
      .optional(),
    type: z.enum(['model', 'tag', 'endpoint']),
    items: z.union([z.string(), z.array(z.string())]),
  })
}

export type PrefillGroupFormValues = z.infer<
  ReturnType<typeof getPrefillGroupFormSchema>
>

// ============================================================================
// Utility Types
// ============================================================================

/**
 * Name rule type
 */
export type NameRule = 0 | 1 | 2 | 3 // exact, prefix, contains, suffix

/**
 * Model status type
 */
export type ModelStatus = 0 | 1 // disabled, enabled

/**
 * Sync locale
 */
export type SyncLocale = 'en' | 'ja'

/**
 * Sync upstream source
 */
export type SyncSource = 'official'

// ============================================================================
// Model Tab Types
// ============================================================================

/**
 * Model tab type
 */
export type ModelTabCategory = 'metadata' | 'vendors'
