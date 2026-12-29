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
  Children,
  isValidElement,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react'

import { cn } from '@/lib/utils'

import { Main } from './main'
import { PageFooterProvider } from './page-footer'

type SlotProps = { children?: ReactNode }

function SectionPageLayoutTitle(_props: SlotProps) {
  return null
}
SectionPageLayoutTitle.displayName = 'SectionPageLayout.Title'

/** Badges shown beside the title, outside the page heading. */
function SectionPageLayoutTitleMeta(_props: SlotProps) {
  return null
}
SectionPageLayoutTitleMeta.displayName = 'SectionPageLayout.TitleMeta'

function SectionPageLayoutActions(_props: SlotProps) {
  return null
}
SectionPageLayoutActions.displayName = 'SectionPageLayout.Actions'

function SectionPageLayoutContent(_props: SlotProps) {
  return null
}
SectionPageLayoutContent.displayName = 'SectionPageLayout.Content'

function SectionPageLayoutBreadcrumb(_props: SlotProps) {
  return null
}
SectionPageLayoutBreadcrumb.displayName = 'SectionPageLayout.Breadcrumb'

export type SectionPageLayoutProps = {
  children: ReactNode
  fixedContent?: boolean
  stackActionsOnMobile?: boolean
  /** Place the title and individual action groups on one responsive grid. */
  headerGridClassName?: string
}

export function SectionPageLayout(props: SectionPageLayoutProps) {
  const [footerContainer, setFooterContainer] = useState<HTMLDivElement | null>(
    null
  )

  let title: ReactNode = null
  let titleMeta: ReactNode = null
  let actions: ReactNode = null
  let content: ReactNode = null
  let breadcrumb: ReactNode = null

  Children.forEach(props.children, (node) => {
    if (!isValidElement(node)) return
    const child = node as ReactElement<SlotProps>
    if (child.type === SectionPageLayoutTitle) title = child.props.children
    else if (child.type === SectionPageLayoutTitleMeta) {
      titleMeta = child.props.children
    } else if (child.type === SectionPageLayoutActions) {
      actions = child.props.children
    } else if (child.type === SectionPageLayoutContent) {
      content = child.props.children
    } else if (child.type === SectionPageLayoutBreadcrumb) {
      breadcrumb = child.props.children
    }
  })

  return (
    <PageFooterProvider container={footerContainer}>
      <Main>
        <div className='short-table-page:overflow-y-auto short-table-page:has-[[aria-describedby=bulk-actions-description]]:scroll-pb-20 mx-auto flex min-h-0 w-full max-w-[96rem] flex-1 flex-col'>
          <div
            className={cn(
              'shrink-0 px-4 pt-4 pb-1 sm:px-6 sm:pt-5',
              props.headerGridClassName && '@container/section-header'
            )}
          >
            {breadcrumb != null && (
              <div className='mb-2 sm:mb-3'>{breadcrumb}</div>
            )}
            <div
              className={
                props.headerGridClassName
                  ? cn('grid items-center gap-2', props.headerGridClassName)
                  : 'flex flex-wrap items-end justify-between gap-x-3 gap-y-2 sm:gap-x-4'
              }
            >
              <div
                className={
                  props.stackActionsOnMobile
                    ? 'min-w-0 flex-auto max-sm:basis-full'
                    : 'min-w-0 flex-auto'
                }
              >
                {titleMeta == null ? (
                  <h1 className='text-xl leading-8 font-semibold tracking-tight wrap-anywhere sm:text-2xl sm:leading-8'>
                    {title}
                  </h1>
                ) : (
                  // The heading names the page as the sidebar does; badges
                  // such as a setting's value sit beside it.
                  <div className='flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1'>
                    <h1 className='min-w-0 text-lg leading-8 font-semibold tracking-tight wrap-anywhere sm:text-2xl sm:leading-8'>
                      {title}
                    </h1>
                    {titleMeta}
                  </div>
                )}
              </div>
              {props.headerGridClassName
                ? actions
                : actions != null && (
                    <div
                      className={cn(
                        'flex max-w-full shrink-0 flex-wrap items-center justify-end gap-2 max-sm:grow sm:gap-x-4',
                        props.stackActionsOnMobile &&
                          'max-sm:w-full sm:@max-[36rem]/content:has-[>button+button]:w-full sm:@max-[36rem]/content:[&>button]:flex-1'
                      )}
                    >
                      {actions}
                    </div>
                  )}
            </div>
          </div>

          <div
            data-slot='section-page-content'
            className={
              props.fixedContent
                ? 'short-table-page:flex-none short-table-page:overflow-visible min-h-0 flex-1 overflow-hidden px-4 pt-3 pb-4 sm:px-6 sm:pb-5'
                : 'min-h-0 flex-1 overflow-auto px-4 pt-3 pb-4 sm:px-6 sm:pb-5'
            }
          >
            {content}
          </div>

          <div
            ref={setFooterContainer}
            className='bg-background shrink-0 border-t px-4 py-2.5 empty:hidden sm:px-6 sm:py-3'
          />
        </div>
      </Main>
    </PageFooterProvider>
  )
}

SectionPageLayout.Title = SectionPageLayoutTitle
SectionPageLayout.TitleMeta = SectionPageLayoutTitleMeta
SectionPageLayout.Actions = SectionPageLayoutActions
SectionPageLayout.Content = SectionPageLayoutContent
SectionPageLayout.Breadcrumb = SectionPageLayoutBreadcrumb
