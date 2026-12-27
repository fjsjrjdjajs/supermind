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
import { PuzzlePieceIcon } from '@phosphor-icons/react'
import { type Ref, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { ResponsiveTabsList } from '@/components/responsive-tabs-list'
import { Badge } from '@/components/ui/badge'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import { Tabs, TabsContent } from '@/components/ui/tabs'
import { PluginIcon } from '@/features/task-plugins/components/plugin-icon'
import { useIsMobile } from '@/hooks/use-mobile'
import { resolveLocalizedText } from '@/lib/localized-text'

import type { TaskPluginOption } from '../../api'
import {
  CHANNEL_PROVIDER_PRESENTATION,
  CHANNEL_TYPE_NEW_API,
  CHANNEL_TYPE_OPTIONS,
  CHANNEL_TYPE_SUB2API,
  CHANNEL_TYPE_TASK_PLUGIN,
} from '../../constants'
import { CHANNEL_TYPE_ADVANCED_CUSTOM } from '../../lib/advanced-custom'
import type { ChannelProviderTarget } from '../../lib/channel-configuration'
import {
  getChannelPluginExtensions,
  LEGACY_TASK_PLUGIN_KEYS,
} from '../../lib/channel-plugin-extensions'
import { ChannelTypeLogo } from '../channel-type-badge'

type ChannelProviderPickerProps = {
  isCreating?: boolean
  plugins: TaskPluginOption[]
  currentProvider?: ChannelProviderTarget | null
  canBindPlugin: boolean
  loading: boolean
  failed: boolean
  disabled: boolean
  onRetry: () => void
  onSelect: (target: ChannelProviderTarget) => void
  /** The search field, for the drawer to focus when the picker appears. */
  searchRef?: Ref<HTMLInputElement>
}

export function ChannelProviderPicker(props: ChannelProviderPickerProps) {
  const { t, i18n } = useTranslation()
  const mobile = useIsMobile()
  const [search, setSearch] = useState('')
  const [selectedFilter, setSelectedFilter] = useState('all')
  const filter =
    !props.canBindPlugin && selectedFilter === 'plugin' ? 'all' : selectedFilter
  const keyword = search.trim().toLocaleLowerCase()
  const options = useMemo(() => {
    const availablePlugins =
      props.canBindPlugin && !props.loading && !props.failed
        ? props.plugins
        : []
    const pluginAliases = new Map<string, string>()
    const replacedTypes = new Set<number>()
    if (props.isCreating) {
      const availablePluginKeys = new Set(
        availablePlugins.map((plugin) => plugin.key)
      )
      for (const option of CHANNEL_TYPE_OPTIONS) {
        const pluginKey = LEGACY_TASK_PLUGIN_KEYS[option.value]
        if (!pluginKey) continue
        pluginAliases.set(
          pluginKey,
          `${option.value} ${option.label} ${t(option.label)}`
        )
        const isCurrent =
          props.currentProvider?.kind === 'builtin' &&
          props.currentProvider.type === option.value
        if (availablePluginKeys.has(pluginKey) && !isCurrent) {
          replacedTypes.add(option.value)
        }
      }
    }
    const entries: Array<{
      id: string
      label: string
      target: ChannelProviderTarget
      plugin?: TaskPluginOption
      description?: string
      detail?: string
      extensionNames?: string
      extensionSummary?: string
      searchText: string
    }> = []
    for (const option of CHANNEL_TYPE_OPTIONS) {
      if (option.value === CHANNEL_TYPE_TASK_PLUGIN) {
        if (!props.canBindPlugin || (filter !== 'all' && filter !== 'plugin')) {
          continue
        }
        for (const plugin of props.plugins) {
          entries.push({
            id: `plugin:${plugin.key}`,
            label: plugin.name,
            target: { kind: 'plugin', key: plugin.key },
            plugin,
            description: resolveLocalizedText(
              plugin.description,
              i18n.language
            ),
            searchText: `${plugin.name} ${plugin.key} ${pluginAliases.get(plugin.key) ?? ''}`,
          })
        }
      } else if (filter !== 'plugin') {
        // Keep legacy Zhipu available when editing existing channels.
        if (props.isCreating && option.value === 16) continue
        if (props.isCreating && option.value === 7) continue
        if (replacedTypes.has(option.value)) continue
        const isCustom = option.value === CHANNEL_TYPE_ADVANCED_CUSTOM
        const isGateway =
          option.value === CHANNEL_TYPE_NEW_API ||
          option.value === CHANNEL_TYPE_SUB2API
        if (filter === 'gateway' && !isGateway) continue
        if (filter === 'custom' && !isCustom) continue
        if (filter === 'builtin' && isCustom) continue
        const presentation = CHANNEL_PROVIDER_PRESENTATION[option.value]
        const extensions = getChannelPluginExtensions(
          option.value,
          availablePlugins
        )
        const extensionSummary = extensions
          .map((plugin) =>
            [
              plugin.name,
              resolveLocalizedText(plugin.description, i18n.language),
            ]
              .filter(Boolean)
              .join(' · ')
          )
          .join(' / ')
        entries.push({
          id: `builtin:${option.value}`,
          label: t(option.label),
          target: { kind: 'builtin', type: option.value },
          description: presentation
            ? t(presentation.descriptionKey)
            : undefined,
          detail: presentation?.detailKey
            ? t(presentation.detailKey)
            : undefined,
          extensionNames: extensions.map((plugin) => plugin.name).join(' · '),
          extensionSummary,
          searchText: `${option.value} ${option.label} ${t(option.label)} ${extensions.map((plugin) => `${plugin.name} ${plugin.key}`).join(' ')}`,
        })
      }
    }
    return entries.filter((entry) =>
      entry.searchText.toLocaleLowerCase().includes(keyword)
    )
  }, [
    filter,
    i18n.language,
    keyword,
    props.isCreating,
    props.canBindPlugin,
    props.currentProvider,
    props.loading,
    props.failed,
    props.plugins,
    t,
  ])

  const customType = Number(search.trim())
  const canUseCustomType =
    (filter === 'all' || filter === 'custom') &&
    /^\d+$/.test(search.trim()) &&
    Number.isSafeInteger(customType) &&
    customType > 0 &&
    !CHANNEL_TYPE_OPTIONS.some((option) => option.value === customType)
  const showPluginStatus =
    props.canBindPlugin && (filter === 'all' || filter === 'plugin')
  let currentProviderId: string | undefined
  if (props.currentProvider?.kind === 'builtin') {
    currentProviderId = `builtin:${props.currentProvider.type}`
  } else if (props.currentProvider?.kind === 'plugin') {
    currentProviderId = `plugin:${props.currentProvider.key}`
  }

  const categories = (
    <ResponsiveTabsList
      label={t('Connection type')}
      value={filter}
      onValueChange={setSelectedFilter}
      listClassName='max-w-full shrink-0 flex-wrap justify-start group-data-horizontal/tabs:h-auto'
      tabClassName='h-auto'
      options={[
        { value: 'all', label: t('All') },
        { value: 'builtin', label: t('Built-in') },
        ...(props.canBindPlugin
          ? [{ value: 'plugin', label: t('Plugins') }]
          : []),
        { value: 'gateway', label: t('Gateways') },
        { value: 'custom', label: t('Custom') },
      ]}
    />
  )

  return (
    <Tabs
      value={filter}
      onValueChange={(value) => setSelectedFilter(String(value))}
      className='min-h-0 flex-1 gap-2 p-4 md:gap-4 md:p-6'
    >
      {!mobile && categories}
      {/* Keep the search and command state when changing categories. */}
      <TabsContent
        value={filter}
        keepMounted
        className='flex min-h-0 flex-1 flex-col gap-4'
      >
        <Command
          label={t('Search by connection type, plugin, or number')}
          defaultValue={currentProviderId}
          shouldFilter={false}
          className='min-h-0 flex-1 bg-transparent p-0'
        >
          <div className='grid shrink-0 items-center gap-2 max-md:grid-cols-2 md:contents max-md:[&_[data-slot=command-input-wrapper]]:p-0 max-md:[&_[data-slot=select-trigger]]:min-h-8'>
            <CommandInput
              ref={props.searchRef}
              className='placeholder:text-muted-foreground'
              value={search}
              onValueChange={setSearch}
              placeholder={
                mobile
                  ? t('Search')
                  : t('Search by connection type, plugin, or number')
              }
              aria-label={t('Search by connection type, plugin, or number')}
            />
            {mobile && (
              <div
                onKeyDown={(event) => {
                  // Selecting a category must not also select the active command.
                  if (
                    ['Enter', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(
                      event.key
                    )
                  ) {
                    event.stopPropagation()
                  }
                }}
              >
                {categories}
              </div>
            )}
          </div>
          <CommandList className='mt-2 max-h-none min-h-0 flex-1 overscroll-contain md:mt-3'>
            <CommandEmpty>{t('No matching connection type')}</CommandEmpty>
            <CommandGroup className='p-0 md:p-1 [&_[cmdk-group-items]]:grid [&_[cmdk-group-items]]:grid-cols-1 [&_[cmdk-group-items]]:gap-2.5 md:[&_[cmdk-group-items]]:grid-cols-2 xl:[&_[cmdk-group-items]]:grid-cols-3'>
              {options.map((option) => (
                <CommandItem
                  key={option.id}
                  value={option.id}
                  aria-current={
                    option.id === currentProviderId ? true : undefined
                  }
                  data-checked={option.id === currentProviderId}
                  aria-label={
                    option.target.kind === 'builtin'
                      ? `${option.label} ${t('Built-in')} #${option.target.type}`
                      : `${option.label} ${t('Plugin')} ${option.target.key}`
                  }
                  aria-description={
                    [
                      option.detail || option.description,
                      option.extensionSummary &&
                        t('Supports plugin extensions'),
                      option.extensionSummary,
                    ]
                      .filter(Boolean)
                      .join(' · ') || undefined
                  }
                  disabled={props.disabled}
                  onSelect={() => props.onSelect(option.target)}
                  className='data-selected:border-brand/50 data-selected:bg-brand-subtle min-h-24 flex-col items-stretch justify-between gap-2.5 rounded-lg border p-3 md:min-h-32 [&>svg]:hidden'
                >
                  <span className='flex min-w-0 items-start gap-2.5'>
                    <span className='shrink-0'>
                      {option.plugin ? (
                        <PluginIcon plugin={option.plugin} size={20} />
                      ) : (
                        <ChannelTypeLogo
                          type={
                            option.target.kind === 'builtin'
                              ? option.target.type
                              : CHANNEL_TYPE_TASK_PLUGIN
                          }
                          size={20}
                        />
                      )}
                    </span>
                    <span className='min-w-0 flex-1'>
                      <span className='flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1'>
                        <span
                          className='max-w-full font-medium wrap-anywhere md:truncate'
                          title={option.label}
                        >
                          {option.label}
                        </span>
                      </span>
                      {option.description && (
                        <span
                          className='text-muted-foreground mt-1 line-clamp-2 text-xs leading-relaxed break-words'
                          title={option.detail || option.description}
                        >
                          {option.description}
                        </span>
                      )}
                    </span>
                  </span>
                  <span className='grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 md:flex'>
                    <Badge
                      tone={
                        option.id === currentProviderId ? 'brand' : 'neutral'
                      }
                      className='text-2xs shrink-0 rounded-md px-1.5 py-0 font-normal'
                    >
                      {option.id === currentProviderId && t('Current')}
                      {option.id !== currentProviderId &&
                        (option.plugin ? t('Plugin') : t('Built-in'))}
                    </Badge>
                    {option.extensionNames && (
                      <span
                        aria-label={t('Plugin extensions')}
                        title={option.extensionSummary}
                        className='text-muted-foreground col-span-full row-start-2 flex min-w-0 items-center gap-1 text-xs'
                      >
                        <PuzzlePieceIcon
                          className='size-3'
                          aria-hidden='true'
                        />
                        <span className='min-w-0 wrap-anywhere md:truncate'>
                          {option.extensionNames}
                        </span>
                      </span>
                    )}
                    {option.plugin && (
                      <span
                        className='text-muted-foreground col-span-full row-start-2 min-w-0 text-xs wrap-anywhere md:truncate'
                        title={option.plugin.key}
                      >
                        {option.plugin.key}
                      </span>
                    )}
                    {option.target.kind === 'builtin' && (
                      <span className='text-muted-foreground text-2xs col-start-2 row-start-1 ml-auto shrink-0 tabular-nums'>
                        #{option.target.type}
                      </span>
                    )}
                    {option.plugin && (
                      <span className='text-muted-foreground text-2xs col-start-2 row-start-1 ml-auto shrink-0'>
                        {t('{{count}} models', {
                          count: option.plugin.models.length,
                        })}
                      </span>
                    )}
                  </span>
                </CommandItem>
              ))}
              {canUseCustomType && (
                <CommandItem
                  value={`custom:${customType}`}
                  aria-current={
                    currentProviderId === `builtin:${customType}`
                      ? true
                      : undefined
                  }
                  data-checked={currentProviderId === `builtin:${customType}`}
                  aria-label={t('Use connection type {{type}}', {
                    type: customType,
                  })}
                  disabled={props.disabled}
                  onSelect={() =>
                    props.onSelect({ kind: 'builtin', type: customType })
                  }
                  className='data-selected:border-brand/50 data-selected:bg-brand-subtle min-h-24 gap-2.5 rounded-lg border p-3 md:min-h-32 [&>svg]:hidden'
                >
                  <span className='shrink-0'>
                    <ChannelTypeLogo type={customType} size={20} />
                  </span>
                  <span className='min-w-0 break-words'>
                    {t('Use connection type {{type}}', { type: customType })}
                  </span>
                  {currentProviderId === `builtin:${customType}` && (
                    <Badge>{t('Current')}</Badge>
                  )}
                </CommandItem>
              )}
            </CommandGroup>
          </CommandList>
        </Command>
        {showPluginStatus && props.loading && (
          <LoadingState inline message={t('Loading plugins...')} />
        )}
        {showPluginStatus && props.failed && (
          <ErrorState
            className='min-h-0 p-3'
            title={t('Failed to load plugins')}
            onRetry={props.onRetry}
          />
        )}
        {showPluginStatus &&
          !props.loading &&
          !props.failed &&
          props.plugins.length === 0 && (
            <EmptyState
              className='min-h-0 p-3'
              title={t('No plugins available for binding')}
            />
          )}
      </TabsContent>
    </Tabs>
  )
}
