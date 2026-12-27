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
import { CaretDownIcon } from '@phosphor-icons/react'
import { useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { Progress } from '@/components/ui/progress'
import {
  formatChartSpend,
  formatModelShare,
} from '@/features/dashboard/lib/charts'
import type {
  DashboardFlowGraph,
  DashboardFlowNode,
  DashboardFlowRoute,
  FlowMetric,
  FlowNodeKind,
} from '@/features/dashboard/types'
import { toIntlLocale } from '@/i18n/languages'
import { scrollParent } from '@/lib/dom-utils'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

const ROUTES_PER_PAGE = 3

interface FlowRoutesProps {
  graph: DashboardFlowGraph
  stage: FlowNodeKind
  stageLabels: Record<FlowNodeKind, string>
  metric: FlowMetric
  selected?: string
  onSelect: (node?: DashboardFlowNode) => void
}

export function FlowRoutes({
  graph,
  stage,
  stageLabels,
  metric,
  selected,
  onSelect,
}: FlowRoutesProps) {
  const { i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const pressed = useRef<{ button: HTMLButtonElement; top: number } | null>(
    null
  )
  // Closing a long route list above the next row can move that row several
  // screens away. Anchor only explicit activations, never a data refresh.
  useLayoutEffect(() => {
    const target = pressed.current
    pressed.current = null
    if (!selected || !target?.button.isConnected) return
    const { button, top } = target
    const scroller = scrollParent(button)
    const viewport = scroller.getBoundingClientRect()
    const row = button.getBoundingClientRect()
    const middle = viewport.top + (viewport.height - row.height) / 2
    const position = Math.max(viewport.top, Math.min(top, middle))
    scroller.scrollTop += row.top - position
  }, [selected])

  const nodes = graph.nodes.filter((node) => node.kind === stage)
  const byId = new Map(graph.nodes.map((node) => [node.id, node]))
  const formatValue = (value: number) =>
    metric === 'quota'
      ? formatChartSpend(value, locale)
      : formatNumber(value, locale)

  return (
    <div className='divide-y'>
      {nodes.map((node) => {
        const open = node.id === selected
        return (
          <Collapsible
            key={node.id}
            open={open}
            onOpenChange={(next) => onSelect(next ? node : undefined)}
          >
            <CollapsibleTrigger
              onClickCapture={(event) => {
                const button = event.currentTarget
                pressed.current = open
                  ? null
                  : { button, top: button.getBoundingClientRect().top }
              }}
              className='group hover:bg-muted/40 flex w-full min-w-0 items-center gap-3 px-4 py-3 text-start focus-visible:-outline-offset-2'
            >
              <span className='grid min-w-0 flex-1 gap-1.5'>
                <span
                  className={cn(
                    'text-ui font-medium wrap-anywhere',
                    open && 'text-signal'
                  )}
                >
                  {node.label}
                </span>
                <span className='flex flex-wrap justify-between gap-x-3 font-mono text-xs tabular-nums'>
                  <span className='wrap-anywhere'>
                    {formatValue(node.value)}
                  </span>
                  <span className='text-muted-foreground'>
                    {formatModelShare(node.share, 1, locale)}
                  </span>
                </span>
                <Progress
                  aria-hidden='true'
                  value={node.share * 100}
                  className='[&_[data-slot=progress-indicator]]:bg-current'
                  style={{ color: node.color }}
                />
              </span>
              <CaretDownIcon className='text-muted-foreground size-4 shrink-0 group-aria-expanded:rotate-180' />
            </CollapsibleTrigger>
            <CollapsibleContent>
              {open && graph.routes && (
                <RouteDetails
                  routes={graph.routes}
                  byId={byId}
                  stageLabels={stageLabels}
                  metric={metric}
                  node={node}
                />
              )}
            </CollapsibleContent>
          </Collapsible>
        )
      })}
    </div>
  )
}

interface RouteDetailsProps {
  routes: DashboardFlowRoute[]
  byId: Map<string, DashboardFlowNode>
  stageLabels: FlowRoutesProps['stageLabels']
  metric: FlowMetric
  node: DashboardFlowNode
}

function RouteDetails({
  routes,
  byId,
  stageLabels,
  metric,
  node,
}: RouteDetailsProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [limit, setLimit] = useState(ROUTES_PER_PAGE)
  return (
    <div className='bg-muted/30 space-y-3 px-4 py-3 text-xs'>
      <dl className='flex flex-wrap gap-x-5 gap-y-2'>
        {metric !== 'quota' && (
          <div>
            <dt className='text-muted-foreground'>{t('Spend')}</dt>
            <dd className='font-mono tabular-nums'>
              {formatChartSpend(node.quota, locale)}
            </dd>
          </div>
        )}
        {metric !== 'tokens' && (
          <div>
            <dt className='text-muted-foreground'>{t('Tokens')}</dt>
            <dd className='font-mono tabular-nums'>
              {formatNumber(node.tokens, locale)}
            </dd>
          </div>
        )}
        {metric !== 'requests' && (
          <div>
            <dt className='text-muted-foreground'>{t('Requests')}</dt>
            <dd className='font-mono tabular-nums'>
              {formatNumber(node.requests, locale)}
            </dd>
          </div>
        )}
      </dl>
      <ol aria-label={t('Routes')} className='divide-y'>
        {routes.slice(0, limit).map((route) => (
          <li
            key={JSON.stringify(route.nodeIds)}
            className='space-y-2 py-3 last:pb-0'
          >
            {routes.length > 1 && (
              <div className='flex flex-wrap justify-between gap-2 font-medium'>
                <span>{t('Route')}</span>
                <span className='font-mono tabular-nums'>
                  {metric === 'quota'
                    ? formatChartSpend(route[metric], locale)
                    : formatNumber(route[metric], locale)}
                </span>
              </div>
            )}
            <dl>
              {route.nodeIds.map((id) => {
                const point = byId.get(id)
                if (!point) return null
                return (
                  <div
                    key={id}
                    className='group relative grid grid-cols-[36%_1fr] items-start gap-2 py-1 ps-4'
                  >
                    <span
                      className='bg-border absolute start-1 top-0 h-full w-px group-first:top-3 group-first:bottom-0 group-first:h-auto group-last:h-3'
                      aria-hidden='true'
                    />
                    <span
                      className={cn(
                        'bg-subtle-foreground absolute start-px top-2.5 size-1.5 rounded-full',
                        node.id === point.id && 'bg-primary'
                      )}
                      aria-hidden='true'
                    />
                    <dt className='text-muted-foreground wrap-anywhere'>
                      {t(stageLabels[point.kind])}
                    </dt>
                    <dd
                      className={cn(
                        'text-end wrap-anywhere',
                        node.id === point.id && 'text-signal font-medium'
                      )}
                    >
                      {point.label}
                    </dd>
                  </div>
                )
              })}
            </dl>
          </li>
        ))}
      </ol>
      {routes.length > limit && (
        <Button
          variant='outline'
          type='button'
          className='w-full'
          onClick={() => setLimit((n) => n + ROUTES_PER_PAGE)}
        >
          {t('Show more routes')}
        </Button>
      )}
    </div>
  )
}
