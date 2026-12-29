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
import { CaretUpDownIcon, CheckIcon, CpuIcon } from '@phosphor-icons/react'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from '@/components/ui/drawer'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { PHONE_LAYOUT_QUERY, useIsMobile } from '@/hooks/use-mobile'
import { getGroupLabel } from '@/lib/group-options'
import { cn } from '@/lib/utils'

import { formatGroupDetail } from './model-group-selector/group-detail'
import {
  modelGroupSelectorLayoutClasses,
  scrollSelectedOptionIntoView,
} from './model-group-selector/layout'

interface ModelOption {
  label: string
  value: string
  category?: string
  description?: string
}

interface GroupOption {
  label: string
  value: string
  ratio?: number | string
  desc?: string
  description?: string
}

export interface ModelGroupSelectorProps {
  // Model props
  selectedModel: string
  models: ModelOption[]
  onModelChange: (value: string) => void
  // Group props
  selectedGroup: string
  groups: GroupOption[]
  onGroupChange: (value: string) => void
  // Common props
  className?: string
  disabled?: boolean
}

/**
 * Combined Model and Group Selector Component
 * Provides both model and group selection in a unified interface
 */
export const ModelGroupSelector: React.FC<ModelGroupSelectorProps> = ({
  selectedModel,
  models,
  onModelChange,
  selectedGroup,
  groups,
  onGroupChange,
  className,
  disabled = false,
}) => {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const isMobile = useIsMobile()
  const groupScrollContainerRef = useRef<HTMLDivElement | null>(null)
  const selectedGroupOptionRef = useRef<HTMLButtonElement | null>(null)
  const modelListRef = useRef<HTMLDivElement | null>(null)
  const selectedModelOptionRef = useRef<HTMLDivElement | null>(null)

  // Switching between the drawer and popover replaces their DOM nodes.
  // Transfer only the focus owned by the control that is being replaced.
  const searchInput = useRef<HTMLInputElement | null>(null)
  const restoreTrigger = useRef(false)
  const searchSelection = useRef<{
    start: number
    end: number
    direction: 'forward' | 'backward' | 'none'
  } | null>(null)
  const triggerRef = useCallback(
    (node: HTMLButtonElement | null) => {
      if (!node) return
      if (restoreTrigger.current) {
        restoreTrigger.current = false
        node.focus({ preventScroll: true })
      }
      return () => {
        if (window.matchMedia(PHONE_LAYOUT_QUERY).matches === isMobile) return
        restoreTrigger.current = node === document.activeElement
        // Capture the selection before the old portal removes its input.
        const input = searchInput.current
        if (input && input === document.activeElement) {
          searchSelection.current = {
            start: input.selectionStart ?? 0,
            end: input.selectionEnd ?? 0,
            direction: input.selectionDirection ?? 'none',
          }
        }
      }
    },
    [isMobile]
  )
  const searchRef = useCallback((node: HTMLInputElement | null) => {
    searchInput.current = node
    const saved = searchSelection.current
    if (node && saved) {
      searchSelection.current = null
      node.focus({ preventScroll: true })
      node.setSelectionRange(saved.start, saved.end, saved.direction)
    }
  }, [])

  const currentModel = useMemo(
    () => models.find((model) => model.value === selectedModel),
    [models, selectedModel]
  )
  const currentGroup = useMemo(
    () => groups.find((group) => group.value === selectedGroup),
    [groups, selectedGroup]
  )
  const showGroups = !(groups.length === 1 && groups[0]?.value === 'default')
  const filteredModels = useMemo(() => {
    const query = searchQuery.trim().toLowerCase()
    if (!query) {
      return models
    }

    return models.filter((model) => {
      const searchableText = [
        model.label,
        model.value,
        model.description || '',
        model.category || '',
      ]
        .join(' ')
        .toLowerCase()

      return searchableText.includes(query)
    })
  }, [models, searchQuery])

  const handleModelChange = useCallback(
    (value: string) => {
      onModelChange(value)
      setOpen(false)
      setSearchQuery('')
    },
    [onModelChange]
  )

  const handleOpenChange = useCallback((nextOpen: boolean) => {
    setOpen(nextOpen)
    if (!nextOpen) setSearchQuery('')
  }, [])

  const handleGroupChange = useCallback(
    (value: string) => {
      onGroupChange(value)
    },
    [onGroupChange]
  )

  useEffect(() => {
    if (!open) {
      return
    }

    let secondFrameId = 0
    const firstFrameId = window.requestAnimationFrame(() => {
      secondFrameId = window.requestAnimationFrame(() => {
        scrollSelectedOptionIntoView(
          selectedGroupOptionRef.current,
          groupScrollContainerRef.current
        )
        scrollSelectedOptionIntoView(
          selectedModelOptionRef.current,
          isMobile ? modelListRef.current : undefined
        )
      })
    })

    return () => {
      window.cancelAnimationFrame(firstFrameId)
      window.cancelAnimationFrame(secondFrameId)
    }
  }, [open, selectedGroup, selectedModel, isMobile])

  const renderTrigger = () => (
    <Button
      ref={triggerRef}
      aria-expanded={open}
      aria-label={t('Select model')}
      className={cn(
        'h-8 max-w-[15rem] justify-start gap-2 border px-2.5 font-medium shadow-none',
        'bg-background/80 hover:bg-accent/70 text-foreground',
        className
      )}
      disabled={disabled}
      role='combobox'
      size='sm'
      variant='outline'
    >
      <CpuIcon className='text-muted-foreground size-4 shrink-0' />
      <span className='min-w-0 truncate text-xs'>
        {currentModel?.label ||
          (models.length > 0 ? t('Select model') : t('Model'))}
      </span>
      {showGroups && (
        <span className='bg-muted text-muted-foreground text-2xs hidden max-w-32 shrink-0 truncate rounded px-1.5 py-0.5 sm:block'>
          {currentGroup ? getGroupLabel(currentGroup.label, t) : t('Group')}
        </span>
      )}
      <CaretUpDownIcon className='text-muted-foreground ml-auto size-3.5 shrink-0 opacity-60' />
    </Button>
  )

  const renderGroupList = () => (
    <div
      className={cn(
        'min-w-0 space-y-2',
        !isMobile && modelGroupSelectorLayoutClasses.groupColumn
      )}
    >
      <div className='text-muted-foreground text-2xs px-1 leading-4 font-medium'>
        {t('Model Group')}
      </div>
      <div
        className={cn(
          'grid gap-1',
          !isMobile && modelGroupSelectorLayoutClasses.groupScroll
        )}
        ref={groupScrollContainerRef}
      >
        {groups.map((group) => {
          const isSelected = selectedGroup === group.value

          return (
            <button
              className={cn(
                'focus-ring flex min-w-0 items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-xs leading-4 transition-colors focus-visible:-outline-offset-2',
                isSelected
                  ? 'bg-brand-subtle text-foreground'
                  : 'text-muted-foreground hover:bg-accent hover:text-foreground'
              )}
              disabled={disabled}
              key={group.value}
              onClick={() => handleGroupChange(group.value)}
              title={formatGroupDetail(group, t) || undefined}
              ref={isSelected ? selectedGroupOptionRef : undefined}
              type='button'
            >
              <span className='min-w-0 truncate font-medium'>
                {getGroupLabel(group.label, t)}
              </span>
              <CheckIcon
                className={cn(
                  'size-3.5 shrink-0',
                  isSelected ? 'opacity-100' : 'opacity-0'
                )}
              />
            </button>
          )
        })}
      </div>
    </div>
  )

  const renderModelList = () => (
    <Command
      className={cn(
        'min-w-0 rounded-lg border-0 bg-transparent p-1',
        modelGroupSelectorLayoutClasses.modelCommand
      )}
      label={t('Search models')}
      filter={() => 1}
      shouldFilter={false}
    >
      <CommandInput
        ref={searchRef}
        className='h-8 text-[13px]'
        onValueChange={setSearchQuery}
        placeholder={t('Search models')}
        value={searchQuery}
      />
      <CommandList
        ref={modelListRef}
        className={cn(
          modelGroupSelectorLayoutClasses.modelList,
          isMobile && 'relative overscroll-contain'
        )}
      >
        {filteredModels.length === 0 ? (
          <div className='text-muted-foreground px-3 py-8 text-center text-xs leading-5'>
            {t('No model found.')}
          </div>
        ) : (
          <CommandGroup className='p-1'>
            {filteredModels.map((model) => (
              <CommandItem
                className={cn(
                  modelGroupSelectorLayoutClasses.modelItem,
                  'max-md:min-h-11',
                  selectedModel === model.value
                    ? modelGroupSelectorLayoutClasses.selectedModelItem
                    : modelGroupSelectorLayoutClasses.unselectedModelItem
                )}
                key={model.value}
                data-checked={selectedModel === model.value}
                onSelect={handleModelChange}
                ref={
                  selectedModel === model.value
                    ? selectedModelOptionRef
                    : undefined
                }
                value={model.value}
              >
                <span
                  className={cn(
                    'min-w-0 flex-1 wrap-anywhere md:truncate',
                    selectedModel === model.value
                      ? modelGroupSelectorLayoutClasses.selectedModelText
                      : modelGroupSelectorLayoutClasses.unselectedModelText
                  )}
                >
                  {model.label}
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
      </CommandList>
    </Command>
  )

  const renderContent = () => (
    <div
      className={
        isMobile
          ? 'flex h-full min-h-0 flex-col gap-2'
          : modelGroupSelectorLayoutClasses.desktopContent
      }
    >
      {showGroups && !isMobile && renderGroupList()}
      <div
        className={cn(
          'min-w-0 overflow-hidden rounded-lg border',
          !showGroups && 'col-span-full',
          modelGroupSelectorLayoutClasses.modelColumn
        )}
      >
        {renderModelList()}
      </div>
    </div>
  )

  return isMobile ? (
    <Drawer open={open} onOpenChange={handleOpenChange}>
      <DrawerTrigger asChild>{renderTrigger()}</DrawerTrigger>
      <DrawerContent className='h-[min(80dvh,34rem)] data-[vaul-drawer-direction=bottom]:mt-0 data-[vaul-drawer-direction=bottom]:max-h-[calc(100dvh-0.5rem)]'>
        <DrawerHeader className='flex shrink-0 flex-row items-center justify-between gap-2 py-2.5 text-start'>
          <DrawerTitle className='text-start'>{t('Select Model')}</DrawerTitle>
          {showGroups && groups.length > 0 && (
            <Select
              disabled={disabled}
              items={groups.map((group) => ({
                value: group.value,
                label: getGroupLabel(group.label, t),
              }))}
              value={selectedGroup}
              onValueChange={(value) => {
                if (value !== null) handleGroupChange(value)
              }}
            >
              <SelectTrigger
                aria-label={t('Model Group')}
                className='max-w-[52%]'
              >
                <SelectValue className='truncate'>
                  {currentGroup
                    ? getGroupLabel(currentGroup.label, t)
                    : t('Model Group')}
                </SelectValue>
              </SelectTrigger>
              <SelectContent align='end'>
                {groups.map((group) => {
                  const detail = formatGroupDetail(group, t)
                  return (
                    <SelectItem key={group.value} value={group.value}>
                      <span className='grid min-w-0'>
                        <span>{getGroupLabel(group.label, t)}</span>
                        {detail && (
                          <span className='text-muted-foreground text-xs'>
                            {detail}
                          </span>
                        )}
                      </span>
                    </SelectItem>
                  )
                })}
              </SelectContent>
            </Select>
          )}
        </DrawerHeader>
        <div className='min-h-0 flex-1 overflow-clip px-4 pb-4'>
          {renderContent()}
        </div>
      </DrawerContent>
    </Drawer>
  ) : (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger render={renderTrigger()} />
      <PopoverContent
        align='end'
        className={cn(
          'bg-popover z-50 w-[34rem] max-w-[calc(100vw-2rem)] rounded-xl border p-0 shadow-lg',
          modelGroupSelectorLayoutClasses.desktopPanel
        )}
        collisionPadding={8}
        side='top'
        sideOffset={8}
      >
        {renderContent()}
      </PopoverContent>
    </Popover>
  )
}
