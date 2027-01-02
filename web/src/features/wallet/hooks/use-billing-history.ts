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
import { QueryClientContext } from '@tanstack/react-query'
import i18next from 'i18next'
import { useState, useEffect, useCallback, useContext, useRef } from 'react'
import { toast } from 'sonner'

import { useIsAdmin } from '@/hooks/use-admin'
import { useDebounce } from '@/hooks/use-debounce'
import { selfQueryOptions } from '@/hooks/use-self-query'
import { handleServerError } from '@/lib/handle-server-error'
import { useAuthStore } from '@/stores/auth-store'

import {
  getUserBillingHistory,
  getAllBillingHistory,
  completeOrder,
  isApiSuccess,
} from '../api'
import type { TopupRecord } from '../types'

// ============================================================================
// Billing History Hook
// ============================================================================

interface UseBillingHistoryOptions {
  enabled?: boolean
  /** Initial page number */
  initialPage?: number
  /** Initial page size */
  initialPageSize?: number
}

export function useBillingHistory(options: UseBillingHistoryOptions = {}) {
  const { enabled = true, initialPage = 1, initialPageSize = 10 } = options
  const isAdmin = useIsAdmin()
  const accountId = useAuthStore(({ auth }) => auth.user?.id)
  const queryClient = useContext(QueryClientContext)

  const [records, setRecords] = useState<TopupRecord[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(initialPage)
  const [pageSize, setPageSize] = useState(initialPageSize)
  const [keyword, setKeyword] = useState('')
  const debouncedKeyword = useDebounce(keyword)
  const requestIdRef = useRef(0)
  // The dialog stays mounted while closed. Keep the last successful page
  // so a payment settled in the meantime also refreshes the wallet.
  const priorPayments = useRef(new Map<number, TopupRecord['status']>())
  const [loading, setLoading] = useState(false)
  // Keep the last successful page visible while refreshing. A failed
  // request must never be presented as an empty list of orders.
  const [status, setStatus] = useState<'initial' | 'ready' | 'error'>('initial')
  const [completing, setCompleting] = useState(false)

  /**
   * Fetch billing history
   */
  const fetchBillingHistory = useCallback(
    async (source: 'load' | 'poll' | 'verified' = 'load') => {
      const requestId = ++requestIdRef.current
      setLoading(true)
      const getHistory = isAdmin ? getAllBillingHistory : getUserBillingHistory
      const response = await getHistory(page, pageSize, debouncedKeyword).catch(
        () => undefined
      )
      if (requestId !== requestIdRef.current) return
      setLoading(false)

      if (!response || !isApiSuccess(response) || !response.data) {
        if (source !== 'poll') {
          setRecords([])
          setTotal(0)
          setStatus('error')
        }
        return
      }

      // Orders may age out of the history window between visits.
      const total = response.data.total || 0
      const lastPage = Math.max(1, Math.ceil(total / pageSize))
      if (page > lastPage) {
        setPage(lastPage)
        return
      }
      const items = response.data.items || []
      const payments = new Map<number, TopupRecord['status']>()
      let accountChanged = false
      for (const item of items) {
        if (item.payment_provider !== 'platega') continue
        if (isAdmin && item.user_id !== accountId) continue
        const previous = priorPayments.current.get(item.id)
        if (previous !== undefined && previous !== item.status) {
          accountChanged = true
        }
        payments.set(item.id, item.status)
      }
      priorPayments.current = payments
      // An explicit payment check already refreshes the shared balance.
      if (accountChanged && source !== 'verified') {
        void queryClient?.invalidateQueries({
          queryKey: selfQueryOptions.queryKey,
        })
      }
      setRecords(items)
      setTotal(total)
      setStatus('ready')
    },
    [accountId, debouncedKeyword, isAdmin, page, pageSize, queryClient]
  )

  /**
   * Complete a pending order (admin only)
   */
  const handleCompleteOrder = useCallback(
    async (tradeNo: string) => {
      if (!isAdmin) {
        toast.error(i18next.t('Admin access required'))
        return false
      }

      setCompleting(true)
      try {
        const response = await completeOrder({ trade_no: tradeNo })
        if (isApiSuccess(response)) {
          toast.success(i18next.t('Order completed successfully'))
          // Refresh the list
          await fetchBillingHistory()
          return true
        } else {
          handleServerError(response, i18next.t('Failed to complete order'))
          return false
        }
      } catch (error) {
        handleServerError(error, i18next.t('Failed to complete order'))
        return false
      } finally {
        setCompleting(false)
      }
    },
    [isAdmin, fetchBillingHistory]
  )

  /**
   * Change page
   */
  const handlePageChange = useCallback((newPage: number) => {
    setPage(newPage)
  }, [])

  /**
   * Change page size
   */
  const handlePageSizeChange = useCallback((newPageSize: number) => {
    setPageSize(newPageSize)
    setPage(1) // Reset to first page when changing page size
  }, [])

  /**
   * Search by keyword
   */
  const handleSearch = useCallback((newKeyword: string) => {
    requestIdRef.current += 1
    setKeyword(newKeyword)
    setPage(1) // Reset to first page when searching
  }, [])

  // Fetch data after the search draft has settled.
  useEffect(() => {
    if (!enabled || keyword !== debouncedKeyword) return

    void fetchBillingHistory()
    return () => {
      requestIdRef.current++
    }
  }, [enabled, debouncedKeyword, fetchBillingHistory, keyword])

  useEffect(() => {
    if (!enabled || loading || keyword !== debouncedKeyword) return
    const watching = records.some(
      (row) =>
        row.payment_provider === 'platega' &&
        (row.status === 'pending' || row.status === 'disputed')
    )
    if (!watching) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchBillingHistory('poll')
      }
    }, 30_000)
    return () => window.clearInterval(timer)
  }, [
    enabled,
    loading,
    records,
    keyword,
    debouncedKeyword,
    fetchBillingHistory,
  ])

  return {
    records,
    total,
    page,
    pageSize,
    keyword,
    loading,
    loaded: status === 'ready',
    failed: status === 'error',
    completing,
    isAdmin,
    handlePageChange,
    handlePageSizeChange,
    handleSearch,
    handleCompleteOrder,
    refresh: () => fetchBillingHistory(),
    refreshAfterVerification: () => fetchBillingHistory('verified'),
  }
}
