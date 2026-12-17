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
  ChartBarIcon,
  CodeBlockIcon,
  GraduationCapIcon,
  NotepadIcon,
} from '@phosphor-icons/react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { TerminalCaret } from '@/components/terminal-caret'
import { Button } from '@/components/ui/button'

type PlaygroundEmptyStateProps = {
  onSelectPrompt: (prompt: string) => void
  /** The prompts wait until a model is chosen. */
  promptsDisabled?: boolean
  /** Why the chat cannot start, shown instead of the prompts. */
  notice?: ReactNode
}

const starterPrompts = [
  { icon: ChartBarIcon, text: 'Analyze data' },
  { icon: NotepadIcon, text: 'Summarize text' },
  { icon: CodeBlockIcon, text: 'Code' },
  { icon: GraduationCapIcon, text: 'Get advice' },
]

export function PlaygroundEmptyState({
  onSelectPrompt,
  promptsDisabled = false,
  notice,
}: PlaygroundEmptyStateProps) {
  const { t } = useTranslation()

  return (
    <section
      aria-labelledby='playground-empty-title'
      className='flex min-h-[min(520px,calc(100svh-18rem))] items-center justify-center py-3 md:py-12'
    >
      <div className='grid w-full max-w-xl gap-6'>
        <div className='grid justify-items-center gap-2 text-center'>
          <h2
            id='playground-empty-title'
            className='font-mono text-2xl font-semibold tracking-tight text-balance md:text-[1.625rem]'
          >
            {t('Start a new chat')}
            <TerminalCaret />
          </h2>
          {!notice && (
            <p className='text-muted-foreground max-w-md text-sm leading-6 text-balance'>
              {t(
                'Test a model with a starter prompt, or write your own request below.'
              )}
            </p>
          )}
        </div>

        {notice ?? (
          <div className='grid gap-2 sm:grid-cols-2 sm:gap-3'>
            {starterPrompts.map(({ icon: Icon, text }) => {
              const prompt = t(text)

              return (
                <Button
                  className='bg-card hover:border-brand-border h-auto min-h-11 justify-start gap-3 px-4 py-2.5 text-left whitespace-normal sm:min-h-14'
                  disabled={promptsDisabled}
                  key={text}
                  onClick={() => onSelectPrompt(prompt)}
                  variant='outline'
                >
                  <Icon
                    aria-hidden='true'
                    className='text-muted-foreground group-hover/button:text-signal group-focus-visible/button:text-signal size-5'
                  />
                  <span>{prompt}</span>
                </Button>
              )
            })}
          </div>
        )}
      </div>
    </section>
  )
}
