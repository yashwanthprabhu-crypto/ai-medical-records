export const API_BASE: string = import.meta.env.VITE_API_BASE_URL ?? '/api'

/** Dispatched on window when a signed-in request gets 401 (session expired or revoked). */
export const UNAUTHORIZED_EVENT = 'careledger:unauthorized'

/** Auth endpoints answer 401 for wrong credentials; that is not a lost session. */
const CREDENTIAL_PATHS = ['/users/login', '/users/reset-password', '/users/me']

/** An API error with the HTTP status, so callers can react to 401/403/404. */
export class ApiError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

/** Removes the `{ success, data }` envelope (tolerates double wrapping). */
export function unwrap<T>(value: unknown): T {
  let result = value
  while (result && typeof result === 'object' && 'success' in result && (result as { success?: boolean }).success && 'data' in result) {
    result = (result as { data: unknown }).data
  }
  return result as T
}

async function send(path: string, init: RequestInit): Promise<Response> {
  const headers = new Headers(init.headers)
  if (init.body && !(init.body instanceof FormData)) headers.set('Content-Type', 'application/json')
  return fetch(`${API_BASE}${path}`, { ...init, headers, credentials: 'include' })
}

async function parse<T>(response: Response, path: string): Promise<T> {
  const body: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    if (response.status === 401 && !CREDENTIAL_PATHS.some((prefix) => path.startsWith(prefix))) {
      window.dispatchEvent(new Event(UNAUTHORIZED_EVENT))
    }
    const message = body && typeof body === 'object' && 'message' in body ? (body as { message: unknown }).message : undefined
    const text = Array.isArray(message) ? message.join(', ') : typeof message === 'string' && message ? message : `Request failed (${response.status})`
    throw new ApiError(response.status, text)
  }
  return unwrap<T>(body)
}

export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  return parse<T>(await send(path, init), path)
}

export type ListParams = {
  search?: string
  limit?: number
  offset?: number
  sort?: string
  [key: string]: string | number | undefined
}

export type ListResult<T> = { items: T[]; total: number }

export function listPath(path: string, params: ListParams = {}): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') query.set(key, String(value))
  }
  const text = query.toString()
  return text ? `${path}?${text}` : path
}

/** GET a list endpoint; the total comes from the X-Total-Count header. */
export async function apiList<T>(path: string, params: ListParams = {}): Promise<ListResult<T>> {
  const response = await send(listPath(path, params), {})
  const items = await parse<T[]>(response, path)
  const header = Number(response.headers.get('X-Total-Count'))
  return { items, total: Number.isFinite(header) && response.headers.has('X-Total-Count') ? header : items.length }
}

export function downloadUrl(documentId: number): string {
  return `${API_BASE}/documents/${documentId}/file`
}
