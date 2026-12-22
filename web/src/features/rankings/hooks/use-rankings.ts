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

import { getRankings } from '../api'
import type { RankingPeriod } from '../types'

const SNAPSHOT_TTL_MS = 5 * 60 * 1000

export function useRankings(period: RankingPeriod) {
  return useQuery({
    queryKey: ['rankings', period],
    // The previous answer stays on screen until the next one arrives, so
    // switching the period does not flash the loading state.
    placeholderData: (previousData) => previousData,
    queryFn: async () => ({
      ...requireServerSuccess(await getRankings(period)),
      period,
    }),
    staleTime: SNAPSHOT_TTL_MS,
    refetchInterval: SNAPSHOT_TTL_MS,
  })
}
