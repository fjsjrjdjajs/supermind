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
  ArrowRightIcon,
  CaretRightIcon,
  LaptopIcon,
  MoonIcon,
  SunIcon,
} from '@phosphor-icons/react'
import { useNavigate } from '@tanstack/react-router'
import React from 'react'
import { useTranslation } from 'react-i18next'

import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from '@/components/ui/command'
import { useSearch } from '@/context/search-provider'
import { useTheme } from '@/context/theme-provider'
import { useSidebarView } from '@/hooks/use-sidebar-view'

export function CommandMenu() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { setTheme } = useTheme()
  const { open, setOpen } = useSearch()
  // Offer the same pages as the sidebar, so search never lists pages the
  // user's role or the sidebar settings hide.
  const { navGroups, view } = useSidebarView()
  const prompt = view
    ? t('Search system settings or choose a theme')
    : t('Type a command or search')

  const runCommand = React.useCallback(
    (command: () => unknown) => {
      setOpen(false)
      command()
    },
    [setOpen]
  )

  return (
    <CommandDialog
      modal
      className='sm:max-w-xl'
      open={open}
      onOpenChange={setOpen}
      title={t('Command')}
      description={prompt}
    >
      <Command>
        <CommandInput placeholder={prompt} />
        <CommandList className='h-72 min-h-0 pe-1'>
          <CommandEmpty>{t('No results found.')}</CommandEmpty>
          {navGroups.map((group) => (
            <CommandGroup key={group.id || group.title} heading={group.title}>
              {group.items.map((navItem) => {
                if (navItem.url) {
                  return (
                    <CommandItem
                      key={`${navItem.title}-${navItem.url}`}
                      value={navItem.title}
                      onSelect={() => {
                        runCommand(() => navigate({ to: navItem.url }))
                      }}
                    >
                      {navItem.icon ? (
                        <navItem.icon className='text-muted-foreground size-4' />
                      ) : (
                        <ArrowRightIcon className='text-subtle-foreground size-4' />
                      )}
                      <span className='min-w-0 truncate'>{navItem.title}</span>
                    </CommandItem>
                  )
                }

                // A page inside a sidebar section reads "Section › Page" on
                // one line, and the search matches both names.
                const SectionIcon = navItem.icon ?? ArrowRightIcon
                return navItem.items?.map((subItem) => {
                  const ItemIcon = subItem.icon ?? SectionIcon
                  return (
                    <CommandItem
                      key={`${navItem.title}-${subItem.url}`}
                      value={`${navItem.title} ${subItem.title}`}
                      onSelect={() => {
                        runCommand(() => navigate({ to: subItem.url }))
                      }}
                    >
                      <ItemIcon className='text-muted-foreground size-4' />
                      <span className='flex min-w-0 items-center gap-1.5'>
                        <span className='text-muted-foreground min-w-0 shrink-[3] truncate'>
                          {navItem.title}
                        </span>
                        <CaretRightIcon className='text-subtle-foreground size-3' />
                        <span className='min-w-0 truncate'>
                          {subItem.title}
                        </span>
                      </span>
                    </CommandItem>
                  )
                })
              })}
            </CommandGroup>
          ))}
          <CommandSeparator />
          <CommandGroup heading={t('Theme')}>
            <CommandItem onSelect={() => runCommand(() => setTheme('light'))}>
              <SunIcon /> <span>{t('Light')}</span>
            </CommandItem>
            <CommandItem onSelect={() => runCommand(() => setTheme('dark'))}>
              <MoonIcon className='scale-90' />
              <span>{t('Dark')}</span>
            </CommandItem>
            <CommandItem onSelect={() => runCommand(() => setTheme('system'))}>
              <LaptopIcon />
              <span>{t('System')}</span>
            </CommandItem>
          </CommandGroup>
        </CommandList>
      </Command>
    </CommandDialog>
  )
}
