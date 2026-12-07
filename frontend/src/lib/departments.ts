import { useCallback, useEffect, useState } from 'react'
import { apiRequest } from '../api/client'
import type { DepartmentSummary } from '../types'

/**
 * The organization's departments with counts. `reload` refetches; `update`
 * changes the local list after a successful create, rename or delete.
 */
export function useDepartments(): {
  departments: DepartmentSummary[]
  loading: boolean
  reload: () => void
  update: (change: (current: DepartmentSummary[]) => DepartmentSummary[]) => void
} {
  const [departments, setDepartments] = useState<DepartmentSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [version, setVersion] = useState(0)

  useEffect(() => {
    let cancelled = false
    apiRequest<DepartmentSummary[]>('/departments')
      .then((result) => { if (!cancelled) setDepartments(result) })
      .catch(() => { if (!cancelled) setDepartments([]) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [version])

  const reload = useCallback(() => setVersion((current) => current + 1), [])
  return { departments, loading, reload, update: setDepartments }
}
