import { render } from '@testing-library/react'
import type { ReactElement } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { vi } from 'vitest'
import { makeSession, SessionContext } from '../session/session'
import type { AccountProfile } from '../types'

export const RECEPTIONIST_PERMISSIONS = ['patient:read', 'patient:write', 'visit:read', 'visit:write', 'document:read', 'document:write', 'document:upload', 'document:download', 'doctor:read']
export const NURSE_PERMISSIONS = [...RECEPTIONIST_PERMISSIONS, 'clinical:read', 'clinical:write']

export function profile(role: string, permissions: string[]): AccountProfile {
  return { id: 1, email: `${role}@example.test`, role, organizationId: 1, organizationName: 'Synthetic Clinic', permissions }
}

type MockResponse = { status?: number; body?: unknown; total?: number }

/** Replaces fetch with a router of `METHOD path` (path without query) -> response. Records every call. */
export function mockApi(routes: Record<string, MockResponse | ((url: URL, init?: RequestInit) => MockResponse)>) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost')
    const key = `${init?.method ?? 'GET'} ${url.pathname.replace(/^\/api/, '')}`
    const route = routes[key]
    if (!route) return new Response(JSON.stringify({ statusCode: 404, message: `No mock for ${key}` }), { status: 404 })
    const result = typeof route === 'function' ? route(url, init) : route
    const status = result.status ?? 200
    const payload = status >= 400 ? result.body : { success: true, data: result.body }
    const headers = new Headers({ 'Content-Type': 'application/json' })
    if (result.total !== undefined) headers.set('X-Total-Count', String(result.total))
    return new Response(JSON.stringify(payload), { status, headers })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

/** Renders `element` at `path` inside a signed-in session with the given profile. */
export function renderSignedIn(element: ReactElement, { path = '/', route = '/', user = profile('nurse', NURSE_PERMISSIONS) }: { path?: string; route?: string; user?: AccountProfile } = {}) {
  const session = makeSession(user, async () => undefined, async () => undefined)
  return render(
    <SessionContext.Provider value={session}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path={route} element={element} />
          <Route path="*" element={<div>Other page</div>} />
        </Routes>
      </MemoryRouter>
    </SessionContext.Provider>,
  )
}
