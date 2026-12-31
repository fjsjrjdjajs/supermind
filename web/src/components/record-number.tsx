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
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { TableId } from '@/components/table-id'
import { Button } from '@/components/ui/button'
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover'

export function RecordNumber({
  number,
  id,
}: {
  number: number | string
  id?: number
}) {
  const { t } = useTranslation()
  const label = t('#{{number}}', { number })
  if (id === undefined) return <TableId value={label} />

  const showID = t('Show ID for row {{number}}', { number })
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant='outline'
            size='xs'
            className='text-muted-foreground max-w-full px-1 font-mono tabular-nums'
            aria-label={showID}
            title={showID}
          />
        }
      >
        {label}
      </PopoverTrigger>
      <PopoverContent className='w-fit flex-row items-center gap-2 p-2'>
        <PopoverTitle>{t('ID')}</PopoverTitle>
        <TableId value={id} />
        <CopyButton value={String(id)} aria-label={t('Copy ID')} />
      </PopoverContent>
    </Popover>
  )
}
