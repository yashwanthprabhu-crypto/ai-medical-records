import { useCallback, useEffect, useState } from 'react'
import { apiList, type ListParams } from '../api/client'
import { errorMessage } from './format'

export function useDebouncedValue<T>(value: T, delayMs = 250): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs)
    return () => window.clearTimeout(timer)
  }, [value, delayMs])
  return debounced
}

export type PagedList<T> = {
  items: T[]
  total: number
  loading: boolean
  loadingMore: boolean
  error: string
  hasMore: boolean
  loadMore: () => void
  reload: () => void
}

type Loaded<T> = { query: string; request: string; items: T[]; total: number; error: string }

/**
 * Loads a server-side list page by page. Changing `params` (search, sort,
 * filters) starts again from the first page. `loading` is derived from
 * whether the latest request has answered, so stale responses are ignored.
 */
export function usePagedList<T>(path: string, params: ListParams, pageSize = 50): PagedList<T> {
  const [version, setVersion] = useState(0)
  const [loaded, setLoaded] = useState<Loaded<T>>({ query: '', request: '', items: [], total: 0, error: '' })
  const [loadingMore, setLoadingMore] = useState(false)
  const paramsKey = JSON.stringify(params)
  const query = `${path}|${paramsKey}|${pageSize}`
  const request = `${query}|${version}`

  useEffect(() => {
    let cancelled = false
    apiList<T>(path, { ...(JSON.parse(paramsKey) as ListParams), limit: pageSize, offset: 0 })
      .then((result) => { if (!cancelled) setLoaded({ query, request, items: result.items, total: result.total, error: '' }) })
      .catch((loadError: unknown) => { if (!cancelled) setLoaded({ query, request, items: [], total: 0, error: errorMessage(loadError, 'Could not load records') }) })
    return () => { cancelled = true }
  }, [path, paramsKey, pageSize, query, request])

  // A reload (same query) keeps showing the current rows; a new query shows "loading".
  const loading = loaded.query !== query

  const loadMore = useCallback(() => {
    setLoadingMore(true)
    apiList<T>(path, { ...(JSON.parse(paramsKey) as ListParams), limit: pageSize, offset: loaded.items.length })
      .then((result) => setLoaded((current) => current.request === request ? { ...current, items: [...current.items, ...result.items], total: result.total } : current))
      .catch((loadError: unknown) => setLoaded((current) => ({ ...current, error: errorMessage(loadError, 'Could not load more records') })))
      .finally(() => setLoadingMore(false))
  }, [path, paramsKey, pageSize, loaded.items.length, request])

  const reload = useCallback(() => setVersion((current) => current + 1), [])

  return {
    items: loading ? [] : loaded.items,
    total: loaded.total,
    loading,
    loadingMore,
    error: loaded.error,
    hasMore: !loading && loaded.items.length < loaded.total,
    loadMore,
    reload,
  }
}
