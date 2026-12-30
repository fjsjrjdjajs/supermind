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
import { sankeyLayout } from '@visactor/vchart/esm/data/transforms/sankey'
import { describe, expect, test } from 'vitest'

import { formatLogQuota } from '@/lib/format'

import type { FlowNodeKind, FlowQuotaDataItem } from '../types'
import {
  buildDashboardFlowData,
  buildFlowFilterOptions,
  buildFlowSankeySpec,
  flowLabelWidth,
  getFlowChartSize,
  getFlowStages,
  resolveVisibleStages,
} from './flow'

const rows: FlowQuotaDataItem[] = [
  {
    user_id: 1,
    username: 'alice',
    node_name: 'node-a',
    token_id: 11,
    token_name: 'primary',
    use_group: 'vip',
    channel_id: 101,
    channel_name: 'east',
    model_name: 'gpt-4.1',
    quota: 100,
    token_used: 40,
    count: 2,
  },
  {
    user_id: 1,
    username: 'alice',
    node_name: 'node-a',
    token_id: 11,
    token_name: 'primary',
    use_group: 'vip',
    channel_id: 102,
    channel_name: 'west',
    model_name: 'gpt-4.1',
    quota: 50,
    token_used: 20,
    count: 1,
  },
  {
    user_id: 2,
    username: 'bob',
    node_name: 'node-b',
    token_id: 22,
    token_name: 'backup',
    use_group: 'default',
    channel_id: 101,
    channel_name: 'east',
    model_name: 'claude-4-sonnet',
    quota: 70,
    token_used: 30,
    count: 3,
  },
]

const topLimitRows: FlowQuotaDataItem[] = [
  {
    user_id: 1,
    username: 'alpha',
    use_group: 'vip',
    channel_id: 201,
    channel_name: 'channel-a',
    model_name: 'model-a',
    quota: 100,
    token_used: 1_000,
    count: 1,
  },
  {
    user_id: 2,
    username: 'beta',
    use_group: 'default',
    channel_id: 202,
    channel_name: 'channel-b',
    model_name: 'model-b',
    quota: 80,
    token_used: 10,
    count: 20,
  },
  {
    user_id: 3,
    username: 'gamma',
    use_group: 'free',
    channel_id: 203,
    channel_name: 'channel-c',
    model_name: 'model-c',
    quota: 10,
    token_used: 2_000,
    count: 5,
  },
]

describe('dashboard flow data', () => {
  test('traces only recorded routes through a shared model and coalesces identical visible paths', () => {
    const shared = { ...rows[2], model_name: rows[0].model_name }
    const result = buildDashboardFlowData(
      [rows[0], rows[1], shared],
      'requests',
      {
        role: 'root',
        visibleStages: ['user', 'model', 'channel'],
        routeNodeId: 'model:gpt-4.1',
      }
    )
    expect(result.flow.routes).toEqual(
      expect.arrayContaining([
        {
          nodeIds: ['user:1', 'model:gpt-4.1', 'channel:101'],
          requests: 2,
          tokens: 40,
          quota: 100,
        },
        {
          nodeIds: ['user:1', 'model:gpt-4.1', 'channel:102'],
          requests: 1,
          tokens: 20,
          quota: 50,
        },
        {
          nodeIds: ['user:2', 'model:gpt-4.1', 'channel:101'],
          requests: shared.count,
          tokens: 30,
          quota: 70,
        },
      ])
    )
    expect(result.flow.routes).toHaveLength(3)

    const hidden = buildDashboardFlowData([rows[0], rows[1], shared], 'quota', {
      role: 'root',
      visibleStages: ['user', 'model'],
      activeLink: { source: 'user:1', target: 'model:gpt-4.1' },
      routeNodeId: 'model:gpt-4.1',
    })
    expect(hidden.flow.routes).toEqual([
      {
        nodeIds: ['user:1', 'model:gpt-4.1'],
        requests: 3,
        tokens: 60,
        quota: 150,
      },
      {
        nodeIds: ['user:2', 'model:gpt-4.1'],
        requests: shared.count,
        tokens: 30,
        quota: 70,
      },
    ])
  })

  test('the route breakdown follows the display limit, Other buckets and zero-cost metric', () => {
    const input = [rows[0], rows[1], { ...rows[2], quota: 0, count: 1 }]
    const options = {
      role: 'admin' as const,
      visibleStages: ['user', 'model'] as FlowNodeKind[],
      topNodeLimit: 1,
      routeNodeId: 'model:__other__',
    }
    const result = buildDashboardFlowData(input, 'requests', options)
    expect(result.flow.routes).toEqual([
      {
        nodeIds: ['user:__other__', 'model:__other__'],
        requests: 1,
        tokens: 30,
        quota: 0,
      },
    ])
    expect(
      buildDashboardFlowData(input, 'quota', options).flow.routes ?? []
    ).toHaveLength(0)
    expect(
      buildDashboardFlowData(input, 'requests', {
        ...options,
        overflowMode: 'hide',
      }).flow.routes ?? []
    ).toHaveLength(0)
  })

  test('omits empty key stages and reconnects the remaining selected stages', () => {
    const noKeys = rows.map((row) => ({ ...row, token_id: 0, token_name: ' ' }))
    const result = buildDashboardFlowData(noKeys, 'requests', {
      role: 'user',
      visibleStages: ['token', 'model'],
    })
    expect(result.summary.requests).toBe(6)
    expect(result.flow.links.map((link) => link.value)).toEqual([3, 3])
    expect(
      result.filterOptions.nodes.some((node) => node.kind === 'token')
    ).toBe(false)
    expect(
      buildFlowFilterOptions(noKeys).nodes.some((node) => node.kind === 'token')
    ).toBe(false)
  })

  test('keeps an explicit key filter when a selected user has no keys, until it is cleared', () => {
    const mixed = [rows[0], { ...rows[2], token_id: 0, token_name: '' }]
    const selectedUsers = ['user:2']
    const selectedNodes = [{ kind: 'token' as const, id: 'token:11' }]
    const selected = buildDashboardFlowData(mixed, 'requests', {
      role: 'root',
      selectedUsers,
      selectedNodes,
    })
    expect(selected.summary.requests).toBe(0)
    expect(selected.flow.links).toHaveLength(0)
    expect(
      getFlowStages('root', mixed, { selectedUsers, selectedNodes })
    ).toContain('token')
    const cleared = buildDashboardFlowData(mixed, 'requests', {
      role: 'root',
      selectedUsers,
    })
    expect(cleared.summary.requests).toBe(3)
    expect(getFlowStages('root', mixed, { selectedUsers })).not.toContain(
      'token'
    )
    const manuallyHidden = buildDashboardFlowData(mixed, 'requests', {
      role: 'root',
      selectedUsers,
      selectedNodes,
      visibleStages: ['group', 'model'],
    })
    expect(manuallyHidden.summary.requests).toBe(3)
    expect(
      manuallyHidden.flow.nodes.some((node) => node.kind === 'token')
    ).toBe(false)
  })

  test('restores a name-only key when the selected user changes', () => {
    const mixed = [
      { ...rows[0], token_id: 0, token_name: ' ' },
      { ...rows[2], token_id: 0, token_name: 'backup' },
    ]
    const build = (selectedUsers: string[]) =>
      buildDashboardFlowData(mixed, 'requests', { role: 'root', selectedUsers })
    expect(
      build(['user:1']).flow.nodes.some((node) => node.kind === 'token')
    ).toBe(false)
    expect(
      build([])
        .flow.nodes.filter((node) => node.kind === 'token')
        .map((node) => node.label)
        .sort()
    ).toEqual(['API key not recorded', 'backup'])
  })

  test('removes a keyless stage after filtering by model and keeps the selected key filter removable', () => {
    const mixed = [{ ...rows[0], token_id: 0, token_name: '' }, rows[2]]
    const filter = [{ kind: 'model' as const, id: 'model:gpt-4.1' }]
    const byModel = buildDashboardFlowData(mixed, 'requests', {
      role: 'root',
      selectedNodes: filter,
    })
    expect(byModel.flow.nodes.some((node) => node.kind === 'token')).toBe(false)
    expect(
      byModel.filterOptions.nodes.some((node) => node.kind === 'token')
    ).toBe(false)
    expect(byModel.summary.requests).toBe(2)
    expect(byModel.flow.links.map((item) => item.value)).toEqual([2, 2, 2, 2])
    const keyed = buildDashboardFlowData(mixed, 'requests', {
      role: 'root',
      selectedNodes: [{ kind: 'token', id: 'token#missing' }],
    })
    expect(keyed.summary.requests).toBe(2)
    expect(keyed.flow.nodes.some((node) => node.kind === 'token')).toBe(true)
    expect(
      keyed.filterOptions.nodes.filter((node) => node.kind === 'token')
    ).toHaveLength(2)
  })

  test('keeps the minimum pair in role order and restores the requested columns', () => {
    const requested: FlowNodeKind[] = ['token', 'model']
    const noKeys = rows.map((row) => ({ ...row, token_id: 0, token_name: '' }))
    const columns = (data: FlowQuotaDataItem[]) =>
      resolveVisibleStages(getFlowStages('root', data), requested)
    expect(columns(rows)).toEqual(['token', 'model'])
    expect(columns(noKeys)).toEqual(['user', 'model'])
    expect(columns([{ ...rows[0], token_name: '' }])).toEqual([
      'token',
      'model',
    ])
    expect(getFlowStages('admin', rows)).toEqual([
      'user',
      'group',
      'model',
      'channel',
    ])
  })

  test('translates the group in the diagram and filter without changing its ID', () => {
    const result = buildDashboardFlowData([rows[2]], 'quota', {
      role: 'user',
      groupLabel: () => 'Основная группа',
    })
    expect(
      result.flow.nodes.find((node) => node.kind === 'group')
    ).toMatchObject({
      id: 'group:default',
      label: 'Основная группа',
    })
    expect(
      result.filterOptions.nodes.find((node) => node.kind === 'group')
    ).toMatchObject({
      value: 'group:default',
      label: 'Основная группа',
    })
  })

  test('distinguishes missing key IDs from named and deleted keys in the graph and filters', () => {
    const result = buildDashboardFlowData(
      [
        rows[0],
        { ...rows[1], token_id: 0, token_name: '' },
        { ...rows[2], token_name: '' },
      ],
      'quota',
      {
        role: 'user',
        missingLabels: { token: 'API-ключ не указан' },
        deletedTokenLabel: (id) => `Deleted (${id})`,
      }
    )

    for (const options of [result.flow.nodes, result.filterOptions.nodes]) {
      expect(
        options
          .filter((node) => node.kind === 'token')
          .map((node) => node.label)
          .sort()
      ).toEqual(['Deleted (22)', 'primary', 'API-ключ не указан'].sort())
    }
    expect(result.summary.quota).toBe(220)
  })

  test('translating a missing key does not change which tied key survives a top limit', () => {
    const tied = [
      { ...rows[0], token_name: 'API key team' },
      { ...rows[0], token_id: 0, token_name: '' },
    ]
    const topKey = (label: string) =>
      buildDashboardFlowData(tied, 'requests', {
        role: 'user',
        missingLabels: { token: label },
        topNodeLimit: 1,
        overflowMode: 'hide',
      }).flow.nodes.find((node) => node.kind === 'token')?.id

    const key = topKey('API key not recorded')
    expect(key).toBeDefined()
    expect(key).toBe(topKey('API-ключ не указан'))
  })

  test('keeps literal names separate from missing values, numeric IDs and aggregate labels', () => {
    const data = [
      {
        node_name: 'default-node',
        token_id: 7,
        use_group: '__other__',
        quota: 4,
      },
      { token_name: '7', use_group: 'unknown', quota: 2 },
      { quota: 1 },
    ]
    const { flow } = buildDashboardFlowData(data, 'quota', { role: 'root' })
    for (const [kind, count] of [
      ['group', 3],
      ['node', 2],
      ['token', 3],
    ] as const) {
      expect(flow.nodes.filter((node) => node.kind === kind)).toHaveLength(
        count
      )
    }

    const masked = buildDashboardFlowData(data, 'quota', {
      role: 'root',
      topNodeLimit: 1,
      overflowMode: 'aggregate',
      maskSensitive: true,
    }).flow
    expect(
      masked.nodes
        .filter((node) => node.kind === 'group')
        .map((node) => node.label)
        .sort()
    ).toEqual(['Other groups', '••••'])
    expect(
      masked.links.flatMap((link) => [link.sourceLabel, link.targetLabel])
    ).not.toContain('__other__')
  })

  test('builds normal user token-group-model flow', () => {
    const result = buildDashboardFlowData(rows.slice(0, 2), 'quota', {
      role: 'user',
    })

    expect(result.summary.quota).toBe(150)
    expect(result.summary.tokens).toBe(60)
    expect(result.summary.requests).toBe(3)
    expect(
      result.flow.links.map((link) => [link.source, link.target, link.value])
    ).toEqual([
      ['group:vip', 'model:gpt-4.1', 150],
      ['token:11', 'group:vip', 150],
    ])
    expect(result.flow.nodes.some((node) => node.kind === 'channel')).toBe(
      false
    )
  })

  test('builds admin user-group-model-channel flow', () => {
    const result = buildDashboardFlowData(rows, 'quota', {
      role: 'admin',
    })

    expect(
      result.flow.links.map((link) => [link.source, link.target, link.value])
    ).toEqual([
      ['group:default', 'model:claude-4-sonnet', 70],
      ['group:vip', 'model:gpt-4.1', 150],
      ['model:claude-4-sonnet', 'channel:101', 70],
      ['model:gpt-4.1', 'channel:101', 100],
      ['model:gpt-4.1', 'channel:102', 50],
      ['user:1', 'group:vip', 150],
      ['user:2', 'group:default', 70],
    ])
  })

  test('builds root user-node-token-group-model-channel flow', () => {
    const result = buildDashboardFlowData(rows, 'requests', {
      role: 'root',
    })

    expect(
      result.flow.links.map((link) => [link.source, link.target, link.value])
    ).toEqual([
      ['group:default', 'model:claude-4-sonnet', 3],
      ['group:vip', 'model:gpt-4.1', 3],
      ['model:claude-4-sonnet', 'channel:101', 3],
      ['model:gpt-4.1', 'channel:101', 2],
      ['model:gpt-4.1', 'channel:102', 1],
      ['node:node-a', 'token:11', 3],
      ['node:node-b', 'token:22', 3],
      ['token:11', 'group:vip', 3],
      ['token:22', 'group:default', 3],
      ['user:1', 'node:node-a', 3],
      ['user:2', 'node:node-b', 3],
    ])
  })

  test('filters by selected users', () => {
    const result = buildDashboardFlowData(rows, 'quota', {
      role: 'admin',
      selectedUsers: ['user:2'],
    })

    expect(result.summary.quota).toBe(70)
    expect(
      result.flow.links.map((link) => [link.source, link.target, link.value])
    ).toEqual([
      ['group:default', 'model:claude-4-sonnet', 70],
      ['model:claude-4-sonnet', 'channel:101', 70],
      ['user:2', 'group:default', 70],
    ])
  })

  test('filters rows by selected flow nodes', () => {
    const result = buildDashboardFlowData(rows, 'quota', {
      role: 'admin',
      selectedNodes: [{ kind: 'model', id: 'model:gpt-4.1' }],
    })

    expect(result.summary.quota).toBe(150)
    expect(
      result.flow.links.map((link) => [link.source, link.target, link.value])
    ).toEqual([
      ['group:vip', 'model:gpt-4.1', 150],
      ['model:gpt-4.1', 'channel:101', 100],
      ['model:gpt-4.1', 'channel:102', 50],
      ['user:1', 'group:vip', 150],
    ])
  })

  test('combines node filters with OR inside a column and AND across columns', () => {
    const sameColumn = buildDashboardFlowData(rows, 'quota', {
      role: 'admin',
      selectedNodes: [
        { kind: 'model', id: 'model:gpt-4.1' },
        { kind: 'model', id: 'model:claude-4-sonnet' },
      ],
    })
    const crossColumn = buildDashboardFlowData(rows, 'quota', {
      role: 'admin',
      selectedNodes: [
        { kind: 'model', id: 'model:gpt-4.1' },
        { kind: 'channel', id: 'channel:101' },
      ],
    })

    expect(sameColumn.summary.quota).toBe(220)
    expect(crossColumn.summary.quota).toBe(100)
    expect(
      crossColumn.flow.links.map((link) => [
        link.source,
        link.target,
        link.value,
      ])
    ).toEqual([
      ['group:vip', 'model:gpt-4.1', 100],
      ['model:gpt-4.1', 'channel:101', 100],
      ['user:1', 'group:vip', 100],
    ])
  })

  test('combines user and node filters', () => {
    const result = buildDashboardFlowData(rows, 'quota', {
      role: 'admin',
      selectedUsers: ['user:1'],
      selectedNodes: [{ kind: 'channel', id: 'channel:101' }],
    })

    expect(result.summary.quota).toBe(100)
    expect(
      result.flow.links.map((link) => [link.source, link.target, link.value])
    ).toEqual([
      ['group:vip', 'model:gpt-4.1', 100],
      ['model:gpt-4.1', 'channel:101', 100],
      ['user:1', 'group:vip', 100],
    ])
  })

  test('reconnects links when a middle stage is hidden', () => {
    const result = buildDashboardFlowData(rows, 'quota', {
      role: 'admin',
      visibleStages: ['user', 'model', 'channel'],
    })

    expect(
      result.flow.links.map((link) => [link.source, link.target, link.value])
    ).toEqual([
      ['model:claude-4-sonnet', 'channel:101', 70],
      ['model:gpt-4.1', 'channel:101', 100],
      ['model:gpt-4.1', 'channel:102', 50],
      ['user:1', 'model:gpt-4.1', 150],
      ['user:2', 'model:claude-4-sonnet', 70],
    ])
    expect(result.flow.nodes.some((node) => node.kind === 'group')).toBe(false)
  })

  test('ignores stage filters that would leave fewer than two columns', () => {
    const result = buildDashboardFlowData(rows.slice(0, 2), 'quota', {
      role: 'user',
      visibleStages: ['model'],
    })

    expect(
      result.flow.links.map((link) => [link.source, link.target, link.value])
    ).toEqual([
      ['group:vip', 'model:gpt-4.1', 150],
      ['token:11', 'group:vip', 150],
    ])
  })

  test('builds user filter options with stable values', () => {
    const options = buildFlowFilterOptions(rows, 'quota')

    expect(
      options.users.map((user) => [user.value, user.label, user.valueLabel])
    ).toEqual([
      ['user:1', 'alice', '150'],
      ['user:2', 'bob', '70'],
    ])
    expect(options.users[0].color).not.toBe(options.users[1].color)
  })

  test('builds node filter options without applying top limits', () => {
    const result = buildDashboardFlowData(topLimitRows, 'quota', {
      role: 'admin',
      topNodeLimit: 1,
      overflowMode: 'aggregate',
    })

    expect(
      result.filterOptions.nodes.some(
        (option) => option.kind === 'model' && option.value === 'model:model-c'
      )
    ).toBe(true)
    expect(
      result.filterOptions.nodes
        .filter((option) => option.kind === 'model')
        .map((option) => [option.value, option.valueLabel])
    ).toEqual([
      ['model:model-a', '100'],
      ['model:model-b', '80'],
      ['model:model-c', '10'],
    ])
  })

  test('facets node filter options by selected nodes from other columns', () => {
    const result = buildDashboardFlowData(rows, 'quota', {
      role: 'root',
      selectedNodes: [{ kind: 'node', id: 'node:node-a' }],
    })
    const nodeOptions = result.filterOptions.nodes

    expect(
      nodeOptions
        .filter((option) => option.kind === 'node')
        .map((option) => [option.value, option.valueLabel])
    ).toEqual([
      ['node:node-a', '150'],
      ['node:node-b', '70'],
    ])
    expect(
      nodeOptions
        .filter((option) => option.kind === 'token')
        .map((option) => [option.value, option.valueLabel])
    ).toEqual([['token:11', '150']])
    expect(
      nodeOptions
        .filter((option) => option.kind === 'channel')
        .map((option) => [option.value, option.valueLabel])
    ).toEqual([
      ['channel:101', '100'],
      ['channel:102', '50'],
    ])
  })

  test('keeps same-column node options available for OR filtering', () => {
    const result = buildDashboardFlowData(rows, 'quota', {
      role: 'admin',
      selectedNodes: [{ kind: 'model', id: 'model:gpt-4.1' }],
    })

    expect(
      result.filterOptions.nodes
        .filter((option) => option.kind === 'model')
        .map((option) => [option.value, option.valueLabel])
    ).toEqual([
      ['model:gpt-4.1', '150'],
      ['model:claude-4-sonnet', '70'],
    ])
    expect(
      result.filterOptions.nodes
        .filter((option) => option.kind === 'channel')
        .map((option) => [option.value, option.valueLabel])
    ).toEqual([
      ['channel:101', '100'],
      ['channel:102', '50'],
    ])
  })

  test('combines user filters with faceted node filter options', () => {
    const result = buildDashboardFlowData(rows, 'quota', {
      role: 'root',
      selectedUsers: ['user:1'],
      selectedNodes: [{ kind: 'channel', id: 'channel:101' }],
    })

    expect(result.summary.quota).toBe(100)
    expect(
      result.filterOptions.nodes
        .filter((option) => option.kind === 'model')
        .map((option) => [option.value, option.valueLabel])
    ).toEqual([['model:gpt-4.1', '100']])
    expect(
      result.filterOptions.nodes
        .filter((option) => option.kind === 'channel')
        .map((option) => [option.value, option.valueLabel])
    ).toEqual([
      ['channel:101', '100'],
      ['channel:102', '50'],
    ])
  })

  test('aggregates overflow nodes into per-column Other buckets', () => {
    const result = buildDashboardFlowData(topLimitRows, 'quota', {
      role: 'admin',
      topNodeLimit: 2,
      overflowMode: 'aggregate',
      otherNodeLabel: (kind) => `Other ${kind}`,
    })
    const nodeIds = new Set(result.flow.nodes.map((node) => node.id))
    const otherUser = result.flow.nodes.find(
      (node) => node.id === 'user:__other__'
    )
    const otherFirstStepLink = result.flow.links.find(
      (link) =>
        link.source === 'user:__other__' && link.target === 'group:__other__'
    )
    const firstStepTotal = result.flow.links
      .filter((link) => link.source.startsWith('user:'))
      .reduce((sum, link) => sum + link.value, 0)

    expect(result.summary.quota).toBe(190)
    expect(firstStepTotal).toBe(190)
    expect(otherUser?.label).toBe('Other user')
    expect(otherFirstStepLink?.value).toBe(10)
    expect(nodeIds.has('user:3')).toBe(false)
    expect(nodeIds.has('group:free')).toBe(false)
    expect(nodeIds.has('model:model-c')).toBe(false)
    expect(nodeIds.has('channel:203')).toBe(false)
    expect(nodeIds.has('user:__other__')).toBe(true)
    expect(nodeIds.has('group:__other__')).toBe(true)
    expect(nodeIds.has('model:__other__')).toBe(true)
    expect(nodeIds.has('channel:__other__')).toBe(true)
  })

  test('hides overflow paths when overflow mode is hide', () => {
    const result = buildDashboardFlowData(topLimitRows, 'quota', {
      role: 'admin',
      topNodeLimit: 2,
      overflowMode: 'hide',
      otherNodeLabel: (kind) => `Other ${kind}`,
    })
    const nodeIds = new Set(result.flow.nodes.map((node) => node.id))
    const firstStepTotal = result.flow.links
      .filter((link) => link.source.startsWith('user:'))
      .reduce((sum, link) => sum + link.value, 0)

    expect(result.summary.quota).toBe(190)
    expect(firstStepTotal).toBe(180)
    expect(nodeIds.has('user:3')).toBe(false)
    expect(nodeIds.has('user:__other__')).toBe(false)
    expect(nodeIds.has('model:__other__')).toBe(false)
  })

  test('ranks top nodes using the selected flow metric', () => {
    const byQuota = buildDashboardFlowData(topLimitRows, 'quota', {
      role: 'admin',
      topNodeLimit: 1,
      overflowMode: 'aggregate',
    })
    const byRequests = buildDashboardFlowData(topLimitRows, 'requests', {
      role: 'admin',
      topNodeLimit: 1,
      overflowMode: 'aggregate',
    })
    const byTokens = buildDashboardFlowData(topLimitRows, 'tokens', {
      role: 'admin',
      topNodeLimit: 1,
      overflowMode: 'aggregate',
    })

    expect(byQuota.flow.nodes.some((node) => node.id === 'user:1')).toBe(true)
    expect(byRequests.flow.nodes.some((node) => node.id === 'user:2')).toBe(
      true
    )
    expect(byTokens.flow.nodes.some((node) => node.id === 'user:3')).toBe(true)
  })

  test('applies top limits only to visible stages', () => {
    const result = buildDashboardFlowData(topLimitRows, 'quota', {
      role: 'admin',
      visibleStages: ['user', 'model'],
      topNodeLimit: 1,
      overflowMode: 'aggregate',
    })
    const nodeIds = new Set(result.flow.nodes.map((node) => node.id))

    expect(nodeIds.has('user:1')).toBe(true)
    expect(nodeIds.has('user:__other__')).toBe(true)
    expect(nodeIds.has('model:model-a')).toBe(true)
    expect(nodeIds.has('model:__other__')).toBe(true)
    expect(nodeIds.has('group:__other__')).toBe(false)
    expect(nodeIds.has('channel:__other__')).toBe(false)
    expect(
      result.flow.links.map((link) => [link.source, link.target, link.value])
    ).toEqual([
      ['user:__other__', 'model:__other__', 90],
      ['user:1', 'model:model-a', 100],
    ])
  })

  test('applies top limits after node filters', () => {
    const result = buildDashboardFlowData(topLimitRows, 'quota', {
      role: 'admin',
      selectedNodes: [{ kind: 'model', id: 'model:model-c' }],
      topNodeLimit: 1,
      overflowMode: 'aggregate',
    })
    const nodeIds = new Set(result.flow.nodes.map((node) => node.id))

    expect(result.summary.quota).toBe(10)
    expect(nodeIds.has('model:model-c')).toBe(true)
    expect(nodeIds.has('model:__other__')).toBe(false)
    expect(
      result.flow.links.map((link) => [link.source, link.target, link.value])
    ).toEqual([
      ['group:free', 'model:model-c', 10],
      ['model:model-c', 'channel:203', 10],
      ['user:3', 'group:free', 10],
    ])
  })

  test('ignores selected node filters for hidden stages', () => {
    const result = buildDashboardFlowData(rows, 'quota', {
      role: 'admin',
      visibleStages: ['user', 'model', 'channel'],
      selectedNodes: [{ kind: 'group', id: 'group:vip' }],
    })

    expect(result.summary.quota).toBe(220)
    expect(result.flow.nodes.some((node) => node.id === 'group:vip')).toBe(
      false
    )
  })

  test('highlights full paths that contain the active user node', () => {
    const result = buildDashboardFlowData(rows, 'quota', {
      role: 'root',
      activeNode: { kind: 'user', id: 'user:1' },
    })
    const nodeState = new Map(
      result.flow.nodes.map((node) => [
        node.id,
        { highlighted: node.highlighted, dimmed: node.dimmed },
      ])
    )
    const linkState = new Map(
      result.flow.links.map((link) => [
        `${link.source}->${link.target}`,
        { highlighted: link.highlighted, dimmed: link.dimmed },
      ])
    )

    expect(nodeState.get('user:1')).toEqual({
      highlighted: true,
      dimmed: false,
    })
    expect(nodeState.get('node:node-a')).toEqual({
      highlighted: true,
      dimmed: false,
    })
    expect(nodeState.get('model:gpt-4.1')).toEqual({
      highlighted: true,
      dimmed: false,
    })
    expect(nodeState.get('channel:101')).toEqual({
      highlighted: true,
      dimmed: false,
    })
    expect(nodeState.get('user:2')).toEqual({
      highlighted: false,
      dimmed: true,
    })
    expect(linkState.get('user:1->node:node-a')).toEqual({
      highlighted: true,
      dimmed: false,
    })
    expect(linkState.get('model:gpt-4.1->channel:101')).toEqual({
      highlighted: true,
      dimmed: false,
    })
    expect(linkState.get('model:claude-4-sonnet->channel:101')).toEqual({
      highlighted: false,
      dimmed: true,
    })
  })

  test('highlights full paths that traverse the active link', () => {
    const result = buildDashboardFlowData(rows, 'quota', {
      role: 'root',
      activeLink: { source: 'model:gpt-4.1', target: 'channel:101' },
    })
    const nodeState = new Map(
      result.flow.nodes.map((node) => [
        node.id,
        { highlighted: node.highlighted, dimmed: node.dimmed },
      ])
    )
    const linkState = new Map(
      result.flow.links.map((link) => [
        `${link.source}->${link.target}`,
        { highlighted: link.highlighted, dimmed: link.dimmed },
      ])
    )

    expect(linkState.get('model:gpt-4.1->channel:101')).toEqual({
      highlighted: true,
      dimmed: false,
    })
    expect(linkState.get('model:gpt-4.1->channel:102')).toEqual({
      highlighted: false,
      dimmed: true,
    })
    expect(nodeState.get('user:1')).toEqual({
      highlighted: true,
      dimmed: false,
    })
    expect(nodeState.get('node:node-a')).toEqual({
      highlighted: true,
      dimmed: false,
    })
    expect(nodeState.get('user:2')).toEqual({
      highlighted: false,
      dimmed: true,
    })
  })

  test('highlights shared aggregate edges when they contain an active path', () => {
    const sharedRows: FlowQuotaDataItem[] = [
      {
        user_id: 1,
        username: 'alice',
        use_group: 'vip',
        channel_id: 101,
        channel_name: 'east',
        model_name: 'gpt-4.1',
        quota: 100,
        token_used: 40,
        count: 2,
      },
      {
        user_id: 2,
        username: 'bob',
        use_group: 'vip',
        channel_id: 101,
        channel_name: 'east',
        model_name: 'gpt-4.1',
        quota: 50,
        token_used: 20,
        count: 1,
      },
    ]
    const result = buildDashboardFlowData(sharedRows, 'quota', {
      role: 'admin',
      activeNode: { kind: 'user', id: 'user:1' },
    })
    const sharedLink = result.flow.links.find(
      (link) => link.source === 'group:vip' && link.target === 'model:gpt-4.1'
    )
    const inactiveUserLink = result.flow.links.find(
      (link) => link.source === 'user:2' && link.target === 'group:vip'
    )

    expect(sharedLink?.value).toBe(150)
    expect(sharedLink?.highlighted).toBe(true)
    expect(sharedLink?.dimmed).toBe(false)
    expect(inactiveUserLink?.highlighted).toBe(false)
    expect(inactiveUserLink?.dimmed).toBe(true)
  })

  test('does not emit highlight states without a visible active node', () => {
    const withoutActive = buildDashboardFlowData(rows, 'quota', {
      role: 'root',
    })
    const hiddenActive = buildDashboardFlowData(rows, 'quota', {
      role: 'root',
      visibleStages: ['node', 'token'],
      activeNode: { kind: 'user', id: 'user:1' },
    })

    expect(
      withoutActive.flow.nodes.every(
        (node) => node.highlighted === undefined && node.dimmed === undefined
      )
    ).toBe(true)
    expect(
      withoutActive.flow.links.every(
        (link) => link.highlighted === undefined && link.dimmed === undefined
      )
    ).toBe(true)
    expect(
      hiddenActive.flow.nodes.every(
        (node) => node.highlighted === undefined && node.dimmed === undefined
      )
    ).toBe(true)
    expect(
      hiddenActive.flow.links.every(
        (link) => link.highlighted === undefined && link.dimmed === undefined
      )
    ).toBe(true)
  })

  test('omits isolated zero-width nodes without dropping other metrics on a shared path', () => {
    const free = {
      ...rows[0],
      model_name: 'demo-free',
      quota: 0,
      token_used: 200,
      count: 9,
    }
    const paid = { ...rows[0], quota: 1 }
    const input = [paid, free]
    const result = buildDashboardFlowData(input, 'quota', {
      role: 'root',
      activeNode: { kind: 'model', id: 'model:demo-free' },
    })
    expect(result.summary).toEqual({ quota: 1, tokens: 240, requests: 11 })
    expect(
      result.flow.nodes.find((node) => node.kind === 'channel')
    ).toMatchObject({ value: 1, tokens: 240, requests: 11 })
    expect(
      result.flow.nodes
        .filter((node) => node.kind === 'model')
        .map((node) => node.label)
    ).toEqual(['gpt-4.1'])
    expect(
      result.flow.links.every(
        (link) => link.value > 0 && !link.dimmed && !link.highlighted
      )
    ).toBe(true)
    expect(
      result.flow.nodes.every((node) =>
        result.flow.links.some(
          (link) => link.source === node.id || link.target === node.id
        )
      )
    ).toBe(true)
    expect(
      buildDashboardFlowData([free], 'quota', { role: 'root' }).flow
    ).toEqual({ nodes: [], links: [] })
    for (const [metric, value] of [
      ['tokens', 200],
      ['requests', 9],
    ] as const) {
      const { flow } = buildDashboardFlowData(input, metric, { role: 'root' })
      expect(
        flow.links.find((link) => link.source === 'model:demo-free')
      ).toMatchObject({ target: 'channel:101', value })
    }
  })

  test('keeps label edges legible over links and preserves model suffixes and full tooltip text', () => {
    const model = 'vendor/reasoning-experimental-long-context-v2-1234567'
    const result = buildDashboardFlowData(
      [{ ...rows[0], model_name: model }],
      'requests',
      { role: 'root', maskSensitive: true }
    )
    const spec = buildFlowSankeySpec(
      result.flow,
      'Flow',
      undefined,
      undefined,
      'white',
      'gray',
      'black'
    )
    const labels = spec.data[0].values[0].nodes
    const node = labels.find((item: { kind: string }) => item.kind === 'model')
    expect(spec.label.style.suffixPosition).toBe('middle')
    expect(spec.label.style.stroke).toBe('black')
    expect(spec.label.offset).toBeGreaterThan(0)
    expect(spec.tooltip.mark.title.value(node)).toBe(model)
    expect(
      labels.find((item: { kind: string }) => item.kind === 'user').name
    ).not.toContain('alice')
  })

  test.each([
    { widths: [30, 70], offset: 15 },
    { widths: [70, 30], offset: -15 },
    { widths: [45, 35, 20], offset: -27.5 },
    { widths: [20, 35, 45], offset: 27.5 },
    { widths: [50, 50], offset: 0 },
    { widths: [40, 40, 20], offset: 0 },
    { widths: [6, 4], offset: 0 },
    { widths: [], offset: 0 },
  ])(
    'positions the node label over outgoing bands of widths $widths',
    ({ widths, offset }) => {
      const { flow } = buildDashboardFlowData(rows, 'quota', { role: 'root' })
      const { label } = buildFlowSankeySpec(flow, 'Flow')
      const y0 = 20
      let y1 = y0
      const sourceLinks = widths.map((thickness) => {
        const centre = y1 + thickness / 2
        y1 += thickness
        return { y0: centre, thickness }
      })
      expect(label.style.dy({ y0, y1, sourceLinks })).toBe(offset)
    }
  )

  test('builds Sankey spec with quota token request tooltips', () => {
    const result = buildDashboardFlowData(rows.slice(0, 1), 'quota', {
      role: 'root',
    })
    const mobileSpec = buildFlowSankeySpec(
      result.flow,
      'Flow',
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      120,
      true
    )
    expect(mobileSpec.crossNodeAlign).toBe('start')
    const flowSpec = buildFlowSankeySpec(result.flow, 'Flow')
    const values = flowSpec.data[0].values[0]
    const aliceNode = values.nodes.find(
      (node: Record<string, unknown>) => node.key === 'user:1'
    )
    const userNodeLink = values.links.find(
      (link: Record<string, unknown>) =>
        link.source === 'user:1' && link.target === 'node:node-a'
    )

    expect(flowSpec.type).toBe('sankey')
    expect(flowSpec.title.text).toBe('Flow')
    expect(flowSpec.emphasis).toEqual({ enable: false })
    expect(flowSpec.tooltip.mark.visible({ datum: aliceNode })).toBe(true)
    expect(flowSpec.tooltip.mark.visible({ datum: userNodeLink })).toBe(true)
    expect(flowSpec.animation).toBe(false)
    expect(values.nodes.length).toBe(6)
    expect(values.links.length).toBe(5)
    expect(aliceNode.name).toBe('alice')
    expect(userNodeLink.linkColor).toMatch(/^rgba\(/)

    const tooltipRows = flowSpec.tooltip.mark.content
    expect(
      tooltipRows
        .filter((row: Record<string, unknown>) =>
          typeof row.visible === 'function'
            ? row.visible({ datum: userNodeLink })
            : true
        )
        .map((row: Record<string, unknown>) => [
          row.key,
          typeof row.value === 'function'
            ? row.value({ datum: userNodeLink })
            : row.value,
        ])
    ).toEqual([
      ['Spend', '100'],
      ['Tokens', '40'],
      ['Requests', '2'],
      ['Share', '100.0%'],
    ])
  })

  test('keeps tiny amounts and non-zero shares legible on models, links and both filters', () => {
    const data = [
      { ...rows[0], model_name: 'tiny', quota: 3 },
      { ...rows[2], model_name: 'large', quota: 166990 },
    ]
    const spend = (value: number) => formatLogQuota(value, 'ru-RU')
    const { flow, filterOptions } = buildDashboardFlowData(data, 'quota', {
      role: 'root',
      formatMetricValue: spend,
    })
    expect(
      filterOptions.users.find((user) => user.value === 'user:1')?.valueLabel
    ).toMatch(/0,000006\s\$/)
    expect(
      filterOptions.nodes.find((node) => node.value === 'model:tiny')
        ?.valueLabel
    ).toMatch(/0,000006\s\$/)
    const spec = buildFlowSankeySpec(flow, 'Flow', spend, {
      quota: 'Spend',
      tokens: 'Tokens',
      requests: 'Requests',
      share: 'Share',
      locale: 'ru-RU',
    })
    const { nodes, links } = spec.data[0].values[0]
    const model = nodes.find((row: { key: string }) => row.key === 'model:tiny')
    const branch = links.find(
      (row: { source: string }) => row.source === 'model:tiny'
    )
    for (const datum of [model, branch]) {
      const fields = spec.tooltip.mark.content
      expect(fields[0].value({ datum })).toMatch(/0,000006\s\$/)
      expect(fields[3].visible({ datum })).toBe(true)
      expect(fields[3].value({ datum })).toMatch(/<0,01\s%/)
    }
  })

  test('reserves one label lane per rendered stage including the last column', () => {
    const dense = Array.from({ length: 45 }, (_, i) => ({
      ...rows[0],
      model_name: `long-model-name-${i}`,
      quota: i === 0 ? 100000 : 1,
    }))
    const { flow } = buildDashboardFlowData(dense, 'quota', {
      role: 'root',
      topNodeLimit: 50,
    })
    const spec = buildFlowSankeySpec(flow, 'Flow')
    const { minWidth, height, densestStage } = getFlowChartSize(flow.nodes)
    expect(densestStage).toBe('model')
    const lane = spec.label.limit + spec.nodeWidth
    expect(spec.label.position).toBe('right')
    expect(spec.label.overlap).toBe(false)
    expect(spec.padding.right).toBeGreaterThanOrEqual(spec.label.limit)
    expect(
      minWidth - spec.padding.left - spec.padding.right - spec.nodeWidth
    ).toBeGreaterThanOrEqual(5 * lane)
    expect(
      height - spec.padding.top - spec.padding.bottom
    ).toBeGreaterThanOrEqual(45 * spec.minNodeHeight + 44 * spec.nodeGap)
    const small = buildDashboardFlowData([rows[0]], 'quota', {
      role: 'root',
      visibleStages: ['user', 'model'],
    })
    const phone = getFlowChartSize(small.flow.nodes, flowLabelWidth(270))
    expect(phone.minWidth).toBeLessThanOrEqual(270)
    expect(flowLabelWidth(270)).toBeGreaterThanOrEqual(90)
    const compact = getFlowChartSize(small.flow.nodes)
    expect(compact.minWidth).toBeLessThan(minWidth / 2)
    expect(compact.height).toBeLessThan(height / 2)
  })

  test('keeps versions in the middle of long model names visible and the tooltip exact', () => {
    const versions = ['1017', '1214']
    const data = versions.map((version) => ({
      ...rows[0],
      model_name: `provider-family-flash-${version}-uncensored-thinking`,
    }))
    const { flow } = buildDashboardFlowData(data, 'quota', { role: 'root' })
    const spec = buildFlowSankeySpec(flow, 'Flow')
    const { nodes } = spec.data[0].values[0]
    for (const { model_name } of data) {
      const node = nodes.find(
        (row: { name: string }) => row.name === model_name
      )
      const lines = spec.label.formatMethod(model_name, node)
      expect(lines).toHaveLength(2)
      expect(lines.join('')).toBe(model_name)
      expect(spec.tooltip.mark.title.value({ datum: node })).toBe(model_name)
    }
  })

  test('keeps models from the same source together within a destination to avoid crossed branches', () => {
    const data = ['main', 'second', 'main', 'second', 'main', 'second'].map(
      (use_group, i) => ({
        ...rows[0],
        use_group,
        model_name: `model-${i}`,
        quota: 20 - i,
      })
    )
    const { flow } = buildDashboardFlowData(data, 'quota', {
      role: 'root',
      visibleStages: ['group', 'model', 'channel'],
    })
    const spec = buildFlowSankeySpec(flow, 'Flow')
    const [layout] = sankeyLayout(spec.data[0].values, {
      ...spec,
      sourceField: spec.sourceField,
      targetField: spec.targetField,
      valueField: spec.valueField,
      view: () => ({ x0: 0, x1: 720, y0: 0, y1: 280 }),
    })
    const sourceKeys = new Set(layout.columns[0].map((node) => node.key))
    const links = layout.links
      .filter((link) => sourceKeys.has(link.source))
      .sort((a, b) => Number(a.y0) - Number(b.y0))
    expect(links).toHaveLength(6)
    const ends = links.map((link) => Number(link.y1))
    expect(ends).toEqual([...ends].sort((a, b) => a - b))
  })

  test('centers a single source and separates 42 models when one accounts for 95% of spend', () => {
    const dense = Array.from({ length: 42 }, (_, i) => ({
      ...rows[0],
      model_name: `model-${i}`,
      channel_id: i % 4 === 3 ? 102 : 101,
      channel_name: i % 4 === 3 ? 'west' : 'east',
      quota: i === 0 ? 779 : 1,
    }))
    const { flow } = buildDashboardFlowData(dense, 'quota', {
      role: 'root',
      visibleStages: ['user', 'model', 'channel'],
      topNodeLimit: 50,
    })
    const spec = buildFlowSankeySpec(flow, 'Flow')
    const { minWidth, height } = getFlowChartSize(flow.nodes)
    const innerHeight = height - spec.padding.top - spec.padding.bottom
    const [layout] = sankeyLayout(spec.data[0].values, {
      ...spec,
      sourceField: spec.sourceField,
      targetField: spec.targetField,
      valueField: spec.valueField,
      view: () => ({
        x0: 0,
        x1: minWidth - spec.padding.left - spec.padding.right,
        y0: 0,
        y1: innerHeight,
      }),
    })
    const [[source], models] = layout.columns
    const sourceCenter = (Number(source.y0) + Number(source.y1)) / 2
    expect(sourceCenter).toBeCloseTo(innerHeight / 2)
    expect(models).toHaveLength(42)
    const centers = models.map(
      (node) => (Number(node.y0) + Number(node.y1)) / 2
    )
    for (let i = 1; i < centers.length; i++) {
      expect(centers[i] - centers[i - 1]).toBeGreaterThanOrEqual(20)
    }
    const primary = models.findIndex((node) => node.key === 'model:model-0')
    expect(Math.abs(centers[primary] - sourceCenter)).toBeLessThan(20)
    const inbound = layout.links.filter((link) => link.source === source.key)
    const outbound = layout.links.filter((link) => link.source !== source.key)
    for (const links of [inbound, outbound]) {
      const bySource = [...links].sort((a, b) => Number(a.y0) - Number(b.y0))
      const destinations = bySource.map((link) => Number(link.y1))
      expect(destinations).toEqual([...destinations].sort((a, b) => a - b))
    }
    const widths = layout.links.map((link) => Number(link.thickness))
    expect(Math.max(...widths) / Math.min(...widths)).toBeCloseTo(779)
  })

  test('draws labels and the active node outline in the theme text color', () => {
    const result = buildDashboardFlowData(rows.slice(0, 1), 'quota', {
      role: 'root',
      activeNode: { kind: 'user', id: 'user:1' },
    })
    const flowSpec = buildFlowSankeySpec(
      result.flow,
      'Flow',
      undefined,
      undefined,
      'rgba(245, 245, 245, 1.00)'
    )
    const aliceNode = flowSpec.data[0].values[0].nodes.find(
      (node: Record<string, unknown>) => node.key === 'user:1'
    )

    expect(flowSpec.label.style.fill).toBe('rgba(245, 245, 245, 1.00)')
    expect(flowSpec.node.style.stroke({ datum: aliceNode })).toBe(
      'rgba(245, 245, 245, 1.00)'
    )
  })

  test('maps active flow highlight states into the Sankey spec', () => {
    const result = buildDashboardFlowData(rows, 'quota', {
      role: 'root',
      activeNode: { kind: 'user', id: 'user:1' },
    })
    const flowSpec = buildFlowSankeySpec(result.flow, 'Flow')
    const values = flowSpec.data[0].values[0]
    const aliceNode = values.nodes.find(
      (node: Record<string, unknown>) => node.key === 'user:1'
    )
    const bobNode = values.nodes.find(
      (node: Record<string, unknown>) => node.key === 'user:2'
    )
    const highlightedLink = values.links.find(
      (link: Record<string, unknown>) =>
        link.source === 'model:gpt-4.1' && link.target === 'channel:101'
    )
    const dimmedLink = values.links.find(
      (link: Record<string, unknown>) =>
        link.source === 'model:claude-4-sonnet' && link.target === 'channel:101'
    )
    const nodeOpacity = flowSpec.node.style.fillOpacity
    const linkOpacity = flowSpec.link.style.fillOpacity

    expect(flowSpec.emphasis).toEqual({ enable: false })
    expect(aliceNode.highlighted).toBe(true)
    expect(bobNode.dimmed).toBe(true)
    expect(highlightedLink.highlighted).toBe(true)
    expect(dimmedLink.dimmed).toBe(true)
    expect(nodeOpacity(aliceNode)).toBe(1)
    expect(nodeOpacity(bobNode)).toBe(0.18)
    expect(linkOpacity(highlightedLink)).toBe(0.86)
    expect(linkOpacity(dimmedLink)).toBe(0.08)
    expect(highlightedLink.zIndex > dimmedLink.zIndex).toBe(true)
  })
})
