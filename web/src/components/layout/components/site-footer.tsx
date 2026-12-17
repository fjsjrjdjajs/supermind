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
import { ArrowUpRightIcon, BookOpenTextIcon } from '@phosphor-icons/react'
import { useTranslation } from 'react-i18next'

import { HtmlContent } from '@/components/html-content'
import { buttonVariants } from '@/components/ui/button'
import { SidebarMenuButton } from '@/components/ui/sidebar'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { useSystemConfigStore } from '@/stores/system-config-store'

export function DocumentationLink(props: {
  href: string
  sidebar?: 'rail' | 'expanded'
}) {
  const { t } = useTranslation()
  const link = {
    href: props.href,
    target: '_blank',
    rel: 'noopener noreferrer',
  }
  const label = t('Docs')
  if (props.sidebar) {
    return (
      // Keep the anchor mounted when the keyboard shortcut toggles the rail.
      <Tooltip disabled={props.sidebar !== 'rail'}>
        <SidebarMenuButton
          aria-label={label}
          render={<TooltipTrigger render={<a {...link} />} />}
        >
          <BookOpenTextIcon aria-hidden='true' />
          <span className='min-w-0 flex-1 truncate'>{label}</span>
          <ArrowUpRightIcon
            aria-hidden='true'
            className='group-data-[collapsible=icon]:hidden'
          />
        </SidebarMenuButton>
        <TooltipContent side='right'>{label}</TooltipContent>
      </Tooltip>
    )
  }
  return (
    <a
      {...link}
      className={cn(
        buttonVariants({ variant: 'link', size: 'xs' }),
        'bg-brand-subtle hover:bg-accent gap-1.5 focus-visible:-outline-offset-2'
      )}
    >
      <BookOpenTextIcon aria-hidden='true' />
      {label}
    </a>
  )
}

/** Admin-configured footer text and documentation link (System Info settings). */
export function SiteFooter(props: { className?: string; hideDocs?: boolean }) {
  const footerHtml = useSystemConfigStore((s) => s.config.footerHtml?.trim())
  const docsLink = useSystemConfigStore(
    (s) => !props.hideDocs && s.config.docsLink?.trim()
  )

  if (!footerHtml && !docsLink) return null

  return (
    <footer
      className={cn(
        'text-muted-foreground flex flex-wrap items-center justify-center gap-x-4 gap-y-1 border-t px-4 py-2 text-center text-xs',
        props.className
      )}
    >
      {footerHtml && (
        <HtmlContent
          content={footerHtml}
          className='text-muted-foreground w-auto text-xs [&_*]:my-0'
        />
      )}
      {docsLink && <DocumentationLink href={docsLink} />}
    </footer>
  )
}
