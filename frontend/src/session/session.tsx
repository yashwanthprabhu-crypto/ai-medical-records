import { createContext, useContext } from 'react'
import type { AccountProfile } from '../types'

export type Session = {
  profile: AccountProfile
  /** Re-reads /users/me (e.g. after joining an organization). */
  refresh: () => Promise<void>
  signOut: () => Promise<void>
  can: (permission: string) => boolean
  clinicalAccess: boolean
}

export const SessionContext = createContext<Session | null>(null)

export function useSession(): Session {
  const session = useContext(SessionContext)
  if (!session) throw new Error('useSession must be used inside a signed-in page')
  return session
}

export function makeSession(profile: AccountProfile, refresh: () => Promise<void>, signOut: () => Promise<void>): Session {
  const permissions = new Set(profile.organizationId ? profile.permissions ?? [] : [])
  return {
    profile,
    refresh,
    signOut,
    can: (permission) => permissions.has(permission),
    clinicalAccess: permissions.has('clinical:read'),
  }
}
