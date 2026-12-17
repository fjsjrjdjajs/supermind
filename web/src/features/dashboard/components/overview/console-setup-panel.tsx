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
  ArrowUpRightIcon,
  CheckCircleIcon,
  CircleIcon,
  SparkleIcon,
} from '@phosphor-icons/react'
import { Link } from '@tanstack/react-router'
import { useId } from 'react'
import { useTranslation } from 'react-i18next'

import { buttonVariants } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import type { ConsoleSetupItem } from '@/features/dashboard/hooks/use-console-setup'
import { cn } from '@/lib/utils'

export function FirstSteps(props: {
  items: ConsoleSetupItem[]
  showModelsLink: boolean
}) {
  const { t } = useTranslation()
  const next = props.items.find((item) => !item.done && item.link)
  const checklist = (
    <ConsoleSetupPanel title={t('Get started')} items={props.items} />
  )
  if (!next?.link) return checklist

  let description: string
  let action: string
  if (next.id === 'first-request') {
    description = t(
      'Choose a model and send a message in chat, or use your API key in your application.'
    )
    action = t('Open chat')
  } else if (next.id === 'api-key') {
    description = t(
      'Use an API key to connect your application and set a spending limit.'
    )
    action = t('Create an API key')
  } else {
    description = t(
      'Fund your balance, redeem a code or choose a subscription in your wallet.'
    )
    action = t('Open wallet')
  }
  return (
    <div className='grid gap-4 @min-[60rem]/overview:grid-cols-3'>
      <section className='bg-card flex min-w-0 flex-col justify-center gap-3 rounded-lg border p-5 sm:p-7 @min-[60rem]/overview:col-span-2'>
        <h2 className='text-title flex items-center gap-2 font-medium'>
          <SparkleIcon className='text-signal size-5 shrink-0' />
          {next.label}
        </h2>
        <p className='text-muted-foreground text-ui max-w-prose'>
          {description}
        </p>
        <div className='mt-2 flex flex-wrap items-center gap-x-4 gap-y-2'>
          <Link {...next.link} className={buttonVariants()}>
            {action}
          </Link>
          {props.showModelsLink && (
            <Link to='/pricing' className={buttonVariants({ variant: 'link' })}>
              {t('View models')}
              <ArrowUpRightIcon data-icon='inline-end' />
            </Link>
          )}
        </div>
      </section>
      {checklist}
    </div>
  )
}

/**
 * A checklist of steps still to do: the super admin's console setup, or a
 * new account's first steps (`title`).
 */
export function ConsoleSetupPanel(props: {
  items: ConsoleSetupItem[]
  title?: string
}) {
  const { t } = useTranslation()
  const headingId = useId()
  const title = props.title ?? t('Console setup')
  const done = props.items.filter((item) => item.done).length
  const total = props.items.length

  return (
    <section
      aria-labelledby={headingId}
      className='bg-card min-w-0 overflow-hidden rounded-lg border'
    >
      <header className='flex min-h-12 items-center gap-3 border-b px-4 py-2.5 sm:px-5'>
        <h2 id={headingId} className='text-ui font-semibold'>
          {title}
        </h2>
        <span className='text-muted-foreground ml-auto font-mono text-xs tabular-nums'>
          {t('{{done}} of {{total}}', { done, total })}
        </span>
      </header>
      <div className='flex flex-col gap-3 p-4 sm:px-5'>
        <Progress
          value={total > 0 ? (done / total) * 100 : 0}
          aria-label={title}
          className='[&_[data-slot=progress-indicator]]:bg-brand'
        />
        <ul className='flex flex-col'>
          {props.items.map((item) => (
            <li
              key={item.id}
              className='text-ui flex min-h-9 items-center gap-2.5 py-1'
            >
              {item.done ? (
                <CheckCircleIcon
                  aria-hidden='true'
                  className='text-success size-4 shrink-0'
                />
              ) : (
                <CircleIcon
                  aria-hidden='true'
                  className='text-subtle-foreground size-4 shrink-0'
                />
              )}
              <span
                className={cn(
                  'min-w-0 wrap-anywhere',
                  item.done ? 'text-subtle-foreground' : 'text-foreground'
                )}
              >
                {item.label}
                {item.done && <span className='sr-only'>, {t('Done')}</span>}
              </span>
              {!item.done && item.link && (
                <Link
                  {...item.link}
                  // A named destination reads on its own; "Set up" needs the item.
                  aria-label={
                    item.action
                      ? undefined
                      : t('Set up {{item}}', { item: item.label })
                  }
                  className={cn(
                    buttonVariants({
                      variant: 'link',
                      size: 'sm',
                      className: 'ml-auto px-0',
                    })
                  )}
                >
                  {item.action ?? t('Set up')}
                </Link>
              )}
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
