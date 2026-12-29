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
  PulseIcon,
  CaretRightIcon,
  CaretDownIcon,
  SlidersHorizontalIcon,
  WarningCircleIcon,
  EyeSlashIcon,
  GitBranchIcon,
  HashIcon,
  CircleNotchIcon,
  PathIcon,
  CardholderIcon,
} from '@phosphor-icons/react'
import { useQuery } from '@tanstack/react-query'
import type { EventParamsDefinition, IVChart } from '@visactor/vchart'
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'

import { LoadingState } from '@/components/loading-state'
import { MultiSelect } from '@/components/multi-select'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import { IconBadge } from '@/components/ui/icon-badge'
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from '@/components/ui/select'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Toggle } from '@/components/ui/toggle'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { getFlowQuotaDates } from '@/features/dashboard/api'
import {
  buildDashboardFlowData,
  buildFlowSankeySpec,
  buildQueryParams,
  flowNodeFilterFromSankeyDatum,
  flowSankeyDatumValue,
  getDefaultDays,
  getFlowStages,
} from '@/features/dashboard/lib'
import { formatChartSpend } from '@/features/dashboard/lib/charts'
import {
  flowLabelWidth,
  getFlowChartSize,
  resolveVisibleStages,
} from '@/features/dashboard/lib/flow'
import {
  flowDisplayState,
  requireSuccessfulFlowRows,
} from '@/features/dashboard/lib/flow-selection'
import { missingModelLabel } from '@/features/dashboard/lib/text'
import type {
  DashboardFilters,
  FlowLinkSelection,
  FlowMetric,
  FlowNodeFilter,
  FlowNodeKind,
  FlowOverflowMode,
  FlowRole,
} from '@/features/dashboard/types'
import { useIsMobile } from '@/hooks/use-mobile'
import { toIntlLocale } from '@/i18n/languages'
import { scrollParent } from '@/lib/dom-utils'
import { formatNumber } from '@/lib/format'
import { getGroupLabel } from '@/lib/group-options'
import { ROLE } from '@/lib/roles'
import { requireServerSuccess } from '@/lib/server-error-message'
import { computeTimeRange } from '@/lib/time'
import { chartSeriesColors, useChartTheme } from '@/lib/use-chart-theme'
import { cn } from '@/lib/utils'
import { VChart } from '@/lib/vchart'
import { useAuthStore } from '@/stores/auth-store'

import { ChartHelp } from '../ui/chart-help'
import { FlowNodeFilterControl } from './flow-node-filter'
import { FlowRoutes } from './flow-routes'

interface FlowChartsProps {
  filters?: DashboardFilters
  // Hide identifying labels in the chart and its filters together.
  sensitiveVisible?: boolean
}

const FLOW_METRIC_OPTIONS = [
  { value: 'quota', labelKey: 'By spend', icon: CardholderIcon },
  { value: 'tokens', labelKey: 'By tokens', icon: HashIcon },
  { value: 'requests', labelKey: 'By requests', icon: PulseIcon },
] as const

const FLOW_METRIC_LABEL_KEYS: Record<FlowMetric, string> = {
  quota: 'Spend',
  tokens: 'Tokens',
  requests: 'Requests',
}

const FLOW_TOP_LIMIT_OPTIONS = [10, 20, 50, 100] as const

const DEFAULT_FLOW_TOP_NODE_LIMIT = 50

const FLOW_OVERFLOW_MODE_OPTIONS = [
  { value: 'aggregate', labelKey: 'Merge into Other' },
  { value: 'hide', labelKey: 'Hide' },
] as const

// A Sankey needs at least two columns to render any link.
const MIN_VISIBLE_STAGES = 2

const FLOW_STAGE_META: Record<
  FlowNodeKind,
  { labelKey: string; descKey: string }
> = {
  user: {
    labelKey: 'User',
    descKey: 'The user who made the requests',
  },
  node: {
    labelKey: 'Node',
    descKey: 'The deployment node that handled the requests',
  },
  token: {
    labelKey: 'API key',
    descKey:
      'The API key used for requests. Chat messages have no saved key ID.',
  },
  group: {
    labelKey: 'Group',
    descKey: 'The user group applied to the requests',
  },
  model: {
    labelKey: 'Model',
    descKey: 'The model that was requested',
  },
  channel: {
    labelKey: 'Channel',
    descKey: 'The upstream channel that served the requests',
  },
}

const FLOW_STAGE_LABEL_KEYS: Record<FlowNodeKind, string> = {
  user: FLOW_STAGE_META.user.labelKey,
  node: FLOW_STAGE_META.node.labelKey,
  token: FLOW_STAGE_META.token.labelKey,
  group: FLOW_STAGE_META.group.labelKey,
  model: FLOW_STAGE_META.model.labelKey,
  channel: FLOW_STAGE_META.channel.labelKey,
}

const FLOW_OTHER_NODE_LABEL_KEYS: Record<FlowNodeKind, string> = {
  user: 'Other users',
  node: 'Other nodes',
  token: 'Other API keys',
  group: 'Other groups',
  model: 'Other models',
  channel: 'Other channels',
}

type FlowChartPointerEvent = EventParamsDefinition['pointertap']

function chartRecordValue(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : undefined
}

function looksLikeFlowDatum(value: unknown): boolean {
  const record = chartRecordValue(value)
  if (!record) return false
  return (
    (record.key !== undefined && record.kind !== undefined) ||
    (record.source !== undefined && record.target !== undefined)
  )
}

function chartGraphicDatum(value: unknown): unknown {
  const record = chartRecordValue(value)
  const context = chartRecordValue(record?.context)
  const data = context?.data
  if (Array.isArray(data)) return data[0]
  return data
}

function flowChartEventDatum(event: FlowChartPointerEvent): unknown {
  const record = chartRecordValue(event)
  if (!record) return undefined

  if (record.datum !== undefined && record.datum !== null) return record.datum

  const itemRecord = chartRecordValue(record.item)
  if (itemRecord?.datum !== undefined && itemRecord.datum !== null) {
    return itemRecord.datum
  }

  const graphicDatum = chartGraphicDatum(record.item)
  if (graphicDatum !== undefined && graphicDatum !== null) return graphicDatum

  const itemData = itemRecord?.data
  if (Array.isArray(itemData)) return itemData[0]
  if (itemData !== undefined && itemData !== null) return itemData

  return looksLikeFlowDatum(record) ? record : undefined
}

function flowNodeFilterKey(filter: FlowNodeFilter): string {
  return `${filter.kind}\u0000${filter.id}`
}

function isSameFlowNodeFilter(
  a: FlowNodeFilter | undefined,
  b: FlowNodeFilter
): boolean {
  return Boolean(a && a.kind === b.kind && a.id === b.id)
}

function toggleSelectedValue(values: string[], value: string): string[] {
  return values.includes(value)
    ? values.filter((item) => item !== value)
    : [...values, value]
}

function toggleSelectedNodeFilter(
  filters: FlowNodeFilter[],
  filter: FlowNodeFilter
): FlowNodeFilter[] {
  const key = flowNodeFilterKey(filter)
  const hasFilter = filters.some((item) => flowNodeFilterKey(item) === key)
  return hasFilter
    ? filters.filter((item) => flowNodeFilterKey(item) !== key)
    : [...filters, filter]
}

export function FlowCharts(props: FlowChartsProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const formatSpend = useCallback(
    (value: number) => formatChartSpend(value, locale),
    [locale]
  )
  const { resolvedTheme, themeName, themeReady, colors } = useChartTheme()
  const compact = useIsMobile()
  const [groupBy, setGroupBy] = useState<FlowNodeKind>('model')
  const chartInstanceRef = useRef<IVChart | null>(null)
  const cancelledTap = useRef(false)
  const clearFlowHover = () => {
    cancelledTap.current = true
    chartInstanceRef.current?.hideTooltip()
    chartInstanceRef.current?.clearHovered()
  }
  const pane = useRef<HTMLDivElement>(null)
  const pointerY = useRef<number | null>(null)
  const selectedPosition = useRef<{
    fraction: number
    scrollTop: number
  } | null>(null)
  const [paneWidth, setPaneWidth] = useState<number>()
  const previousWidth = useRef<number | undefined>(undefined)
  useEffect(() => {
    if (!pane.current || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) {
        setPaneWidth(entry.contentRect.width)
      }
    })
    observer.observe(pane.current)
    return () => observer.disconnect()
  }, [])
  const user = useAuthStore((state) => state.auth.user)
  const isRoot = Boolean(user?.role && user.role >= ROLE.SUPER_ADMIN)
  const isAdmin = Boolean(user?.role && user.role >= ROLE.ADMIN)
  let flowRole: FlowRole = 'user'
  if (isRoot) {
    flowRole = 'root'
  } else if (isAdmin) {
    flowRole = 'admin'
  }
  const [metric, setMetric] = useState<FlowMetric>('quota')
  const [topNodeLimit, setTopNodeLimit] = useState(DEFAULT_FLOW_TOP_NODE_LIMIT)
  const [overflowMode, setOverflowMode] =
    useState<FlowOverflowMode>('aggregate')
  const [selectedUsers, setSelectedUsers] = useState<string[]>([])
  const [selectedNodes, setSelectedNodes] = useState<FlowNodeFilter[]>([])
  const [activeFlowNode, setActiveFlowNode] = useState<
    FlowNodeFilter | undefined
  >()
  const [activeFlowLink, setActiveFlowLink] = useState<
    FlowLinkSelection | undefined
  >()
  const [hiddenStages, setHiddenStages] = useState<FlowNodeKind[]>([])

  const timeRange = useMemo(
    () =>
      computeTimeRange(
        getDefaultDays(props.filters?.time_granularity),
        props.filters?.start_timestamp,
        props.filters?.end_timestamp
      ),
    [
      props.filters?.end_timestamp,
      props.filters?.start_timestamp,
      props.filters?.time_granularity,
    ]
  )
  const flowQueryParams = useMemo(
    () => buildQueryParams(timeRange, props.filters),
    [props.filters, timeRange]
  )

  const {
    data: flowRows,
    error: flowError,
    isError,
    isLoading,
  } = useQuery({
    queryKey: ['dashboard', 'flow', flowQueryParams, flowRole],
    // The previous answer stays on screen until the next one arrives, so
    // switching a filter does not flash the loading state.
    placeholderData: (previousData) => previousData,
    queryFn: async () =>
      requireServerSuccess(await getFlowQuotaDates(flowQueryParams, isAdmin)),
    select: (res) =>
      requireSuccessfulFlowRows(res, t('Please try again later.')),
    staleTime: 60_000,
  })

  const requestedStages = useMemo(
    () =>
      getFlowStages(flowRole).filter((stage) => !hiddenStages.includes(stage)),
    [flowRole, hiddenStages]
  )
  const stages = useMemo(
    () =>
      getFlowStages(flowRole, flowRows ?? [], {
        selectedUsers,
        selectedNodes,
        visibleStages: requestedStages,
      }),
    [flowRole, flowRows, selectedUsers, selectedNodes, requestedStages]
  )
  const visibleStages = useMemo(
    () => resolveVisibleStages(stages, requestedStages),
    [stages, requestedStages]
  )
  useEffect(() => {
    const visible = new Set(visibleStages)
    setSelectedNodes((prev) => {
      const next = prev.filter((filter) => visible.has(filter.kind))
      return next.length === prev.length ? prev : next
    })
    setActiveFlowNode((prev) =>
      prev && visible.has(prev.kind) ? prev : undefined
    )
    // The graph reshapes when columns are toggled, so any highlighted edge may
    // no longer exist. Drop the link selection rather than leave it dangling.
    setActiveFlowLink(undefined)
  }, [visibleStages])
  const toggleStage = (stage: FlowNodeKind) => {
    const visible = new Set(visibleStages)
    if (visible.has(stage)) {
      if (visible.size <= MIN_VISIBLE_STAGES) return
      visible.delete(stage)
    } else {
      visible.add(stage)
    }
    setHiddenStages((prev) => [
      ...prev.filter((item) => !stages.includes(item)),
      ...stages.filter((item) => !visible.has(item)),
    ])
  }

  const maskSensitive = props.sensitiveVisible === false
  const flowPalette = useMemo(
    () =>
      chartSeriesColors(colors.series, colors.series.length * 2, colors.other),
    [colors]
  )
  const selectedId = activeFlowNode?.id ?? activeFlowLink?.target
  const flowData = useMemo(
    () =>
      buildDashboardFlowData(isLoading ? [] : (flowRows ?? []), metric, {
        role: flowRole,
        formatMetricValue:
          metric === 'quota'
            ? formatSpend
            : (value) => formatNumber(value, locale),
        selectedUsers,
        selectedNodes,
        activeNode: compact ? undefined : activeFlowNode,
        activeLink: compact ? undefined : activeFlowLink,
        routeNodeId: compact ? selectedId : undefined,
        visibleStages,
        topNodeLimit,
        overflowMode,
        maskSensitive,
        missingLabels: {
          token: t('API key not recorded'),
          user: t('Unknown user'),
          model: missingModelLabel(flowRows ?? [], t('Unknown model')),
          channel: t('Unknown channel'),
          group: t('Unknown group'),
          node: t('Unknown node'),
        },
        groupLabel: (group) => getGroupLabel(group, t),
        deletedTokenLabel: (tokenId) => t('Deleted ({{id}})', { id: tokenId }),
        otherNodeLabel: (kind) => t(FLOW_OTHER_NODE_LABEL_KEYS[kind]),
        colorPalette: flowPalette,
      }),
    [
      flowPalette,
      formatSpend,
      locale,
      flowRole,
      flowRows,
      isLoading,
      metric,
      overflowMode,
      activeFlowNode,
      activeFlowLink,
      compact,
      selectedId,
      selectedNodes,
      selectedUsers,
      topNodeLimit,
      visibleStages,
      maskSensitive,
      t,
    ]
  )
  const userFilterOptions = useMemo(
    () =>
      flowData.filterOptions.users.map((user) => ({
        label: `${user.label} · ${user.valueLabel}`,
        value: user.value,
      })),
    [flowData.filterOptions.users]
  )
  const nodeFilterStages = useMemo(
    () => visibleStages.filter((stage) => stage !== 'user'),
    [visibleStages]
  )
  const nodeFilterOptions = useMemo(
    () =>
      flowData.filterOptions.nodes.filter((option) => option.kind !== 'user'),
    [flowData.filterOptions.nodes]
  )
  const metricLabel = t(FLOW_METRIC_LABEL_KEYS[metric])
  // Explicit filters (the chips/dropdown control) narrow the rows that feed the
  // chart. They are intentionally independent from the click-to-highlight state
  // below so selecting a filter never dims a node, it removes unrelated rows.
  const toggleFlowNodeFilter = useCallback((filter: FlowNodeFilter) => {
    if (filter.kind === 'user') {
      setSelectedUsers((prev) => toggleSelectedValue(prev, filter.id))
      return
    }
    setSelectedNodes((prev) => toggleSelectedNodeFilter(prev, filter))
  }, [])
  const removeFlowNodeFilter = useCallback((filter: FlowNodeFilter) => {
    if (filter.kind === 'user') {
      setSelectedUsers((prev) => prev.filter((item) => item !== filter.id))
      return
    }
    const key = flowNodeFilterKey(filter)
    setSelectedNodes((prev) =>
      prev.filter((item) => flowNodeFilterKey(item) !== key)
    )
  }, [])
  const clearFlowNodeFilters = useCallback(() => {
    setSelectedNodes([])
  }, [])
  // Clicking a node only drives the highlight: keep every node/link on screen
  // but emphasize the full paths through the clicked node and dim the rest.
  // Clicking the active node again, or clicking empty space, clears it.
  const handleChartTap = useCallback((event: FlowChartPointerEvent) => {
    if (cancelledTap.current) return
    if (pane.current && pointerY.current !== null) {
      const bounds = pane.current.getBoundingClientRect()
      selectedPosition.current = {
        fraction: (pointerY.current - bounds.top) / bounds.height,
        scrollTop: scrollParent(pane.current).scrollTop,
      }
    }
    const datum = flowChartEventDatum(event)
    const filter = flowNodeFilterFromSankeyDatum(datum)
    if (filter) {
      setActiveFlowLink(undefined)
      setActiveFlowNode((prev) =>
        isSameFlowNodeFilter(prev, filter) ? undefined : filter
      )
      return
    }

    const source = flowSankeyDatumValue(datum, 'source')
    const target = flowSankeyDatumValue(datum, 'target')
    if (typeof source === 'string' && typeof target === 'string') {
      setActiveFlowNode(undefined)
      setActiveFlowLink((prev) =>
        prev && prev.source === source && prev.target === target
          ? undefined
          : { source, target }
      )
      return
    }

    setActiveFlowNode(undefined)
    setActiveFlowLink(undefined)
  }, [])
  const labelWidth = paneWidth
    ? flowLabelWidth(paneWidth, visibleStages.length)
    : undefined
  const { densestStage, ...chartSize } = getFlowChartSize(
    flowData.flow.nodes,
    labelWidth
  )
  const scrollable =
    !compact && paneWidth !== undefined && chartSize.minWidth > paneWidth
  const displayState = flowDisplayState({
    isLoading,
    isError,
    linkCount: flowData.flow.links.length,
    themeReady,
  })
  useLayoutEffect(() => {
    if (compact) {
      chartInstanceRef.current = null
      previousWidth.current = undefined
      selectedPosition.current = null
      return
    }
    // Measure only after the chart replaces the loader. Do not recenter on
    // a selection, a manual swipe or a background refresh.
    if (
      !paneWidth ||
      displayState !== 'chart' ||
      previousWidth.current === paneWidth
    ) {
      return
    }
    const container = pane.current
    if (!container) return
    const firstView = previousWidth.current === undefined
    previousWidth.current = paneWidth
    // During rotation the canvas can still report its old width. Use the
    // new content widths, excluding the padding on the scroll container.
    const maxLeft = chartSize.minWidth - Math.round(paneWidth)
    const columnWidth = chartSize.minWidth / visibleStages.length
    const kind =
      activeFlowNode?.kind ??
      flowData.flow.nodes.find((node) => node.id === activeFlowLink?.target)
        ?.kind
    if (!kind) {
      // Sparse starting columns can be blank for several screens. Bring
      // the tallest column just into view, keeping its incoming links.
      if (
        firstView &&
        maxLeft > 0 &&
        densestStage &&
        chartSize.height > window.innerHeight &&
        !container.scrollLeft
      ) {
        const index = visibleStages.indexOf(densestStage)
        if (index >= 0) {
          container.scrollLeft = Math.max(
            0,
            (index + 1) * columnWidth - paneWidth
          )
        }
      }
      return
    }
    const index = visibleStages.indexOf(kind)
    if (index < 0) return
    if (maxLeft > 0) {
      const center = (index + (activeFlowLink ? 0 : 0.5)) * columnWidth
      // In Chromium, restoring exactly at the right boundary after a pan
      // can swallow the next vertical swipe. Keep one pixel of end padding.
      container.scrollLeft = Math.min(
        maxLeft - 1,
        Math.max(0, center - paneWidth / 2)
      )
    }
    // Even when every column now fits, rotation reflows the controls above
    // the canvas. Reveal the tapped point unless the reader scrolled away.
    const position = selectedPosition.current
    if (!position) return
    const scroller = scrollParent(container)
    if (Math.abs(scroller.scrollTop - position.scrollTop) > 1) {
      selectedPosition.current = null
      return
    }
    const bounds = container.getBoundingClientRect()
    const y = bounds.top + bounds.height * position.fraction
    const frame = scroller.getBoundingClientRect()
    const visibleY = Math.max(frame.top + 20, Math.min(frame.bottom - 20, y))
    if (visibleY !== y) {
      scroller.scrollTop += y - visibleY
      position.scrollTop = scroller.scrollTop
    }
  }, [
    compact,
    paneWidth,
    displayState,
    chartSize.height,
    chartSize.minWidth,
    densestStage,
    activeFlowNode,
    activeFlowLink,
    visibleStages,
    flowData.flow.nodes,
  ])
  const chartTitle = t('Flow')
  const flowSpec = useMemo(
    () =>
      compact
        ? null
        : buildFlowSankeySpec(
            flowData.flow,
            chartTitle,
            formatSpend,
            {
              locale,
              quota: t('Spend'),
              tokens: t('Tokens'),
              requests: t('Requests'),
              share: t('Share'),
            },
            colors.text,
            colors.grid,
            colors.surface,
            labelWidth,
            scrollable
          ),
    [
      chartTitle,
      compact,
      flowData.flow,
      t,
      colors,
      formatSpend,
      locale,
      labelWidth,
      scrollable,
    ]
  )
  const chartKey = [
    metric,
    topNodeLimit,
    overflowMode,
    flowRole,
    activeFlowNode ? flowNodeFilterKey(activeFlowNode) : '',
    activeFlowLink
      ? `${activeFlowLink.source}\u0000${activeFlowLink.target}`
      : '',
    selectedNodes.map(flowNodeFilterKey).join(','),
    selectedUsers.join(','),
    visibleStages.join(','),
    maskSensitive ? 'masked' : 'plain',
    flowRows?.length ?? 0,
    resolvedTheme,
  ].join('-')
  const flowErrorMessage =
    flowError instanceof Error
      ? flowError.message
      : t('Please try again later.')
  const selected = flowData.flow.nodes.find((node) => node.id === selectedId)
  const stage =
    selected?.kind ??
    (visibleStages.includes(groupBy) ? groupBy : visibleStages[0])
  const shownTotal = flowData.flow.nodes.reduce(
    (sum, node) => (node.kind === stage ? sum + node.value : sum),
    0
  )
  const stageOptions = visibleStages.map((value) => ({
    value,
    label: t(FLOW_STAGE_LABEL_KEYS[value]),
  }))
  const activeFilters = selectedNodes.length + selectedUsers.length
  let chartContent = compact ? (
    <FlowRoutes
      graph={flowData.flow}
      stage={stage}
      stageLabels={FLOW_STAGE_LABEL_KEYS}
      metric={metric}
      selected={selected?.id}
      onSelect={(node) => {
        setGroupBy(stage)
        setActiveFlowLink(undefined)
        setActiveFlowNode(node ? { kind: node.kind, id: node.id } : undefined)
      }}
    />
  ) : (
    <VChart
      key={`flow-${chartKey}`}
      style={chartSize}
      spec={{
        ...flowSpec,
        theme: themeName,
        background: 'transparent',
      }}
      onReady={(instance: IVChart) => {
        chartInstanceRef.current = instance
      }}
      onPointerTap={handleChartTap}
    />
  )
  if (displayState === 'loading') {
    chartContent = (
      <div role='status'>
        <LoadingState />
      </div>
    )
  } else if (displayState === 'error') {
    chartContent = (
      <div className='flex h-full items-center justify-center p-4'>
        <Alert tone='danger' className='max-w-md'>
          <WarningCircleIcon />
          <AlertTitle>{t('Failed to load')}</AlertTitle>
          <AlertDescription>{flowErrorMessage}</AlertDescription>
        </Alert>
      </div>
    )
  } else if (displayState === 'empty') {
    chartContent = (
      <Empty className='h-full border-0 py-12'>
        <EmptyHeader>
          <EmptyMedia variant='icon'>
            <PathIcon />
          </EmptyMedia>
          <EmptyTitle>{t('No flow data available')}</EmptyTitle>
          <EmptyDescription>
            {flowData.summary[metric] === 0 &&
            Object.values(flowData.summary).some((value) => value > 0)
              ? t(
                  'This metric is zero for the current selection. Choose another metric to see the flow.'
                )
              : t('No data available')}
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  }

  const metrics = (
    <div className='flex min-w-0 flex-col gap-1.5 @max-sm/flow:w-full'>
      <div className={compact ? 'sr-only' : 'flex items-center gap-1.5'}>
        <span className='text-muted-foreground text-xs font-medium'>
          {t('Flow width metric')}
        </span>
        {!compact && (
          <ChartHelp label={t('Flow width metric')}>
            {t('Choose how flow widths are calculated.')}
          </ChartHelp>
        )}
      </div>
      <Tabs
        value={metric}
        onValueChange={(value) => setMetric(value as FlowMetric)}
        className='shrink-0'
      >
        <TabsList
          className={
            compact
              ? 'w-full group-data-horizontal/tabs:h-10'
              : '@max-sm/flow:w-full'
          }
          aria-label={t('Flow width metric')}
        >
          {FLOW_METRIC_OPTIONS.map((option) => {
            const Icon = option.icon
            return (
              <TabsTrigger
                key={option.value}
                value={option.value}
                className='gap-1.5 px-2.5 text-xs @max-xs/flow:px-1'
              >
                <Icon
                  data-icon='inline-start'
                  aria-hidden='true'
                  className='@max-[22rem]/flow:hidden'
                />
                {t(option.labelKey)}
              </TabsTrigger>
            )
          })}
        </TabsList>
      </Tabs>
    </div>
  )
  const options = (
    <>
      {' '}
      <div className='flex min-w-0 flex-col gap-1.5 @max-sm/flow:w-full'>
        <span className='text-muted-foreground text-xs font-medium'>
          {t('Display limit')}
        </span>
        <Tabs
          value={String(topNodeLimit)}
          onValueChange={(value) => setTopNodeLimit(Number(value))}
          className='shrink-0'
        >
          <TabsList
            className='@max-sm/flow:w-full'
            aria-label={t('Display limit')}
          >
            {FLOW_TOP_LIMIT_OPTIONS.map((limit) => (
              <TabsTrigger
                key={limit}
                value={String(limit)}
                className='px-2.5 text-xs'
              >
                {t('Top {{count}}', { count: limit })}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </div>
      <div className='flex min-w-0 flex-col gap-1.5 @max-sm/flow:w-full'>
        <span className='text-muted-foreground text-xs font-medium'>
          {t('Overflow items')}
        </span>
        <Tabs
          value={overflowMode}
          onValueChange={(value) => setOverflowMode(value as FlowOverflowMode)}
          className='shrink-0'
        >
          <TabsList
            className='@max-sm/flow:w-full'
            aria-label={t('Overflow items')}
          >
            {FLOW_OVERFLOW_MODE_OPTIONS.map((option) => (
              <TabsTrigger
                key={option.value}
                value={option.value}
                className='px-2.5 text-xs'
              >
                {t(option.labelKey)}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </div>
    </>
  )
  const nodes = (
    <FlowNodeFilterControl
      key={maskSensitive ? 'masked' : 'visible'}
      maskSensitive={maskSensitive}
      stages={nodeFilterStages}
      stageLabels={FLOW_STAGE_LABEL_KEYS}
      metricLabel={metricLabel}
      options={nodeFilterOptions}
      selectedNodes={selectedNodes.filter((node) =>
        visibleStages.includes(node.kind)
      )}
      onToggleNode={toggleFlowNodeFilter}
      onRemoveNode={removeFlowNodeFilter}
      onClearNodes={clearFlowNodeFilters}
    />
  )
  const users = (isAdmin || isLoading) && (
    <div
      className={cn(
        'flex min-w-0 items-center gap-2',
        !compact && isAdmin && 'w-64 max-w-96 grow'
      )}
    >
      {isAdmin && (
        <MultiSelect
          key={maskSensitive ? 'masked' : 'visible'}
          className='[&_[data-slot=combobox-chip-input][aria-expanded=false]]:min-w-4'
          disabled={maskSensitive}
          options={userFilterOptions}
          searchByLabel
          selected={selectedUsers}
          onChange={setSelectedUsers}
          placeholder={t('All users')}
          emptyText={t('No users')}
          maxVisibleChips={2}
          renderSelectedSummary={(values) =>
            values.length
              ? t('Selected users: {{number}}', {
                  number: formatNumber(values.length, locale),
                })
              : t('All users')
          }
        />
      )}
      {isLoading && (
        <CircleNotchIcon className='text-muted-foreground size-4 shrink-0 animate-spin' />
      )}
    </div>
  )
  const stageControls = (
    <TooltipProvider>
      <div
        className={
          compact
            ? 'grid grid-cols-2 gap-2 sm:grid-cols-3'
            : 'flex min-w-0 flex-wrap items-center gap-1 lg:justify-end'
        }
      >
        {stages.map((stage, index) => {
          const meta = FLOW_STAGE_META[stage]
          const visible = visibleStages.includes(stage)
          return (
            <Fragment key={stage}>
              {!compact && index > 0 && (
                <CaretRightIcon className='text-subtle-foreground size-3.5 shrink-0' />
              )}
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Toggle
                      variant='outline'
                      size={compact ? 'default' : 'sm'}
                      pressed={visible}
                      onPressedChange={() => toggleStage(stage)}
                      aria-label={t(meta.labelKey)}
                      aria-disabled={
                        visible && visibleStages.length <= MIN_VISIBLE_STAGES
                      }
                      className={cn(
                        'shrink-0',
                        compact && 'w-full min-w-0 text-xs',
                        !visible && 'text-muted-foreground'
                      )}
                    />
                  }
                >
                  {!visible && <EyeSlashIcon className='size-3' />}
                  {t(meta.labelKey)}
                </TooltipTrigger>
                <TooltipContent>{t(meta.descKey)}</TooltipContent>
              </Tooltip>
            </Fragment>
          )
        })}
      </div>
    </TooltipProvider>
  )
  return (
    <div className='@container/flow flex min-w-0 flex-col gap-3'>
      {compact ? (
        <div className='grid min-w-0 gap-2 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] sm:items-start'>
          {metrics}
          <Collapsible className='sm:contents'>
            <div className='grid grid-cols-2 items-center gap-2 sm:min-h-10'>
              <Select
                items={stageOptions}
                value={stage}
                onValueChange={(next) => {
                  if (!next || next === stage) return
                  setGroupBy(next)
                  setActiveFlowLink(undefined)
                  setActiveFlowNode(undefined)
                }}
              >
                <SelectTrigger aria-label={t('Group by')} className='w-full'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {stageOptions.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <CollapsibleTrigger
                aria-label={t('Flow settings')}
                render={
                  <Button
                    type='button'
                    variant='outline'
                    className='group min-w-0 gap-1.5'
                  />
                }
              >
                <SlidersHorizontalIcon />
                {t('Settings')}
                {activeFilters > 0 && (
                  <span className='text-signal text-xs'>
                    {formatNumber(activeFilters, locale)}
                  </span>
                )}
                <CaretDownIcon className='group-aria-expanded:rotate-180' />
              </CollapsibleTrigger>
            </div>
            <CollapsibleContent className='bg-card mt-2 grid gap-3 rounded-lg border p-3 sm:col-span-full sm:mt-0 sm:grid-cols-2 [&_[data-slot=tabs-list]]:w-full'>
              {options}
              {nodes}
              {users}
              <div className='space-y-1.5'>
                <div className='text-muted-foreground text-xs font-medium'>
                  {t('Visible stages')}
                </div>
                {stageControls}
              </div>
            </CollapsibleContent>
          </Collapsible>
        </div>
      ) : (
        <div className='flex min-w-0 flex-wrap items-end gap-2'>
          {metrics}
          {options}
          <div className='flex max-w-full min-w-0 flex-auto flex-wrap items-end gap-2'>
            {nodes}
            {users}
          </div>
        </div>
      )}
      <div className='bg-card overflow-hidden rounded-lg border'>
        <div className='bg-muted/20 flex w-full flex-col gap-2 border-b px-4 py-3 sm:px-5 lg:flex-row lg:items-center lg:justify-between'>
          <div className='flex min-w-0 items-center gap-2'>
            <IconBadge tone='neutral' size='sm'>
              <GitBranchIcon />
            </IconBadge>
            <h2 className='text-ui font-semibold'>
              {compact ? metricLabel : chartTitle}
            </h2>
            {compact ? (
              <ChartHelp label={t('Flow')}>
                {t(
                  'Choose a stage to group the flow. Tap a row to see its routes. Each share uses the displayed total.'
                )}
              </ChartHelp>
            ) : (
              <ChartHelp label={t('Show or hide flow columns')}>
                {t(
                  'The wider the band, the greater the flow. Select a node or link to trace its path. Click a stage to show or hide that column.'
                )}
              </ChartHelp>
            )}
            {compact && displayState === 'chart' && (
              <span className='ms-auto min-w-0 text-end font-mono text-sm font-semibold wrap-anywhere tabular-nums'>
                {metric === 'quota'
                  ? formatSpend(shownTotal)
                  : formatNumber(shownTotal, locale)}
              </span>
            )}
          </div>
          {!compact && stageControls}
        </div>
        {scrollable && displayState === 'chart' && (
          <p className='text-muted-foreground px-4 pt-2 text-xs'>
            {t('Scroll horizontally to follow the flow.')}
          </p>
        )}
        <div
          ref={pane}
          onPointerDownCapture={(event) => {
            if (compact) return
            cancelledTap.current = false
            pointerY.current = event.clientY
          }}
          onPointerCancelCapture={clearFlowHover}
          onScroll={clearFlowHover}
          onTouchEnd={() => {
            // Touch events can still reach the canvas after the last scroll.
            if (cancelledTap.current) clearFlowHover()
          }}
          onTouchCancel={clearFlowHover}
          role='group'
          aria-label={chartTitle}
          className={cn(
            !compact && 'p-2',
            displayState === 'chart' &&
              !compact &&
              'visible-scrollbar min-w-0 overflow-x-auto [overflow-anchor:none]',
            displayState !== 'chart' && 'min-h-36'
          )}
        >
          {chartContent}
        </div>
      </div>
    </div>
  )
}
