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
import { useQuery } from '@tanstack/react-query'

import { requireServerSuccess } from '@/lib/server-error-message'

import { getTagModels } from '../api'

export function useTagModels(tag: string | null) {
  const { data, isSuccess, isError, fetchStatus, refetch } = useQuery({
    queryKey: ['tag-models', tag],
    queryFn: async ({ signal }) =>
      tag ? requireServerSuccess(await getTagModels(tag, signal)) : null,
    enabled: !!tag,
    staleTime: 0,
    meta: { redirectOn500: false, errorToast: false },
  })

  // Only a completed read for this opening may seed a tag-wide replacement.
  const ready = !!tag && isSuccess && fetchStatus === 'idle'
  return {
    models: ready ? (data?.data ?? '') : null,
    failed: isError && fetchStatus === 'idle',
    retry: refetch,
  }
}
