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
import { dataScheme as vchartDefaultDataScheme } from '@visactor/vchart/esm/theme/color-scheme/builtin/default'

import type {
  DashboardFlowGraph,
  DashboardFlowLink,
  DashboardFlowNode,
  DashboardFlowRoute,
  FlowBuildOptions,
  FlowFilterOptions,
  FlowLinkSelection,
  FlowMetric,
  FlowNodeFilter,
  FlowNodeKind,
  FlowOverflowMode,
  FlowQuotaDataItem,
  FlowRole,
  FlowSummary,
  ProcessedFlowData,
} from '@/features/dashboard/types'
import { formatNumber } from '@/lib/format'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type VChartSpec = Record<string, any>

type FlowMetrics = {
  quota: number
  tokens: number
  requests: number
}

type FlowSankeyLabels = {
  locale?: Intl.LocalesArgument
  quota: string
  tokens: string
  requests: string
  share: string
}

type FlowPathNode = {
  id: string
  label: string
  kind: FlowNodeKind
}

type PreparedFlowPath = {
  path: FlowPathNode[]
  metrics: FlowMetrics
}

type FlowNodeRank = {
  node: FlowPathNode
  value: number
}

type FlowPathContext = Pick<
  FlowBuildOptions,
  'deletedTokenLabel' | 'missingLabels' | 'groupLabel'
>

type FlowGraphOptions = {
  topNodeLimit?: number
  overflowMode?: FlowOverflowMode
  otherNodeLabel?: (kind: FlowNodeKind) => string
  activeNode?: FlowNodeFilter
  activeLink?: FlowLinkSelection
  routeNodeId?: string
  maskSensitive?: boolean
}

type FlowHighlightSets = {
  nodes: Set<string>
  links: Set<string>
}

const EMPTY_FLOW_PATH_CONTEXT: FlowPathContext = {}

const DEFAULT_FLOW_ROLE: FlowRole = 'user'

const DEFAULT_FLOW_OVERFLOW_MODE: FlowOverflowMode = 'aggregate'

const DEFAULT_FLOW_SANKEY_LABELS: FlowSankeyLabels = {
  quota: 'Spend',
  tokens: 'Tokens',
  requests: 'Requests',
  share: 'Share',
}

const DEFAULT_FLOW_CHART_COLOR = '#1664FF'

// Fallbacks when the caller does not pass the theme's colors.
const DEFAULT_FLOW_LABEL_COLOR = '#475569'
const DEFAULT_FLOW_ACTIVE_STROKE = 'rgba(15, 23, 42, 0.7)'
const DEFAULT_FLOW_NODE_STROKE = 'rgba(148, 163, 184, 0.45)'

const FLOW_NODE_KINDS: readonly FlowNodeKind[] = [
  'user',
  'node',
  'token',
  'group',
  'model',
  'channel',
]
const FLOW_NODE_KIND_SET = new Set<FlowNodeKind>(FLOW_NODE_KINDS)

const OTHER_FLOW_NODE_IDS: Record<FlowNodeKind, string> = {
  user: 'user:__other__',
  node: 'node:__other__',
  token: 'token:__other__',
  group: 'group:__other__',
  model: 'model:__other__',
  channel: 'channel:__other__',
}

const DEFAULT_OTHER_FLOW_NODE_LABELS: Record<FlowNodeKind, string> = {
  user: 'Other users',
  node: 'Other nodes',
  token: 'Other API keys',
  group: 'Other groups',
  model: 'Other models',
  channel: 'Other channels',
}

// Kinds whose labels can leak identity (people, keys, infra, business setup).
// Model names are public, so they stay visible even when masking is on.
const SENSITIVE_FLOW_KINDS = new Set<FlowNodeKind>([
  'user',
  'node',
  'token',
  'group',
  'channel',
])

const OTHER_FLOW_NODE_ID_SET = new Set<string>(
  Object.values(OTHER_FLOW_NODE_IDS)
)

function numberValue(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

function isFlowNodeKind(value: unknown): value is FlowNodeKind {
  return (
    typeof value === 'string' && FLOW_NODE_KIND_SET.has(value as FlowNodeKind)
  )
}

function rowMetrics(row: FlowQuotaDataItem): FlowMetrics {
  return {
    quota: numberValue(row.quota),
    tokens: numberValue(row.token_used),
    requests: numberValue(row.count),
  }
}

function metricValue(metrics: FlowMetrics, metric: FlowMetric): number {
  if (metric === 'requests') return metrics.requests
  if (metric === 'tokens') return metrics.tokens
  return metrics.quota
}

// Keep literal names distinct from missing data, numeric IDs and Other buckets.
function flowNodeId(kind: FlowNodeKind, name?: string, id?: number): string {
  if (id !== undefined && id > 0) return `${kind}:${id}`
  if (!name) return `${kind}#missing`
  if (id !== undefined || name === '__other__') return `${kind}#name:${name}`
  return `${kind}:${name}`
}

function userNode(
  row: FlowQuotaDataItem,
  ctx: FlowPathContext = EMPTY_FLOW_PATH_CONTEXT
): FlowPathNode {
  const userID = numberValue(row.user_id)
  return {
    id: flowNodeId('user', row.username, userID),
    label:
      row.username ||
      (userID > 0
        ? `user-${userID}`
        : (ctx.missingLabels?.user ?? 'Unknown user')),
    kind: 'user',
  }
}

function nodeNameNode(
  row: FlowQuotaDataItem,
  ctx: FlowPathContext
): FlowPathNode {
  return {
    id: flowNodeId('node', row.node_name),
    label: row.node_name || ctx.missingLabels?.node || 'default-node',
    kind: 'node',
  }
}

function tokenNode(row: FlowQuotaDataItem, ctx: FlowPathContext): FlowPathNode {
  const tokenID = numberValue(row.token_id)
  const name = row.token_name?.trim() ? row.token_name : undefined
  return {
    id: flowNodeId('token', name, tokenID),
    label: name || unnamedKeyLabel(tokenID, ctx),
    kind: 'token',
  }
}

function unnamedKeyLabel(tokenID: number, ctx: FlowPathContext): string {
  if (tokenID <= 0) return ctx.missingLabels?.token ?? 'API key not recorded'
  return ctx.deletedTokenLabel?.(tokenID) ?? `token-${tokenID}`
}

function groupNode(row: FlowQuotaDataItem, ctx: FlowPathContext): FlowPathNode {
  return {
    id: flowNodeId('group', row.use_group),
    label: row.use_group
      ? (ctx.groupLabel?.(row.use_group) ?? row.use_group)
      : (ctx.missingLabels?.group ?? 'unknown'),
    kind: 'group',
  }
}

function modelNode(row: FlowQuotaDataItem, ctx: FlowPathContext): FlowPathNode {
  return {
    id: flowNodeId('model', row.model_name),
    label: row.model_name || ctx.missingLabels?.model || 'Unknown model',
    kind: 'model',
  }
}

function channelNode(
  row: FlowQuotaDataItem,
  ctx: FlowPathContext
): FlowPathNode {
  const channelID = numberValue(row.channel_id)
  return {
    id: flowNodeId('channel', row.channel_name, channelID),
    label:
      row.channel_name ||
      (channelID > 0
        ? `channel-${channelID}`
        : (ctx.missingLabels?.channel ?? 'Unknown channel')),
    kind: 'channel',
  }
}

const NODE_BUILDERS: Record<
  FlowNodeKind,
  (row: FlowQuotaDataItem, ctx: FlowPathContext) => FlowPathNode
> = {
  user: userNode,
  node: nodeNameNode,
  token: tokenNode,
  group: groupNode,
  model: modelNode,
  channel: channelNode,
}

const ROLE_FLOW_STAGES: Record<FlowRole, FlowNodeKind[]> = {
  root: ['user', 'node', 'token', 'group', 'model', 'channel'],
  admin: ['user', 'group', 'model', 'channel'],
  user: ['token', 'group', 'model'],
}

// A Sankey needs at least two columns to draw any link, so hiding stages can
// never collapse the path below this many columns.
const MIN_FLOW_STAGES = 2

export function getFlowStages(
  role: FlowRole,
  rows?: FlowQuotaDataItem[],
  options: {
    selectedUsers?: string[]
    selectedNodes?: readonly FlowNodeFilter[]
    visibleStages?: FlowNodeKind[]
  } = {}
): FlowNodeKind[] {
  const stages = ROLE_FLOW_STAGES[role] ?? ROLE_FLOW_STAGES.user
  if (!rows || !stages.includes('token')) return stages
  const filters = normalizeSelectedNodeFilters(
    options.selectedNodes,
    resolveVisibleStages(stages, options.visibleStages)
  )
  if (filters.has('token')) return stages
  const hasKey = filterRows(rows, {
    selectedUsers: options.selectedUsers,
  }).some((row) => {
    if (numberValue(row.token_id) <= 0 && !row.token_name?.trim()) return false
    if (!filters.size) return true
    return pathMatchesNodeFilters(flowPathForStages(row, stages), filters)
  })
  return hasKey ? stages : stages.filter((stage) => stage !== 'token')
}

export function resolveVisibleStages(
  stages: FlowNodeKind[],
  visibleStages?: FlowNodeKind[]
): FlowNodeKind[] {
  if (!visibleStages) return stages
  const visible = new Set(visibleStages)
  const filtered = stages.filter((stage) => visible.has(stage))
  if (filtered.length >= MIN_FLOW_STAGES) return filtered
  if (visible.has('token') && !stages.includes('token')) {
    const restored = new Set(filtered)
    for (const stage of stages) {
      restored.add(stage)
      if (restored.size >= MIN_FLOW_STAGES) break
    }
    return stages.filter((stage) => restored.has(stage))
  }
  return stages
}

function flowPathForStages(
  row: FlowQuotaDataItem,
  stages: FlowNodeKind[],
  ctx: FlowPathContext = EMPTY_FLOW_PATH_CONTEXT
): FlowPathNode[] {
  return stages.map((stage) => NODE_BUILDERS[stage](row, ctx))
}

// The chart library's own scheme, for callers that pass no theme palette.
function defaultFlowColors(domainLength: number): string[] {
  const scheme =
    vchartDefaultDataScheme.find(
      (item) => !item.maxDomainLength || domainLength <= item.maxDomainLength
    ) ?? vchartDefaultDataScheme.at(-1)

  return (scheme?.scheme ?? []).filter(
    (color): color is string => typeof color === 'string'
  )
}

function colorAt(index: number, palette?: readonly string[]): string {
  const colors =
    palette && palette.length > 0 ? palette : defaultFlowColors(index + 1)
  if (colors.length === 0) return DEFAULT_FLOW_CHART_COLOR
  return colors[index % colors.length] ?? DEFAULT_FLOW_CHART_COLOR
}

function colorPalette(
  colorCount: number,
  palette?: readonly string[]
): readonly string[] {
  if (palette && palette.length > 0) return palette
  const colors = defaultFlowColors(colorCount)
  return colors.length > 0 ? colors : [DEFAULT_FLOW_CHART_COLOR]
}

function alphaColor(
  color: string,
  alpha: number
): { color: string; alpha: number } {
  const normalized = color.trim()
  const hex = normalized.startsWith('#') ? normalized.slice(1) : normalized
  if (!/^[0-9a-f]{6}$/i.test(hex)) {
    return { color: normalized, alpha }
  }

  const value = Number.parseInt(hex, 16)
  const red = (value >> 16) & 255
  const green = (value >> 8) & 255
  const blue = value & 255
  return {
    color: `rgba(${red}, ${green}, ${blue}, ${alpha.toFixed(2)})`,
    alpha: 1,
  }
}

function stableColorMap(
  keys: string[],
  palette?: readonly string[]
): Map<string, string> {
  const map = new Map<string, string>()
  const uniqueKeys = [...new Set(keys)]
  const colors = colorPalette(uniqueKeys.length, palette)
  uniqueKeys.forEach((key, index) => {
    map.set(key, colorAt(index, colors))
  })
  return map
}

function filterRows(
  rows: FlowQuotaDataItem[],
  options: FlowBuildOptions = {}
): FlowQuotaDataItem[] {
  const selectedUsers = new Set(options.selectedUsers ?? [])
  if (selectedUsers.size === 0) return rows
  return rows.filter((row) => selectedUsers.has(userNode(row).id))
}

function nodeFilterKey(filter: FlowNodeFilter): string {
  return `${filter.kind}\u0000${filter.id}`
}

function normalizeSelectedNodeFilters(
  selectedNodes: readonly FlowNodeFilter[] | undefined,
  stages: readonly FlowNodeKind[]
): Map<FlowNodeKind, Set<string>> {
  const visibleKinds = new Set(stages)
  const filters = new Map<FlowNodeKind, Set<string>>()

  for (const filter of selectedNodes ?? []) {
    if (!visibleKinds.has(filter.kind)) continue
    const selected = filters.get(filter.kind) ?? new Set<string>()
    selected.add(filter.id)
    filters.set(filter.kind, selected)
  }

  return filters
}

function pathMatchesNodeFilters(
  path: FlowPathNode[],
  filters: Map<FlowNodeKind, Set<string>>
): boolean {
  if (filters.size === 0) return true

  const pathNodesByKind = new Map<FlowNodeKind, Set<string>>()
  for (const node of path) {
    const ids = pathNodesByKind.get(node.kind) ?? new Set<string>()
    ids.add(node.id)
    pathNodesByKind.set(node.kind, ids)
  }

  for (const [kind, selectedIds] of filters) {
    const pathIds = pathNodesByKind.get(kind)
    if (!pathIds) return false

    let hasSelectedNode = false
    for (const id of selectedIds) {
      if (pathIds.has(id)) {
        hasSelectedNode = true
        break
      }
    }
    if (!hasSelectedNode) return false
  }

  return true
}

function filterRowsByNodes(
  rows: FlowQuotaDataItem[],
  selectedNodes: readonly FlowNodeFilter[] | undefined,
  stages: FlowNodeKind[],
  ctx: FlowPathContext
): FlowQuotaDataItem[] {
  const filters = normalizeSelectedNodeFilters(selectedNodes, stages)
  if (filters.size === 0) return rows

  return rows.filter((row) =>
    pathMatchesNodeFilters(flowPathForStages(row, stages, ctx), filters)
  )
}

function selectedNodeFiltersExceptKind(
  selectedNodes: readonly FlowNodeFilter[] | undefined,
  kind: FlowNodeKind
): FlowNodeFilter[] | undefined {
  const filtered = (selectedNodes ?? []).filter(
    (filter) => filter.kind !== kind
  )
  return filtered.length > 0 ? filtered : undefined
}

function addNode(
  map: Map<string, DashboardFlowNode>,
  pathNode: FlowPathNode,
  metrics: FlowMetrics,
  metric: FlowMetric,
  color: string,
  colorKey: string
): void {
  const previous = map.get(pathNode.id) ?? {
    id: pathNode.id,
    label: pathNode.label,
    kind: pathNode.kind,
    share: 0,
    value: 0,
    requests: 0,
    quota: 0,
    tokens: 0,
    color,
    colorKey,
  }
  previous.value += metricValue(metrics, metric)
  previous.requests += metrics.requests
  previous.quota += metrics.quota
  previous.tokens += metrics.tokens
  map.set(pathNode.id, previous)
}

function addLink(
  map: Map<string, DashboardFlowLink>,
  source: FlowPathNode,
  target: FlowPathNode,
  metrics: FlowMetrics,
  metric: FlowMetric,
  color: string,
  colorKey: string
): void {
  const key = `${source.id}\u0000${target.id}`
  const previous = map.get(key) ?? {
    source: source.id,
    target: target.id,
    value: 0,
    requests: 0,
    quota: 0,
    tokens: 0,
    sourceLabel: source.label,
    targetLabel: target.label,
    color,
    linkColor: color,
    linkAlpha: 1,
    hoverColor: color,
    colorKey,
    share: 0,
  }
  previous.value += metricValue(metrics, metric)
  previous.requests += metrics.requests
  previous.quota += metrics.quota
  previous.tokens += metrics.tokens
  map.set(key, previous)
}

function assignLinkDisplayColors(links: DashboardFlowLink[]): void {
  const linksBySource = new Map<string, DashboardFlowLink[]>()
  for (const link of links) {
    const sourceLinks = linksBySource.get(link.source) ?? []
    sourceLinks.push(link)
    linksBySource.set(link.source, sourceLinks)
  }

  for (const sourceLinks of linksBySource.values()) {
    const sortedLinks = [...sourceLinks].sort(
      (a, b) =>
        b.value - a.value || linkStableKey(a).localeCompare(linkStableKey(b))
    )
    const denominator = Math.max(sortedLinks.length - 1, 1)
    sortedLinks.forEach((link, index) => {
      const alpha =
        sortedLinks.length === 1 ? 0.34 : 0.24 + (index / denominator) * 0.2
      const displayColor = alphaColor(link.color, alpha)
      link.linkColor = displayColor.color
      link.linkAlpha = displayColor.alpha
      link.hoverColor = link.color
    })
  }
}

function byValueThenLabel<T extends { value: number; label: string }>(
  a: T,
  b: T
): number {
  return b.value - a.value || a.label.localeCompare(b.label)
}

function linkStableKey(link: Pick<DashboardFlowLink, 'source' | 'target'>) {
  return `${link.source}\u0000${link.target}`
}

function pathLinkKey(source: FlowPathNode, target: FlowPathNode): string {
  return `${source.id}\u0000${target.id}`
}

function byLinkDrawPriority(
  a: DashboardFlowLink,
  b: DashboardFlowLink
): number {
  return (
    Number(a.dimmed) - Number(b.dimmed) ||
    Number(b.highlighted) - Number(a.highlighted) ||
    b.value - a.value ||
    linkStableKey(a).localeCompare(linkStableKey(b))
  )
}

function buildSummary(rows: FlowQuotaDataItem[]): FlowSummary {
  return rows.reduce<FlowSummary>(
    (summary, row) => {
      const metrics = rowMetrics(row)
      summary.quota += metrics.quota
      summary.tokens += metrics.tokens
      summary.requests += metrics.requests
      return summary
    },
    {
      quota: 0,
      tokens: 0,
      requests: 0,
    }
  )
}

function normalizeTopNodeLimit(limit?: number): number | undefined {
  if (limit === undefined) return undefined
  const parsed = Math.floor(limit)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined
}

function otherFlowNode(
  kind: FlowNodeKind,
  labeler?: (kind: FlowNodeKind) => string
): FlowPathNode {
  return {
    id: OTHER_FLOW_NODE_IDS[kind],
    label: labeler?.(kind) ?? DEFAULT_OTHER_FLOW_NODE_LABELS[kind],
    kind,
  }
}

function buildTopNodeSets(
  rows: FlowQuotaDataItem[],
  metric: FlowMetric,
  stages: FlowNodeKind[],
  limit: number | undefined
): Map<FlowNodeKind, Set<string>> | undefined {
  if (!limit) return undefined

  const totals = new Map<FlowNodeKind, Map<string, FlowNodeRank>>()
  for (const stage of stages) {
    totals.set(stage, new Map())
  }

  for (const row of rows) {
    const metrics = rowMetrics(row)
    const value = metricValue(metrics, metric)
    // Resolve ties by the original names, independently of display translations.
    const path = flowPathForStages(row, stages)
    for (const node of path) {
      const stageTotals = totals.get(node.kind)
      if (!stageTotals) continue
      const current = stageTotals.get(node.id) ?? { node, value: 0 }
      current.value += value
      stageTotals.set(node.id, current)
    }
  }

  const topSets = new Map<FlowNodeKind, Set<string>>()
  for (const [kind, stageTotals] of totals) {
    const topIds = [...stageTotals.values()]
      .sort(
        (a, b) =>
          b.value - a.value ||
          a.node.label.localeCompare(b.node.label) ||
          a.node.id.localeCompare(b.node.id)
      )
      .slice(0, limit)
      .map((rank) => rank.node.id)
    topSets.set(kind, new Set(topIds))
  }

  return topSets
}

function isTopFlowNode(
  node: FlowPathNode,
  topNodeSets?: Map<FlowNodeKind, Set<string>>
): boolean {
  const topNodes = topNodeSets?.get(node.kind)
  return !topNodes || topNodes.has(node.id)
}

function applyTopNodeLimit(
  path: FlowPathNode[],
  topNodeSets: Map<FlowNodeKind, Set<string>> | undefined,
  mode: FlowOverflowMode,
  labeler?: (kind: FlowNodeKind) => string
): FlowPathNode[] | undefined {
  if (!topNodeSets) return path
  const containsOverflowNode = path.some(
    (node) => !isTopFlowNode(node, topNodeSets)
  )
  if (!containsOverflowNode) return path
  if (mode === 'hide') return undefined
  return path.map((node) =>
    isTopFlowNode(node, topNodeSets) ? node : otherFlowNode(node.kind, labeler)
  )
}

function pathContainsFlowNode(
  path: FlowPathNode[],
  filter: FlowNodeFilter
): boolean {
  return path.some((node) => node.kind === filter.kind && node.id === filter.id)
}

function pathContainsFlowLink(
  path: FlowPathNode[],
  link: FlowLinkSelection
): boolean {
  for (let i = 0; i < path.length - 1; i++) {
    if (path[i]?.id === link.source && path[i + 1]?.id === link.target) {
      return true
    }
  }
  return false
}

function buildFlowHighlightSets(
  preparedPaths: PreparedFlowPath[],
  metric: FlowMetric,
  activeNode: FlowNodeFilter | undefined,
  activeLink: FlowLinkSelection | undefined,
  stages: FlowNodeKind[]
): FlowHighlightSets | undefined {
  const nodeActive = Boolean(activeNode && stages.includes(activeNode.kind))
  if (!nodeActive && !activeLink) return undefined

  // A link selection highlights paths that traverse that exact edge; otherwise
  // fall back to highlighting paths that pass through the active node.
  const matchesPath = (path: FlowPathNode[]): boolean => {
    if (activeLink) return pathContainsFlowLink(path, activeLink)
    return activeNode ? pathContainsFlowNode(path, activeNode) : false
  }

  const highlightedNodes = new Set<string>()
  const highlightedLinks = new Set<string>()
  for (const prepared of preparedPaths) {
    const { path } = prepared
    if (metricValue(prepared.metrics, metric) <= 0 || !matchesPath(path)) {
      continue
    }

    for (const node of path) {
      highlightedNodes.add(node.id)
    }
    for (let i = 0; i < path.length - 1; i++) {
      const source = path[i]
      const target = path[i + 1]
      if (!source || !target) continue
      highlightedLinks.add(pathLinkKey(source, target))
    }
  }

  if (highlightedNodes.size === 0) return undefined
  return {
    nodes: highlightedNodes,
    links: highlightedLinks,
  }
}

// Fully masks a label. Nodes stay distinct because the Sankey identifies them
// by `key` (the node id), not by this display text, so identical masked labels
// never merge.
const FLOW_MASK_TEXT = '\u2022\u2022\u2022\u2022'

function maskFlowLabel(label: string): string {
  if (label.length === 0) return label
  return FLOW_MASK_TEXT
}

// Masks sensitive node/link labels in place. Node identity (`id`) is untouched,
// so links, highlighting, and layout stay exactly the same; only the rendered
// text changes.
function maskFlowGraphLabels(
  nodes: Map<string, DashboardFlowNode>,
  links: Map<string, DashboardFlowLink>
): void {
  const maskedById = new Map<string, string>()
  for (const node of nodes.values()) {
    if (!SENSITIVE_FLOW_KINDS.has(node.kind)) continue
    if (OTHER_FLOW_NODE_ID_SET.has(node.id)) continue
    const masked = maskFlowLabel(node.label)
    node.label = masked
    maskedById.set(node.id, masked)
  }
  if (maskedById.size === 0) return
  for (const link of links.values()) {
    const sourceMasked = maskedById.get(link.source)
    if (sourceMasked !== undefined) link.sourceLabel = sourceMasked
    const targetMasked = maskedById.get(link.target)
    if (targetMasked !== undefined) link.targetLabel = targetMasked
  }
}

function applyFlowHighlights(
  nodes: Iterable<DashboardFlowNode>,
  links: Iterable<DashboardFlowLink>,
  highlightSets: FlowHighlightSets | undefined
): void {
  if (!highlightSets) return

  for (const node of nodes) {
    node.highlighted = highlightSets.nodes.has(node.id)
    node.dimmed = !node.highlighted
  }
  for (const link of links) {
    const highlighted = highlightSets.links.has(linkStableKey(link))
    link.highlighted = highlighted
    link.dimmed = !highlighted
  }
}

function buildFlowGraph(
  rows: FlowQuotaDataItem[],
  metric: FlowMetric,
  stages: FlowNodeKind[],
  palette?: readonly string[],
  ctx: FlowPathContext = EMPTY_FLOW_PATH_CONTEXT,
  options: FlowGraphOptions = {}
): DashboardFlowGraph {
  const topNodeSets = buildTopNodeSets(
    rows,
    metric,
    stages,
    normalizeTopNodeLimit(options.topNodeLimit)
  )
  const overflowMode = options.overflowMode ?? DEFAULT_FLOW_OVERFLOW_MODE
  const preparedPaths: PreparedFlowPath[] = []
  const routes = options.routeNodeId
    ? new Map<string, DashboardFlowRoute>()
    : null

  for (const row of rows) {
    const path = applyTopNodeLimit(
      flowPathForStages(row, stages, ctx),
      topNodeSets,
      overflowMode,
      options.otherNodeLabel
    )
    if (!path) continue
    const metrics = rowMetrics(row)
    preparedPaths.push({ path, metrics })

    // A mobile row represents a whole node, even when opened from a selected
    // desktop link. Keep only actual routes, after filtering and grouping.
    if (
      routes &&
      metricValue(metrics, metric) > 0 &&
      path.some((node) => node.id === options.routeNodeId)
    ) {
      const nodeIds = path.map((node) => node.id)
      const key = JSON.stringify(nodeIds)
      const route = routes.get(key)
      if (route) {
        route.requests += metrics.requests
        route.tokens += metrics.tokens
        route.quota += metrics.quota
      } else {
        routes.set(key, { nodeIds, ...metrics })
      }
    }
  }

  const nodes = new Map<string, DashboardFlowNode>()
  const links = new Map<string, DashboardFlowLink>()
  const colors = stableColorMap(
    preparedPaths
      .map((prepared) => prepared.path[0]?.id)
      .filter((id): id is string => Boolean(id))
      .sort((a, b) => a.localeCompare(b)),
    palette
  )

  for (const prepared of preparedPaths) {
    const { path, metrics } = prepared
    const root = path[0]
    if (!root) continue
    const color = colors.get(root.id) ?? colorAt(0, palette)

    for (const node of path) {
      addNode(nodes, node, metrics, metric, color, root.id)
    }
    for (let i = 0; i < path.length - 1; i++) {
      const source = path[i]
      const target = path[i + 1]
      if (!source || !target) continue
      addLink(links, source, target, metrics, metric, color, root.id)
    }
  }
  if (options.maskSensitive) {
    maskFlowGraphLabels(nodes, links)
  }
  applyFlowHighlights(
    nodes.values(),
    links.values(),
    buildFlowHighlightSets(
      preparedPaths,
      metric,
      options.activeNode,
      options.activeLink,
      stages
    )
  )

  const flowLinks = [...links.values()]
    .filter((link) => link.value > 0)
    .sort(
      (a, b) =>
        a.source.localeCompare(b.source) || a.target.localeCompare(b.target)
    )
  const firstStepSources = new Set(
    preparedPaths
      .map((prepared) => prepared.path[0]?.id)
      .filter((id): id is string => Boolean(id))
  )
  let total = 0
  const connected = new Set<string>()
  for (const link of flowLinks) {
    connected.add(link.source)
    connected.add(link.target)
    if (firstStepSources.has(link.source)) total += link.value
  }
  for (const node of nodes.values()) {
    node.share = total > 0 ? node.value / total : 0
  }
  for (const link of flowLinks) {
    link.share = total > 0 ? link.value / total : 0
  }
  assignLinkDisplayColors(flowLinks)

  return {
    nodes: [...nodes.values()]
      .filter((node) => connected.has(node.id))
      .sort(byValueThenLabel),
    links: flowLinks,
    ...(routes && {
      routes: [...routes.values()].sort((a, b) => b[metric] - a[metric]),
    }),
  }
}

function buildUserFilterOptions(
  rows: FlowQuotaDataItem[],
  metric: FlowMetric = 'quota',
  palette?: readonly string[],
  formatValue: (value: number) => string = formatNumber
): FlowFilterOptions['users'] {
  const users = new Map<
    string,
    {
      label: string
      value: number
      color: string
    }
  >()
  const colors = stableColorMap(
    rows.map((row) => userNode(row).id).sort((a, b) => a.localeCompare(b)),
    palette
  )

  for (const row of rows) {
    const user = userNode(row)
    if (!row.user_id && !row.username) continue
    const metrics = rowMetrics(row)
    const value = metricValue(metrics, metric)
    const current = users.get(user.id) ?? {
      label: user.label,
      value: 0,
      color: colors.get(user.id) ?? colorAt(0, palette),
    }
    current.value += value
    users.set(user.id, current)
  }

  return [...users.entries()]
    .map(([value, user]) => ({
      value,
      label: user.label,
      valueLabel: formatValue(user.value),
      valueRaw: user.value,
      color: user.color,
    }))
    .sort((a, b) => b.valueRaw - a.valueRaw || a.label.localeCompare(b.label))
}

function buildNodeFilterOptions(
  rows: FlowQuotaDataItem[],
  metric: FlowMetric,
  stages: FlowNodeKind[],
  palette: readonly string[] | undefined,
  ctx: FlowPathContext,
  selectedNodes?: readonly FlowNodeFilter[],
  formatValue: (value: number) => string = formatNumber
): FlowFilterOptions['nodes'] {
  const stageOrder = new Map(stages.map((stage, index) => [stage, index]))
  const colorIds = new Set<string>()
  for (const row of rows) {
    for (const node of flowPathForStages(row, stages, ctx)) {
      colorIds.add(node.id)
    }
  }

  const colors = stableColorMap(
    [...colorIds].sort((a, b) => a.localeCompare(b)),
    palette
  )
  const options: FlowFilterOptions['nodes'] = []

  for (const stage of stages) {
    const totals = new Map<
      string,
      {
        node: FlowPathNode
        value: number
      }
    >()
    const candidateRows = filterRowsByNodes(
      rows,
      selectedNodeFiltersExceptKind(selectedNodes, stage),
      stages,
      ctx
    )

    for (const row of candidateRows) {
      const metrics = rowMetrics(row)
      const value = metricValue(metrics, metric)
      const node = NODE_BUILDERS[stage](row, ctx)
      const key = nodeFilterKey({ kind: node.kind, id: node.id })
      const current = totals.get(key) ?? { node, value: 0 }
      current.value += value
      totals.set(key, current)
    }

    for (const rank of totals.values()) {
      options.push({
        kind: rank.node.kind,
        value: rank.node.id,
        label: rank.node.label,
        valueLabel: formatValue(rank.value),
        valueRaw: rank.value,
        color: colors.get(rank.node.id) ?? colorAt(0, palette),
      })
    }
  }

  return options.sort(
    (a, b) =>
      (stageOrder.get(a.kind) ?? 0) - (stageOrder.get(b.kind) ?? 0) ||
      b.valueRaw - a.valueRaw ||
      a.label.localeCompare(b.label) ||
      a.value.localeCompare(b.value)
  )
}

export function buildFlowFilterOptions(
  rows: FlowQuotaDataItem[],
  metric: FlowMetric = 'quota',
  palette?: readonly string[],
  role: FlowRole = DEFAULT_FLOW_ROLE,
  visibleStages?: FlowNodeKind[],
  selectedNodes?: readonly FlowNodeFilter[]
): FlowFilterOptions {
  return {
    users: buildUserFilterOptions(rows, metric, palette),
    nodes: buildNodeFilterOptions(
      rows,
      metric,
      resolveVisibleStages(
        getFlowStages(role, rows, { selectedNodes, visibleStages }),
        visibleStages
      ),
      palette,
      EMPTY_FLOW_PATH_CONTEXT,
      selectedNodes
    ),
  }
}

export function buildDashboardFlowData(
  rows: FlowQuotaDataItem[],
  metric: FlowMetric = 'quota',
  options: FlowBuildOptions = {}
): ProcessedFlowData {
  const role = options.role ?? DEFAULT_FLOW_ROLE
  const palette = options.colorPalette
  const ctx: FlowPathContext = options
  const userFilteredRows = filterRows(rows, options)
  const stages = resolveVisibleStages(
    getFlowStages(role, userFilteredRows, {
      selectedNodes: options.selectedNodes,
      visibleStages: options.visibleStages,
    }),
    options.visibleStages
  )
  const filteredRows = filterRowsByNodes(
    userFilteredRows,
    options.selectedNodes,
    stages,
    ctx
  )

  return {
    summary: buildSummary(filteredRows),
    flow: buildFlowGraph(filteredRows, metric, stages, palette, ctx, {
      topNodeLimit: options.topNodeLimit,
      overflowMode: options.overflowMode,
      otherNodeLabel: options.otherNodeLabel,
      activeNode: options.activeNode,
      activeLink: options.activeLink,
      routeNodeId: options.routeNodeId,
      maskSensitive: options.maskSensitive,
    }),
    filterOptions: {
      users: buildUserFilterOptions(
        rows,
        metric,
        palette,
        options.formatMetricValue
      ),
      nodes: buildNodeFilterOptions(
        userFilteredRows,
        metric,
        stages,
        palette,
        ctx,
        options.selectedNodes,
        options.formatMetricValue
      ),
    },
  }
}

function recordValue(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : undefined
}

function sankeyDatumSource(
  datum: Record<string, unknown>
): Record<string, unknown> {
  const nested = datum.datum
  if (Array.isArray(nested)) {
    const depth = numberValue(datum.depth)
    return recordValue(nested[depth]) ?? recordValue(nested[0]) ?? datum
  }
  return recordValue(nested) ?? datum
}

function sankeyDatumValue(
  datum: Record<string, unknown>,
  key: string
): unknown {
  if (datum[key] !== undefined) return datum[key]
  return sankeyDatumSource(datum)[key]
}

function sankeyDatumFlag(datum: Record<string, unknown>, key: string): boolean {
  return sankeyDatumValue(datum, key) === true
}

export function flowSankeyDatumValue(datum: unknown, key: string): unknown {
  const record = recordValue(datum)
  return record ? sankeyDatumValue(record, key) : undefined
}

function isSankeyLinkDatum(datum: Record<string, unknown>): boolean {
  return (
    sankeyDatumValue(datum, 'source') !== undefined &&
    sankeyDatumValue(datum, 'target') !== undefined
  )
}

export function flowNodeFilterFromSankeyDatum(
  datum: unknown
): FlowNodeFilter | undefined {
  const record = recordValue(datum)
  if (!record || isSankeyLinkDatum(record)) return undefined

  const id = flowSankeyDatumValue(record, 'key')
  const kind = flowSankeyDatumValue(record, 'kind')
  if (
    (typeof id === 'string' || typeof id === 'number') &&
    isFlowNodeKind(kind)
  ) {
    return { kind, id: String(id) }
  }
  return undefined
}

function tooltipMetricLines(
  valueFormatter: (value: number) => string,
  labels: FlowSankeyLabels
) {
  const metricValue = (datum: Record<string, unknown>, key: string) =>
    numberValue(sankeyDatumValue(datum, key))
  const formattedNumber = (datum: Record<string, unknown>, key: string) =>
    formatNumber(metricValue(datum, key), labels.locale)
  const percent = new Intl.NumberFormat(labels.locale, {
    style: 'percent',
    minimumFractionDigits: 1,
    maximumFractionDigits: 2,
  })
  const hasMetric = (datum: Record<string, unknown>, key: string) =>
    metricValue(datum, key) > 0

  return [
    {
      key: labels.quota,
      value: (datum: Record<string, unknown>) =>
        valueFormatter(metricValue(datum, 'quota')),
    },
    {
      key: labels.tokens,
      value: (datum: Record<string, unknown>) =>
        formattedNumber(datum, 'tokens'),
    },
    {
      key: labels.requests,
      value: (datum: Record<string, unknown>) =>
        formattedNumber(datum, 'requests'),
    },
    {
      key: labels.share,
      value: (datum: Record<string, unknown>) => {
        const share = metricValue(datum, 'share')
        if (share > 0 && share < 0.0001) return `<${percent.format(0.0001)}`
        if (share >= 0.99995 && share < 1) return `>${percent.format(0.9999)}`
        return percent.format(share)
      },
      visible: (datum: Record<string, unknown>) => hasMetric(datum, 'share'),
    },
  ]
}

const FLOW_NODE_WIDTH = 14
const FLOW_LABEL_WIDTH = 176
const FLOW_LABEL_PADDING = 20
// VChart reduces this gap to fit the minimum heights of low-volume nodes.
const FLOW_NODE_GAP = 22
const FLOW_WRAPPED_NODE_GAP = 27
const FLOW_MIN_NODE_HEIGHT = 4
const FLOW_PADDING = {
  left: 8,
  top: 16,
  bottom: 16,
}

export function flowLabelWidth(paneWidth: number, stages = 2) {
  const usable = paneWidth - FLOW_PADDING.left
  const gap = FLOW_NODE_WIDTH + FLOW_LABEL_PADDING
  const twoColumns = Math.floor(usable / 2) - gap
  const allColumns = Math.floor(usable / Math.max(2, stages)) - gap
  // Use spare room for distinguishing model suffixes on a wide chart.
  const limit = Math.max(FLOW_LABEL_WIDTH, Math.min(240, allColumns))
  return Math.max(92, Math.min(limit, twoColumns))
}

// A single middle ellipsis can hide the only difference between model
// versions. Break at a separator and keep the original ID in the tooltip.
function flowModelLabel(name: string, width: number) {
  if (name.length * 7 <= width) return name
  const middle = Math.floor(name.length / 2)
  const split =
    Math.max(name.lastIndexOf('-', middle), name.lastIndexOf('/', middle)) + 1
  if (split < name.length / 4) return name
  return [name.slice(0, split), name.slice(split)]
}

function flowNodeGap(nodes: DashboardFlowNode[], width: number) {
  const multiline = nodes.some(
    (node) =>
      node.kind === 'model' && Array.isArray(flowModelLabel(node.label, width))
  )
  return multiline ? FLOW_WRAPPED_NODE_GAP : FLOW_NODE_GAP
}

export function getFlowChartSize(
  nodes: DashboardFlowNode[],
  labelWidth = FLOW_LABEL_WIDTH
) {
  const counts = new Map<FlowNodeKind, number>()
  for (const node of nodes) {
    counts.set(node.kind, (counts.get(node.kind) ?? 0) + 1)
  }
  let rows = 0
  let densestStage: FlowNodeKind | undefined
  for (const [kind, count] of counts) {
    if (count > rows) {
      rows = count
      densestStage = kind
    }
  }
  return {
    densestStage,
    minWidth:
      FLOW_PADDING.left +
      counts.size * (FLOW_NODE_WIDTH + labelWidth + FLOW_LABEL_PADDING),
    height: Math.max(
      240,
      rows * (flowNodeGap(nodes, labelWidth) + FLOW_MIN_NODE_HEIGHT) +
        FLOW_PADDING.top +
        FLOW_PADDING.bottom
    ),
  }
}

function flowNodeOrder(flow: DashboardFlowGraph) {
  const order = new Map(flow.nodes.map((node, index) => [node.id, index]))
  const models = flow.nodes.filter((node) => node.kind === 'model')
  if (models.length < 2) return order

  const incoming = new Map<string, DashboardFlowLink>()
  const outgoing = new Map<string, DashboardFlowLink>()
  for (const link of flow.links) {
    if (link.value > (outgoing.get(link.source)?.value ?? 0)) {
      outgoing.set(link.source, link)
    }
    if (link.value > (incoming.get(link.target)?.value ?? 0)) {
      incoming.set(link.target, link)
    }
  }
  const routeOrder = (a: DashboardFlowNode, b: DashboardFlowNode) => {
    const targetA = outgoing.get(a.id)?.target
    const targetB = outgoing.get(b.id)?.target
    const sourceA = incoming.get(a.id)?.source
    const sourceB = incoming.get(b.id)?.source
    return (
      (order.get(targetA ?? '') ?? 0) - (order.get(targetB ?? '') ?? 0) ||
      (order.get(sourceA ?? '') ?? 0) - (order.get(sourceB ?? '') ?? 0)
    )
  }

  const leader = models[0]
  models.sort(routeOrder)
  if (models.length > 2 && leader.share > 0.5) {
    const start = models.indexOf(leader)
    let end = start
    while (
      end < Math.floor(models.length / 2) &&
      routeOrder(models[end + 1], leader) === 0
    ) {
      end++
    }
    models.splice(start, 1)
    models.splice(end, 0, leader)
  }
  for (const [index, model] of models.entries()) order.set(model.id, index)
  return order
}

export function buildFlowSankeySpec(
  flow: DashboardFlowGraph,
  title: string,
  valueFormatter: (value: number) => string = formatNumber,
  labels: FlowSankeyLabels = DEFAULT_FLOW_SANKEY_LABELS,
  // The app theme's text color, so labels and the active node outline match
  // the surrounding UI in every light/dark mode and theme preset.
  textColor?: string,
  // The theme's hairline color, outlining nodes at rest.
  outlineColor?: string,
  surfaceColor?: string,
  labelWidth = FLOW_LABEL_WIDTH,
  scrollable = false
): VChartSpec {
  const labelColor = textColor ?? DEFAULT_FLOW_LABEL_COLOR
  const labelHeight = 12
  const activeStroke = textColor ?? DEFAULT_FLOW_ACTIVE_STROKE
  const nodeStroke = outlineColor ?? DEFAULT_FLOW_NODE_STROKE
  const order = flowNodeOrder(flow)
  const position = (id: string) => order.get(id) ?? 0
  const linkColor = (datum: Record<string, unknown>) =>
    String(
      sankeyDatumValue(datum, 'linkColor') ??
        sankeyDatumValue(datum, 'color') ??
        colorAt(0)
    )
  return {
    type: 'sankey',
    padding: { ...FLOW_PADDING, right: labelWidth + FLOW_LABEL_PADDING },
    data: [
      {
        id: 'flow',
        values: [
          {
            nodes: flow.nodes.map((node) => ({
              key: node.id,
              name: node.label,
              rawLabel: node.label,
              kind: node.kind,
              value: node.value,
              share: node.share,
              requests: node.requests,
              quota: node.quota,
              tokens: node.tokens,
              color: node.color,
              colorKey: node.colorKey,
              highlighted: node.highlighted,
              dimmed: node.dimmed,
            })),
            links: [...flow.links]
              .sort(byLinkDrawPriority)
              .map((link, index) => {
                let zIndex = 100_000 + index
                if (link.highlighted) {
                  zIndex = 1_000_000 + index
                } else if (link.dimmed) {
                  zIndex = index
                }

                return {
                  source: link.source,
                  target: link.target,
                  linkKey: linkStableKey(link),
                  sourceLabel: link.sourceLabel,
                  targetLabel: link.targetLabel,
                  value: link.value,
                  requests: link.requests,
                  quota: link.quota,
                  tokens: link.tokens,
                  color: link.color,
                  linkColor: link.linkColor,
                  linkAlpha: link.linkAlpha,
                  hoverColor: link.hoverColor,
                  colorKey: link.colorKey,
                  share: link.share,
                  highlighted: link.highlighted,
                  dimmed: link.dimmed,
                  zIndex,
                }
              }),
          },
        ],
      },
    ],
    categoryField: 'name',
    sourceField: 'source',
    targetField: 'target',
    valueField: 'value',
    nodeKey: 'key',
    direction: 'horizontal',
    nodeAlign: 'justify',
    crossNodeAlign: scrollable ? 'start' : 'middle',
    // Relaxation pulls sparse columns toward the highest-volume model.
    iterations: 0,
    nodeSortBy: (a: { key: string }, b: { key: string }) =>
      position(a.key) - position(b.key),
    linkSortBy: (a: FlowLinkSelection, b: FlowLinkSelection) =>
      position(a.source) - position(b.source) ||
      position(a.target) - position(b.target),
    nodeGap: flowNodeGap(flow.nodes, labelWidth),
    nodeWidth: FLOW_NODE_WIDTH,
    minLinkHeight: 0,
    minNodeHeight: FLOW_MIN_NODE_HEIGHT,
    title: {
      visible: false,
      text: title,
    },
    legends: { visible: false },
    label: {
      visible: true,
      position: 'right',
      offset: 6,
      overlap: false,
      limit: labelWidth,
      interactive: false,
      formatMethod: (text: string, node: DashboardFlowNode) =>
        node.kind === 'model' ? flowModelLabel(text, labelWidth) : text,
      style: {
        fill: labelColor,
        // Labels sit to the right of a node, over its outgoing ribbons.
        // Use the widest one that fits a line. Ties stay centred on the node.
        dy: (node: {
          y0: number
          y1: number
          sourceLinks: { y0: number; thickness: number }[]
        }) => {
          const center = (node.y0 + node.y1) / 2
          let widest = 0
          let offset = 0
          for (const link of node.sourceLinks) {
            if (link.thickness < labelHeight || link.thickness < widest) {
              continue
            }
            offset = link.thickness === widest ? 0 : link.y0 - center
            widest = link.thickness
          }
          return offset
        },
        fontSize: labelHeight,
        lineHeight: labelHeight,
        fontWeight: 500,
        suffixPosition: 'middle',
        ellipsis: '…',
        stroke: surfaceColor,
        lineWidth: surfaceColor ? 3 : 0,
        lineJoin: 'round',
      },
    },
    node: {
      interactive: true,
      style: {
        fill: (datum: Record<string, unknown>) =>
          String(sankeyDatumValue(datum, 'color') ?? colorAt(0)),
        fillOpacity: (datum: Record<string, unknown>) => {
          if (sankeyDatumFlag(datum, 'dimmed')) return 0.18
          if (sankeyDatumFlag(datum, 'highlighted')) return 1
          return 0.92
        },
        stroke: (datum: Record<string, unknown>) =>
          sankeyDatumFlag(datum, 'highlighted') ? activeStroke : nodeStroke,
        lineWidth: (datum: Record<string, unknown>) =>
          sankeyDatumFlag(datum, 'highlighted') ? 1.5 : 1,
        cursor: 'pointer',
        pickMode: 'accurate',
      },
      state: {
        hover: {
          fillOpacity: 1,
          stroke: activeStroke,
          lineWidth: 1.5,
        },
        selected: {
          fillOpacity: 1,
          stroke: activeStroke,
          lineWidth: 1.5,
        },
        blur: {
          fillOpacity: 0.22,
        },
      },
    },
    link: {
      interactive: true,
      style: {
        round: false,
        curvature: flow.nodes.length > 12 ? 0.28 : 0.5,
        ratio: surfaceColor ? 1 : undefined,
        backgroundStyle: (datum: Record<string, unknown>) => ({
          pickable: false,
          fill: false,
          stroke: Number(datum.thickness) < 3 ? surfaceColor : false,
          strokeOpacity: sankeyDatumFlag(datum, 'dimmed') ? 0 : 1,
          lineWidth: 2.5,
        }),
        fill: linkColor,
        stroke: (datum: Record<string, unknown>) =>
          Number(datum.thickness) < 1 ? linkColor(datum) : false,
        lineWidth: 0.8,
        strokeOpacity: (datum: Record<string, unknown>) => {
          if (sankeyDatumFlag(datum, 'dimmed')) return 0.08
          return sankeyDatumFlag(datum, 'highlighted') ? 1 : 0.6
        },
        fillOpacity: (datum: Record<string, unknown>) => {
          if (sankeyDatumFlag(datum, 'dimmed')) return 0.08
          if (sankeyDatumFlag(datum, 'highlighted')) return 0.86
          return numberValue(sankeyDatumValue(datum, 'linkAlpha')) || 1
        },
        cursor: 'pointer',
        pickMode: 'accurate',
        boundsMode: 'accurate',
        zIndex: (datum: Record<string, unknown>) => {
          const zIndex = sankeyDatumValue(datum, 'zIndex')
          if (zIndex !== undefined) return numberValue(zIndex)
          return 1_000_000_000 - numberValue(sankeyDatumValue(datum, 'value'))
        },
      },
      state: {
        hover: {
          fill: (datum: Record<string, unknown>) =>
            String(
              sankeyDatumValue(datum, 'hoverColor') ??
                sankeyDatumValue(datum, 'color') ??
                colorAt(0)
            ),
          fillOpacity: 0.9,
          strokeOpacity: 1,
          zIndex: 2_000_000,
        },
        selected: {
          fill: (datum: Record<string, unknown>) =>
            String(
              sankeyDatumValue(datum, 'hoverColor') ??
                sankeyDatumValue(datum, 'color') ??
                colorAt(0)
            ),
          fillOpacity: 0.9,
        },
        blur: {
          fillOpacity: 0.22,
          strokeOpacity: 0.12,
        },
      },
    },
    // Highlighting is driven entirely by our own `highlighted`/`dimmed` data
    // flags (see fillOpacity above). VChart's built-in click emphasis is
    // disabled because its Sankey "related" handler crashes on click
    // (_handleLinkRelatedClick) and would otherwise fight our full-path
    // highlight.
    emphasis: { enable: false },
    select: false,
    tooltip: {
      className: 'dashboard-flow-tooltip',
      style: { titleLabel: { multiLine: true } },
      throttleInterval: 0,
      trigger: 'hover',
      activeType: 'mark',
      dimension: { visible: false },
      group: { visible: false },
      mark: {
        checkOverlap: true,
        positionMode: 'pointer',
        visible: (datum: Record<string, unknown>) =>
          isSankeyLinkDatum(datum) ||
          sankeyDatumValue(datum, 'key') !== undefined,
        title: {
          value: (datum: Record<string, unknown>) => {
            const source = sankeyDatumValue(datum, 'source')
            const target = sankeyDatumValue(datum, 'target')
            if (source && target) {
              const sourceLabel = sankeyDatumValue(datum, 'sourceLabel')
              const targetLabel = sankeyDatumValue(datum, 'targetLabel')
              return `${sourceLabel ?? source} → ${targetLabel ?? target}`
            }
            return `${sankeyDatumValue(datum, 'name') ?? sankeyDatumValue(datum, 'rawLabel') ?? ''}`
          },
        },
        content: tooltipMetricLines(valueFormatter, labels),
      },
    },
    background: { fill: 'transparent' },
    animation: false,
  }
}
