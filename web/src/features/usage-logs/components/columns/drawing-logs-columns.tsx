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
  IntersectIcon,
  FileTextIcon,
  QuestionIcon,
  ImageIcon,
  ArrowsOutIcon,
  ArrowsOutCardinalIcon,
  PaintBrushIcon,
  ArrowsClockwiseIcon,
  ScissorsIcon,
  ShuffleIcon,
  UploadSimpleIcon,
  UserCircleIcon,
  VideoCameraIcon,
  MagicWandIcon,
  MagnifyingGlassPlusIcon,
  type Icon as PhosphorIcon,
} from '@phosphor-icons/react'
import type { ColumnDef } from '@tanstack/react-table'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { StatusBadge } from '@/components/status-badge'
import { formatTimestampToDate } from '@/lib/format'

import { MJ_TASK_TYPES } from '../../constants'
import {
  mjTaskTypeMapper,
  mjStatusMapper,
  mjSubmitResultMapper,
} from '../../lib/mappers'
import type { MidjourneyLog } from '../../types'
import { ImageDialog } from '../dialogs/image-dialog'
import { PromptDialog } from '../dialogs/prompt-dialog'
import {
  createDurationColumn,
  createChannelColumn,
  createProgressColumn,
  createFailReasonColumn,
} from './column-helpers'

const drawingTypeIconMap: Record<string, PhosphorIcon> = {
  [MJ_TASK_TYPES.IMAGINE]: ImageIcon,
  [MJ_TASK_TYPES.UPSCALE]: ArrowsOutIcon,
  [MJ_TASK_TYPES.VIDEO]: VideoCameraIcon,
  [MJ_TASK_TYPES.EDITS]: PaintBrushIcon,
  [MJ_TASK_TYPES.VARIATION]: ShuffleIcon,
  [MJ_TASK_TYPES.HIGH_VARIATION]: ShuffleIcon,
  [MJ_TASK_TYPES.LOW_VARIATION]: ShuffleIcon,
  [MJ_TASK_TYPES.PAN]: ArrowsOutCardinalIcon,
  [MJ_TASK_TYPES.DESCRIBE]: FileTextIcon,
  [MJ_TASK_TYPES.BLEND]: IntersectIcon,
  [MJ_TASK_TYPES.UPLOAD]: UploadSimpleIcon,
  [MJ_TASK_TYPES.SHORTEN]: ScissorsIcon,
  [MJ_TASK_TYPES.REROLL]: ArrowsClockwiseIcon,
  [MJ_TASK_TYPES.INPAINT]: MagicWandIcon,
  [MJ_TASK_TYPES.SWAP_FACE]: UserCircleIcon,
  [MJ_TASK_TYPES.ZOOM]: MagnifyingGlassPlusIcon,
  [MJ_TASK_TYPES.CUSTOM_ZOOM]: MagnifyingGlassPlusIcon,
}

function getDrawingTypeIcon(action: string): PhosphorIcon {
  return drawingTypeIconMap[action] ?? QuestionIcon
}

export function useDrawingLogsColumns(
  isAdmin: boolean
): ColumnDef<MidjourneyLog>[] {
  const { t } = useTranslation()
  return useMemo(() => {
    const columns: ColumnDef<MidjourneyLog>[] = [
      {
        accessorKey: 'submit_time',
        header: t('Submit Time'),
        cell: ({ row }) => {
          const log = row.original
          const submitTime = row.getValue('submit_time') as number

          return (
            <div className='flex min-w-0 flex-col gap-0.5 in-data-[slot=table-cell]:items-center'>
              <span className='truncate font-mono text-xs tabular-nums'>
                {formatTimestampToDate(submitTime, 'milliseconds')}
              </span>
              <StatusBadge
                label={t(mjStatusMapper.getLabel(log.status))}
                variant={mjStatusMapper.getVariant(log.status)}
                size='sm'
                copyable={false}
              />
            </div>
          )
        },
        size: 180,
      },
    ]

    if (isAdmin) {
      columns.push(
        createChannelColumn<MidjourneyLog>({ headerLabel: t('Channel') })
      )
    }

    columns.push({
      accessorKey: 'action',
      header: t('Type'),
      meta: { detailsBelow: 944 },
      cell: ({ row }) => {
        const action = row.getValue('action') as string
        return (
          <StatusBadge
            label={t(mjTaskTypeMapper.getLabel(action))}
            variant={mjTaskTypeMapper.getVariant(action)}
            icon={getDrawingTypeIcon(action)}
            size='sm'
            copyable={false}
          />
        )
      },
    })

    columns.push({
      accessorKey: 'mj_id',
      header: t('Task ID'),
      cell: ({ row }) => {
        const mjId = row.getValue('mj_id') as string

        if (!mjId) {
          return <span className='text-subtle-foreground text-xs'>-</span>
        }

        return (
          <div className='flex max-w-[160px] flex-col gap-0.5 @max-[56rem]/table:max-w-28'>
            <StatusBadge
              label={mjId}
              copyText={mjId}
              variant='neutral'
              size='sm'
              className='border-border/60 bg-muted/30 !text-foreground max-w-full truncate rounded-md border px-1.5 py-0.5 font-mono'
            />
          </div>
        )
      },
      meta: { mobileTitle: true, hasContent: (log) => !!log.mj_id },
    })

    columns.push(
      createDurationColumn<MidjourneyLog>({
        submitTimeKey: 'submit_time',
        finishTimeKey: 'finish_time',
        headerLabel: t('Duration'),
      })
    )

    if (isAdmin) {
      columns.push({
        accessorKey: 'code',
        header: t('Submit Result'),
        meta: { detailsBelow: 1296 },
        cell: ({ row }) => {
          const code = row.getValue('code') as number

          return (
            <StatusBadge
              label={t(mjSubmitResultMapper.getLabel(String(code)))}
              variant={mjSubmitResultMapper.getVariant(String(code))}
              size='sm'
              copyable={false}
            />
          )
        },
      })
    }

    columns.push(
      createProgressColumn<MidjourneyLog>({ headerLabel: t('Progress') }),
      {
        accessorKey: 'image_url',
        meta: { hasContent: (log) => !!log.image_url },
        header: t('Image'),
        cell: function ImageCell({ row }) {
          const log = row.original
          const imageUrl = row.getValue('image_url') as string
          const [dialogOpen, setDialogOpen] = useState(false)

          if (!imageUrl) {
            return <span className='text-subtle-foreground text-xs'>-</span>
          }

          return (
            <>
              <button
                type='button'
                className='group focus-ring rounded-sm text-left text-xs'
                onClick={() => setDialogOpen(true)}
                title={t('Click to view image')}
              >
                <span className='text-foreground truncate leading-snug group-hover:underline'>
                  {t('View')}
                </span>
              </button>
              <ImageDialog
                imageUrl={imageUrl}
                taskId={log.mj_id}
                open={dialogOpen}
                onOpenChange={setDialogOpen}
              />
            </>
          )
        },
      },
      {
        accessorKey: 'prompt',
        meta: { hasContent: (log) => !!log.prompt },
        header: t('Prompt'),
        cell: function PromptCell({ row }) {
          const log = row.original
          const prompt = row.getValue('prompt') as string
          const [dialogOpen, setDialogOpen] = useState(false)

          if (!prompt) {
            return <span className='text-subtle-foreground text-xs'>-</span>
          }

          return (
            <>
              <button
                type='button'
                className='group focus-ring flex max-w-[220px] items-center rounded-sm text-left text-xs @max-[75rem]/table:max-w-40 @max-[56rem]/table:max-w-28'
                onClick={() => setDialogOpen(true)}
                title={t('Click to view full prompt')}
              >
                <span className='text-muted-foreground truncate leading-snug group-hover:underline'>
                  {prompt}
                </span>
              </button>
              <PromptDialog
                prompt={prompt}
                promptEn={log.prompt_en}
                open={dialogOpen}
                onOpenChange={setDialogOpen}
              />
            </>
          )
        },
        size: 200,
        maxSize: 220,
      },
      createFailReasonColumn<MidjourneyLog>({
        headerLabel: t('Fail Reason'),
        cellTitle: t('Click to view full error message'),
      })
    )

    return columns
  }, [t, isAdmin])
}
