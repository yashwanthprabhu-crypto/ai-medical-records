import { useCallback, useEffect, useMemo, useState } from 'react'
import { Navigate, Route, Routes } from 'react-router'
import { apiRequest, UNAUTHORIZED_EVENT } from './api/client'
import { Layout } from './components/Layout'
import { hasAccess } from './lib/records'
import { AccessPendingPage, AuthPage, ResetPasswordPage, VerifyEmailPage } from './pages/AuthPages'
import { IntakePage } from './pages/IntakePage'
import { RecordDetailPage } from './pages/RecordDetailPage'
import { RecordListPage } from './pages/RecordListPage'
import { TodayPage } from './pages/TodayPage'
import { makeSession, SessionContext } from './session/session'
import type { AccountProfile } from './types'
import './Careledger.css'

export default function App() {
  return (
    <Routes>
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/verify-email" element={<VerifyEmailPage />} />
      <Route path="*" element={<SignedInArea />} />
    </Routes>
  )
}

/** Checks the session cookie, then shows sign-in, "access pending", or the workspace. */
function SignedInArea() {
  const [profile, setProfile] = useState<AccountProfile | null>(null)
  const [checking, setChecking] = useState(true)

  const refresh = useCallback(async () => {
    try {
      setProfile(await apiRequest<AccountProfile>('/users/me'))
    } catch {
      setProfile(null)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    apiRequest<AccountProfile>('/users/me')
      .then((user) => { if (!cancelled) setProfile(user) })
      .catch(() => { if (!cancelled) setProfile(null) })
      .finally(() => { if (!cancelled) setChecking(false) })
    return () => { cancelled = true }
  }, [])

  // A revoked or expired session (e.g. password changed elsewhere) returns 401: go back to sign-in.
  useEffect(() => {
    const signOutLocally = () => setProfile(null)
    window.addEventListener(UNAUTHORIZED_EVENT, signOutLocally)
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, signOutLocally)
  }, [])

  const signOut = useCallback(async () => {
    await apiRequest('/users/logout', { method: 'POST' })
    setProfile(null)
  }, [])

  const session = useMemo(() => (profile ? makeSession(profile, refresh, signOut) : null), [profile, refresh, signOut])

  if (checking) return <main className="auth-screen auth-checking" aria-live="polite">Checking your secure session…</main>
  // /users/me is needed for permissions, so reload it after sign-in.
  if (!profile || !session) return <AuthPage onSignedIn={() => void refresh()} />
  if (!hasAccess(profile)) return <AccessPendingPage email={profile.email} onAccepted={refresh} onSignOut={() => void signOut()} />

  return (
    <SessionContext.Provider value={session}>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<TodayPage />} />
          <Route path="intake" element={<IntakePage />} />
          <Route path=":type" element={<RecordListPage />} />
          <Route path=":type/:id" element={<RecordDetailPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </SessionContext.Provider>
  )
}
