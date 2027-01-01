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

import { Alert, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'

import { hasMetricsError, type MetricsQuery } from '../api'

export function ModelMetricsWarning(props: {
  query: Pick<MetricsQuery, 'data' | 'isError' | 'isFetching' | 'refetch'>
}) {
  const { t } = useTranslation()
  if (!hasMetricsError(props.query)) return null

  let message = t('Could not load performance metrics.')
  if (
    props.query.data?.data?.channel_tests_unavailable &&
    !props.query.isError
  ) {
    message = t('Could not load channel test results.')
  } else if (props.query.data) {
    message = t(
      'Could not refresh performance metrics. Showing the last available data.'
    )
  }
  return (
    <Alert
      tone='warning'
      className='flex flex-wrap items-center justify-between gap-2'
    >
      <AlertTitle>{message}</AlertTitle>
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
