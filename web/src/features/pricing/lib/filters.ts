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

import {
  getEndpointTypeLabel,
  SORT_OPTIONS,
  FILTER_ALL,
  QUOTA_TYPES,
  ENDPOINT_TYPES,
  type QuotaTypeOption,
  type SortOption,
} from '../constants'
import type { PricingModel } from '../types'
import {
  readTokenPricingTiers,
  splitBillingExprAndRequestRules,
} from './billing-expr'
import { compileBillingExpression } from './billing-expression/parser'
import { visitExpression } from './billing-expression/types'
import {
  getCardExamplePrice,
  getDynamicPricingSummary,
  hasTaskUsageSchema,
} from './dynamic-price'
import { withBasePricing } from './plugin-pricing'

// ----------------------------------------------------------------------------
// Filter Utilities
// ----------------------------------------------------------------------------

/**
 * Filter models by search query
 */
export function filterBySearch(
  models: PricingModel[],
  query: string,
  t: TFunction
): PricingModel[] {
  if (!query) return models

  const lowerQuery = query.toLowerCase()
  return models.filter(
    (m) =>
      m.model_name?.toLowerCase().includes(lowerQuery) ||
      m.description?.toLowerCase().includes(lowerQuery) ||
      m.tags?.toLowerCase().includes(lowerQuery) ||
      m.vendor_name?.toLowerCase().includes(lowerQuery) ||
      m.supported_endpoint_types?.some(
        (type) =>
          type.toLowerCase().includes(lowerQuery) ||
          getEndpointTypeLabel(type, t).toLowerCase().includes(lowerQuery)
      )
  )
}

/**
 * Filter models by vendor
 */
export function filterByVendor(
  models: PricingModel[],
  vendorIds: readonly number[] | undefined
): PricingModel[] {
  if (!vendorIds) return models
  return models.filter(
    (m) => m.vendor_id !== undefined && vendorIds.includes(m.vendor_id)
  )
}

/**
 * Filter models by group
 */
export function filterByGroup(
  models: PricingModel[],
  group: string
): PricingModel[] {
  if (group === FILTER_ALL) return models
  return models.filter((m) => m.enable_groups?.includes(group))
}

/** Pricing category of the active configuration, shared by filters and counts. */
export function getModelQuotaType(
  listedModel: PricingModel
): Exclude<QuotaTypeOption, 'all'> {
  const model = withBasePricing(listedModel)
  if (hasTaskUsageSchema(model) || model.billing_plugin_variants?.length) {
    return QUOTA_TYPES.TASK
  }
  if (model.billing_mode && model.billing_mode !== 'tiered_expr') {
    return QUOTA_TYPES.UNKNOWN
  }
  if (!model.billing_expr?.trim()) return QUOTA_TYPES.UNSET
  if (!model.billing_mode) return QUOTA_TYPES.UNKNOWN
  const compiled = compileBillingExpression(model.billing_expr)
  if (compiled.status !== 'ready') return QUOTA_TYPES.UNKNOWN

  // Only base rates establish a free price. A selected group or a request
  // rule can discount an otherwise paid model to zero.
  const { billingExpr } = splitBillingExprAndRequestRules(model.billing_expr)
  const tiers = readTokenPricingTiers(billingExpr)
  const allPluginRequestsFree =
    !listedModel.billing_plugin_variants?.length ||
    listedModel.billing_plugin_variants.every((variant) => {
      const price = compileBillingExpression(variant.billing_expr)
      return (
        price.status === 'ready' &&
        price.ast.kind === 'literal' &&
        price.ast.value === 0
      )
    })
  if (
    allPluginRequestsFree &&
    ((compiled.ast.kind === 'literal' && compiled.ast.value === 0) ||
      (tiers.length > 0 &&
        tiers.every((tier) => {
          if (tier.billingUnit === 'request') return tier.fixedPrice === 0
          const rates = Object.values(tier.prices)
          return rates.length > 0 && rates.every((rate) => rate === 0)
        })))
  ) {
    return QUOTA_TYPES.FREE
  }
  if (!compiled.functions.has('fixed')) return QUOTA_TYPES.TOKEN
  if (
    tiers.length > 0 &&
    tiers.every((tier) => tier.billingUnit === 'request' && tier.imageCount)
  ) {
    return QUOTA_TYPES.IMAGE
  }

  let mixed = false
  visitExpression(compiled.ast, (node) => {
    if (node.kind !== 'call' || node.name !== 'tier') return
    const price = node.args[1]
    if (price.kind !== 'call' || price.name !== 'fixed') mixed = true
  })
  return mixed ? QUOTA_TYPES.MIXED : QUOTA_TYPES.REQUEST
}

/**
 * Filter models by quota type
 */
export function filterByQuotaType(
  models: PricingModel[],
  quotaType: string
): PricingModel[] {
  if (quotaType === QUOTA_TYPES.ALL) return models
  return models.filter((model) => getModelQuotaType(model) === quotaType)
}

/**
 * Filter models by endpoint type
 */
export function filterByEndpointType(
  models: PricingModel[],
  endpointType: string
): PricingModel[] {
  if (endpointType === ENDPOINT_TYPES.ALL) return models
  return models.filter((m) =>
    m.supported_endpoint_types?.includes(endpointType)
  )
}

type SortPriceKind = 'input' | 'output' | 'request'

const PRICE_SORTS: Partial<
  Record<SortOption, { kind: SortPriceKind; dir: 1 | -1 }>
> = {
  [SORT_OPTIONS.INPUT_PRICE_LOW]: { kind: 'input', dir: 1 },
  [SORT_OPTIONS.INPUT_PRICE_HIGH]: { kind: 'input', dir: -1 },
  [SORT_OPTIONS.OUTPUT_PRICE_LOW]: { kind: 'output', dir: 1 },
  [SORT_OPTIONS.OUTPUT_PRICE_HIGH]: { kind: 'output', dir: -1 },
  [SORT_OPTIONS.REQUEST_PRICE_LOW]: { kind: 'request', dir: 1 },
  [SORT_OPTIONS.REQUEST_PRICE_HIGH]: { kind: 'request', dir: -1 },
}

/**
 * Base USD price shown on the model card: input/output per 1M tokens, request
 * per call (task models use their first usage example). Undefined when the
 * model has no price of that kind.
 */
function getSortPrice(
  listedModel: PricingModel,
  kind: SortPriceKind
): number | undefined {
  const model = withBasePricing(listedModel)
  if (kind === 'request') {
    const example = getCardExamplePrice(model, { tokenUnit: 'M' })
    if (example) return example.total
  }
  const summary = getDynamicPricingSummary(model, { tokenUnit: 'M' })
  if (!summary) return undefined
  if (kind === 'request') {
    return summary.entries.find((entry) => entry.field === 'fixedPrice')?.value
  }
  const field = kind === 'input' ? 'inputPrice' : 'outputPrice'
  return summary.entries.find(
    (entry) => entry.field === field && entry.unit === 'token'
  )?.value
}

/**
 * Sort models by specified option
 */
export function sortModels(
  models: PricingModel[],
  sortBy: string
): PricingModel[] {
  const sorted = [...models]

  const priceSort = PRICE_SORTS[sortBy as SortOption]
  if (priceSort) {
    // Extracting the price parses the billing expression, so compute once
    const price = new Map(
      sorted.map((m) => [m, getSortPrice(m, priceSort.kind)])
    )
    // Models without this kind of price stay last in both directions
    sorted.sort((a, b) => {
      const priceA = price.get(a)
      const priceB = price.get(b)
      if (priceA === undefined || priceB === undefined) {
        return Number(priceA === undefined) - Number(priceB === undefined)
      }
      return priceSort.dir * (priceA - priceB)
    })
    return sorted
  }

  switch (sortBy) {
    case SORT_OPTIONS.NAME:
      sorted.sort((a, b) =>
        (a.model_name || '').localeCompare(b.model_name || '')
      )
      break
  }

  return sorted
}

/**
 * Apply all filters and sorting to models
 */
export function filterAndSortModels(
  models: PricingModel[],
  filters: {
    search: string
    vendor: readonly number[] | undefined
    group: string
    quotaType: string
    endpointType: string
    tag: string
    sortBy: string
  },
  t: TFunction
): PricingModel[] {
  let result = filterBySearch(models, filters.search, t)
  result = filterByVendor(result, filters.vendor)
  result = filterByGroup(result, filters.group)
  result = filterByQuotaType(result, filters.quotaType)
  result = filterByEndpointType(result, filters.endpointType)
  result = filterByTag(result, filters.tag)
  result = sortModels(result, filters.sortBy)

  return result
}

/**
 * Parse tags from comma-separated string
 */
export function parseTags(tagsString?: string): string[] {
  if (!tagsString) return []
  return tagsString
    .split(/[,;|\s]+/)
    .map((t) => t.trim())
    .filter(Boolean)
}

/**
 * Extract all unique tags from models
 */
export function extractAllTags(models: PricingModel[]): string[] {
  const tagSet = new Set<string>()

  models.forEach((model) => {
    if (model.tags) {
      const tags = parseTags(model.tags)
      tags.forEach((tag) => {
        tagSet.add(tag.toLowerCase())
      })
    }
  })

  return [...tagSet].sort((a, b) => a.localeCompare(b))
}

/**
 * Filter models by tag
 */
export function filterByTag(
  models: PricingModel[],
  tag: string
): PricingModel[] {
  if (tag === FILTER_ALL) return models

  const tagLower = tag.toLowerCase()
  return models.filter((m) => {
    if (!m.tags) return false
    const modelTags = parseTags(m.tags).map((t) => t.toLowerCase())
    return modelTags.includes(tagLower)
  })
}
