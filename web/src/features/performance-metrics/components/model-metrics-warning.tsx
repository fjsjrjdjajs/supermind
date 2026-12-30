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
import type { UseQueryResult } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import { Alert, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'

import { hasMetricsError } from '../api'

export function ModelMetricsWarning(props: {
  query: Pick<UseQueryResult, 'data' | 'isError' | 'isFetching' | 'refetch'>
}) {
  const { t } = useTranslation()
  if (!hasMetricsError(props.query)) return null
  return (
    <Alert
      tone='warning'
      className='flex flex-wrap items-center justify-between gap-2'
    >
      <AlertTitle>
        {props.query.data
          ? t(
              'Could not refresh performance metrics. Showing the last available data.'
            )
          : t('Could not load performance metrics.')}
      </AlertTitle>
      <Button
        variant='outline'
        size='sm'
        disabled={props.query.isFetching}
        onClick={() => void props.query.refetch()}
      >
        {t('Retry')}
      </Button>
    </Alert>
  )
}
