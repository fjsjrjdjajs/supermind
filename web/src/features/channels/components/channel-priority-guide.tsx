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
  ArrowLineDownIcon,
  QuestionIcon,
  StackIcon,
  PauseIcon,
  PlayIcon,
  ArrowCounterClockwiseIcon,
} from '@phosphor-icons/react'
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { DataTableViewMode } from '@/components/data-table'
import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useMediaQuery } from '@/hooks/use-media-query'
import { cn } from '@/lib/utils'

import { ChannelPriorityDemo } from './channel-priority-demo'

export function ChannelPriorityGuide(props: {
  open: boolean
  viewMode: DataTableViewMode
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()
  const [playback, setPlayback] = useState(0)
  const [demo, setDemo] = useState<'same' | 'insert'>('same')
  const [playing, setPlaying] = useState(true)
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)')
  // Keep the entire demonstration visible beside the controls on a short screen.
  const sideBySide = useMediaQuery(
    '(min-width: 35rem) and (min-height: 20rem) and (max-height: 30rem)'
  )
  const nextDemo = useCallback(() => {
    setDemo((mode) => (mode === 'same' ? 'insert' : 'same'))
  }, [])
  const handleOpenChange = (open: boolean) => {
    if (!open) {
      setDemo('same')
      setPlaying(true)
    }
    props.onOpenChange(open)
  }
  return (
    <Dialog
      open={props.open}
      onOpenChange={handleOpenChange}
      title={t('Drag to set channel priority')}
      description={t('Changes save on drop. You can undo the last move.')}
      contentClassName={
        sideBySide
          ? 'min-h-[min(18rem,var(--dialog-available-height))] max-w-[min(44rem,100%-2rem)]! gap-2 px-3! py-2!'
          : 'sm:max-w-lg'
      }
      headerClassName={
        sideBySide ? 'min-h-8 flex-row items-center gap-3 pe-8' : 'pr-5'
      }
      titleClassName={sideBySide ? 'shrink-0 pe-0!' : undefined}
      descriptionClassName={sideBySide ? 'text-xs leading-4' : undefined}
      bodyClassName={sideBySide ? 'w-[calc(50%-0.125rem)]' : undefined}
      trigger={
        <Button
          type='button'
          variant='outline'
          size='icon'
          className='text-muted-foreground'
          aria-label={t('Drag mode help')}
          title={t('Drag mode help')}
        >
          <QuestionIcon className='size-4' aria-hidden />
        </Button>
      }
      footerClassName={cn(
        'flex-row items-center justify-between sm:justify-between',
        sideBySide &&
          'mx-0! mt-auto mb-0! w-[calc(50%-0.375rem)] rounded-none bg-transparent px-0! pt-2! pb-0!'
      )}
      footer={
        <>
          <div className='flex min-w-0 items-center gap-1'>
            <Button
              type='button'
              variant='ghost'
              aria-label={t('Replay drag demo')}
              className='min-w-0 shrink whitespace-normal max-sm:px-2'
              onClick={() => {
                setDemo('same')
                setPlaying(true)
                setPlayback((value) => value + 1)
              }}
            >
              <ArrowCounterClockwiseIcon className='size-4' aria-hidden />
              {t('Replay')}
            </Button>
            {!reduced && (
              <Button
                type='button'
                variant='ghost'
                size='icon'
                aria-label={
                  playing ? t('Pause drag demo') : t('Resume drag demo')
                }
                title={playing ? t('Pause drag demo') : t('Resume drag demo')}
                onClick={() => setPlaying((value) => !value)}
              >
                {playing ? (
                  <PauseIcon className='size-4' aria-hidden />
                ) : (
                  <PlayIcon className='size-4' aria-hidden />
                )}
              </Button>
            )}
          </div>
          <Button type='button' onClick={() => handleOpenChange(false)}>
            {t('Close')}
          </Button>
        </>
      }
    >
      <Tabs
        value={demo}
        onValueChange={(value) => {
          if (value === 'same' || value === 'insert') setDemo(value)
        }}
        className={sideBySide ? 'gap-2' : 'gap-3'}
      >
        <TabsList
          aria-label={t('Drag mode help')}
          className={cn(
            'grid w-full grid-cols-2 group-data-horizontal/tabs:h-auto',
            sideBySide && '[&>button]:py-1 [&>button]:text-xs'
          )}
        >
          <TabsTrigger
            value='same'
            className='data-active:text-signal h-auto min-h-9 px-2 py-2 text-xs whitespace-normal'
          >
            <StackIcon className='size-4 shrink-0' aria-hidden />
            <span>{t('Join the same priority tier')}</span>
          </TabsTrigger>
          <TabsTrigger
            value='insert'
            className='data-active:text-warning-text h-auto min-h-9 px-2 py-2 text-xs whitespace-normal'
          >
            <ArrowLineDownIcon className='size-4 shrink-0' aria-hidden />
            <span>{t('Insert a new priority tier')}</span>
          </TabsTrigger>
        </TabsList>
        {(['same', 'insert'] as const).map((mode) => (
          <TabsContent key={mode} value={mode}>
            {props.open && demo === mode && (
              <ChannelPriorityDemo
                key={`${props.viewMode}:${mode}:${playback}`}
                viewMode={props.viewMode}
                mode={mode}
                playing={playing}
                sideBySide={sideBySide}
                onComplete={nextDemo}
              />
            )}
          </TabsContent>
        ))}
      </Tabs>
    </Dialog>
  )
}
