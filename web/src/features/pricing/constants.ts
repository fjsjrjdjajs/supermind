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
import type { TFunction } from 'i18next'

import type { TokenUnit } from './types'

// ----------------------------------------------------------------------------
// Pricing Constants
// ----------------------------------------------------------------------------

/** Sort options for pricing models */
export const SORT_OPTIONS = {
  NAME: 'name',
  INPUT_PRICE_LOW: 'input-price-low',
  INPUT_PRICE_HIGH: 'input-price-high',
  OUTPUT_PRICE_LOW: 'output-price-low',
  OUTPUT_PRICE_HIGH: 'output-price-high',
  REQUEST_PRICE_LOW: 'request-price-low',
  REQUEST_PRICE_HIGH: 'request-price-high',
} as const

export type SortOption = (typeof SORT_OPTIONS)[keyof typeof SORT_OPTIONS]

export function getSortLabels(
  t: TFunction,
  compact = false
): Record<SortOption, string> {
  if (compact) {
    return {
      [SORT_OPTIONS.NAME]: t('Name'),
      [SORT_OPTIONS.INPUT_PRICE_LOW]: `${t('Input price')} ↑`,
      [SORT_OPTIONS.INPUT_PRICE_HIGH]: `${t('Input price')} ↓`,
      [SORT_OPTIONS.OUTPUT_PRICE_LOW]: `${t('Output price')} ↑`,
      [SORT_OPTIONS.OUTPUT_PRICE_HIGH]: `${t('Output price')} ↓`,
      [SORT_OPTIONS.REQUEST_PRICE_LOW]: `${t('Price per request')} ↑`,
      [SORT_OPTIONS.REQUEST_PRICE_HIGH]: `${t('Price per request')} ↓`,
    }
  }
  return {
    [SORT_OPTIONS.NAME]: t('Name'),
    [SORT_OPTIONS.INPUT_PRICE_LOW]: t('Input Price: Low to High'),
    [SORT_OPTIONS.INPUT_PRICE_HIGH]: t('Input Price: High to Low'),
    [SORT_OPTIONS.OUTPUT_PRICE_LOW]: t('Output Price: Low to High'),
    [SORT_OPTIONS.OUTPUT_PRICE_HIGH]: t('Output Price: High to Low'),
    [SORT_OPTIONS.REQUEST_PRICE_LOW]: t('Per-request Price: Low to High'),
    [SORT_OPTIONS.REQUEST_PRICE_HIGH]: t('Per-request Price: High to Low'),
  }
}

// The search stays in the fixed page header; its controls scroll with the catalog.
export const CATALOG_CONTROLS_WIDTH =
  'w-[31rem] max-w-full xl:w-[33rem] md:@max-[42rem]/content:w-screen'

/** Filter values */
export const FILTER_ALL = 'all'

/** Quota type options */
export const QUOTA_TYPES = {
  ALL: 'all',
  TOKEN: 'token',
  REQUEST: 'request',
  IMAGE: 'image',
  TASK: 'task',
  MIXED: 'mixed',
  UNSET: 'unset',
  UNKNOWN: 'unknown',
  FREE: 'free',
} as const

export type QuotaTypeOption = (typeof QUOTA_TYPES)[keyof typeof QUOTA_TYPES]

export const QUOTA_TYPE_LABELS = {
  all: 'All Models',
  token: 'Token-based',
  request: 'Per Request',
  image: 'Per image',
  task: 'Task billing',
  mixed: 'Token or per-call pricing',
  unset: 'Unset price',
  unknown: 'Unknown pricing',
  free: 'Free of charge',
} as const satisfies Record<QuotaTypeOption, string>

/** Endpoint type options */
export const ENDPOINT_TYPES = {
  ALL: 'all',
  OPENAI: 'openai',
  OPENAI_RESPONSE: 'openai-response',
  ANTHROPIC: 'anthropic',
  GEMINI: 'gemini',
  JINA_RERANK: 'jina-rerank',
  IMAGE_GENERATION: 'image-generation',
  EMBEDDINGS: 'embeddings',
  OPENAI_VIDEO: 'openai-video',
} as const

export type EndpointTypeOption =
  (typeof ENDPOINT_TYPES)[keyof typeof ENDPOINT_TYPES]

/** Endpoint type labels */
const API_FORMAT_NAMES = new Map([
  [ENDPOINT_TYPES.OPENAI, 'OpenAI Chat Completions'],
  [ENDPOINT_TYPES.OPENAI_RESPONSE, 'OpenAI Responses'],
  [ENDPOINT_TYPES.ANTHROPIC, 'Anthropic Messages'],
  [ENDPOINT_TYPES.GEMINI, 'Gemini'],
  [ENDPOINT_TYPES.JINA_RERANK, 'Rerank'],
  ['openai-response-compact', 'OpenAI Responses Compact'],
  ['openai-alpha-search', 'OpenAI Alpha Search'],
  ['deepseek-tools-search', 'DeepSeek Search'],
  ['deepseek-tools-fetch', 'DeepSeek Fetch'],
])

export function getEndpointTypeLabel(type: string, t: TFunction): string {
  switch (type) {
    case ENDPOINT_TYPES.ALL:
      return t('All formats')
    case ENDPOINT_TYPES.IMAGE_GENERATION:
      return t('Image')
    case ENDPOINT_TYPES.EMBEDDINGS:
      return t('Embeddings')
    case ENDPOINT_TYPES.OPENAI_VIDEO:
      return t('Video')
    default:
      return API_FORMAT_NAMES.get(type) ?? type
  }
}

/** Filter section keys */
export const FILTER_SECTIONS = {
  PRICING_TYPE: 'pricingType',
  ENDPOINT_TYPE: 'endpointType',
  VENDOR: 'vendor',
  GROUP: 'group',
  TAG: 'tag',
} as const

/** Maximum number of tags to display in model row */
export const MAX_TAGS_DISPLAY = 5

/** Maximum number of filter items to display before showing "More..." */
export const MAX_FILTER_ITEMS = 5

/** Sidebar width */
export const SIDEBAR_WIDTH = 'w-64'

/** Excluded groups */
export const EXCLUDED_GROUPS = ['', 'auto']

/** Token unit divisors */
export const TOKEN_UNIT_DIVISORS = {
  M: 1,
  K: 1000,
} as const

/** Default token unit for pricing display */
export const DEFAULT_TOKEN_UNIT: TokenUnit = 'M'

/** View mode options */
export const VIEW_MODES = {
  CARD: 'card',
  TABLE: 'table',
} as const

export type ViewMode = (typeof VIEW_MODES)[keyof typeof VIEW_MODES]

/** Default page size for pricing table */
export const DEFAULT_PRICING_PAGE_SIZE = 20
