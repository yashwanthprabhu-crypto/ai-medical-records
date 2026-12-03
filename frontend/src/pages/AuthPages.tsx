import { ArrowUpRight, Eye, EyeOff } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router'
import { apiRequest } from '../api/client'
import { AuthLayout } from '../components/common'
import { errorMessage } from '../lib/format'
import { inviteFromUrl } from '../lib/invite'
import type { AccountProfile } from '../types'

type AuthMode = 'login' | 'register' | 'forgot'
const REMEMBERED_EMAIL_KEY = 'medical-records-remembered-email'


/** Sign in, sign up and "forgot password" on one screen. */
export function AuthPage({ onSignedIn }: { onSignedIn: (profile: AccountProfile) => void }) {
  const invite = inviteFromUrl()
  const [mode, setMode] = useState<AuthMode>(invite ? 'register' : 'login')
  const [rememberedEmail, setRememberedEmail] = useState(() => localStorage.getItem(REMEMBERED_EMAIL_KEY) ?? '')
  const [showPassword, setShowPassword] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [devLink, setDevLink] = useState('')

  function switchMode(next: AuthMode) {
    setMode(next)
    setError('')
    setNotice('')
    setDevLink('')
  }

  function remember(email: string, keep: boolean) {
    if (keep) localStorage.setItem(REMEMBERED_EMAIL_KEY, email)
    else localStorage.removeItem(REMEMBERED_EMAIL_KEY)
    setRememberedEmail(keep ? email : '')
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const email = String(form.get('email') ?? '').trim()
    setError('')
    setNotice('')
    setDevLink('')

    if (mode === 'forgot') {
      setBusy(true)
      try {
        const result = await apiRequest<{ message: string; developmentResetUrl?: string }>('/users/forgot-password', { method: 'POST', body: JSON.stringify({ email }) })
        setNotice(result.message)
        setDevLink(result.developmentResetUrl ?? '')
      } catch (requestError) {
        setError(errorMessage(requestError, 'Could not request a reset link'))
      } finally {
        setBusy(false)
      }
      return
    }

    const password = String(form.get('password') ?? '')
    if (mode === 'register' && password !== form.get('confirmPassword')) {
      setError('Passwords do not match')
      return
    }
    const invitationToken = String(form.get('invitationToken') ?? '').trim()
    const payload = mode === 'register'
      ? { email, password, confirmPassword: form.get('confirmPassword'), ...(invitationToken ? { invitationToken } : {}) }
      : { email, password }

    setBusy(true)
    try {
      const result = await apiRequest<{ user?: AccountProfile; message?: string; developmentVerificationUrl?: string }>(`/users/${mode}`, { method: 'POST', body: JSON.stringify(payload) })
      remember(email, mode === 'register' || form.get('rememberEmail') === 'on')
      if (!result.user) {
        // Sign-up without an invitation: the account is activated from the emailed link.
        setNotice(result.message ?? 'Check your email to finish creating your account.')
        setDevLink(result.developmentVerificationUrl ?? '')
        return
      }
      if (invite) window.history.replaceState(null, '', '/')
      onSignedIn(result.user)
    } catch (authError) {
      setError(errorMessage(authError, 'Authentication failed'))
    } finally {
      setBusy(false)
    }
  }

  const heading = mode === 'forgot' ? 'Reset your password' : mode === 'login' ? 'Sign in to Careledger' : 'Create your account'
  const subtitle = mode === 'forgot' ? 'Enter your account email and we will send reset instructions.' : mode === 'login' ? 'Access your clinical workspace securely.' : 'Set up an account to continue to your care workspace.'

  return (
    <AuthLayout eyebrow="PRIVATE BY DESIGN" headline={<>Every record,<br />in its right place.</>} lede="A calmer way to keep patient histories, visits, and documents together." step="01 / 04">
      <span className="eyebrow">{mode === 'forgot' ? 'ACCOUNT RECOVERY' : mode === 'login' ? 'WELCOME BACK' : 'WELCOME ABOARD'}</span>
      <h2>{heading}</h2>
      <p className="auth-subtitle">{subtitle}</p>
      <form className="auth-form" onSubmit={submit} key={mode}>
        <label>Email address<input type="email" name="email" autoComplete={mode === 'login' ? 'username' : 'email'} defaultValue={rememberedEmail} placeholder="you@clinic.com" maxLength={254} required /></label>
        {mode !== 'forgot' && <label>Password<span className="password-input-wrap"><input type={showPassword ? 'text' : 'password'} name="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} placeholder={mode === 'login' ? 'Enter your password' : 'Use at least 10 characters'} minLength={mode === 'register' ? 10 : undefined} maxLength={256} required /><button className="password-toggle" type="button" onClick={() => setShowPassword((shown) => !shown)} aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword}>{showPassword ? <EyeOff size={16} /> : <Eye size={16} />}</button></span></label>}
        {mode === 'register' && <label>Invitation code <small>(from your administrator; without one we email you a confirmation link and your account waits for access)</small><input type="text" name="invitationToken" defaultValue={invite} autoComplete="off" spellCheck={false} placeholder="Paste your invitation code" maxLength={64} /></label>}
        {mode === 'register' && <label>Confirm password<input type={showPassword ? 'text' : 'password'} name="confirmPassword" autoComplete="new-password" placeholder="Enter the same password again" minLength={10} maxLength={256} required /></label>}
        {mode === 'login' && <div className="auth-options"><label className="remember-email"><input type="checkbox" name="rememberEmail" defaultChecked={Boolean(rememberedEmail)} /><span>Remember email</span></label><button className="auth-inline-link" type="button" onClick={() => switchMode('forgot')}>Forgot password?</button></div>}
        {error && <p className="form-error" role="alert">{error}</p>}
        {notice && <div className="auth-notice" role="status"><p>{notice}</p>{devLink && <a href={devLink}>Open development link <ArrowUpRight size={14} /></a>}</div>}
        <button className="button button-primary auth-submit" type="submit" disabled={busy}>{busy ? 'Please wait…' : mode === 'forgot' ? 'Send reset link' : mode === 'login' ? 'Sign in' : 'Create account'} {!busy && <ArrowUpRight size={16} />}</button>
      </form>
      <p className="auth-switch">{mode === 'forgot' ? 'Remembered your password?' : mode === 'login' ? 'New to Careledger?' : 'Already have an account?'} <button type="button" onClick={() => switchMode(mode === 'login' ? 'register' : 'login')}>{mode === 'login' ? 'Create account' : 'Sign in'}</button></p>
    </AuthLayout>
  )
}

export function ResetPasswordPage() {
  const [params] = useSearchParams()
  const token = params.get('token') ?? ''
  const [error, setError] = useState('')
  const [complete, setComplete] = useState(false)
  const [saving, setSaving] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    const form = new FormData(event.currentTarget)
    const password = form.get('password')
    const confirmPassword = form.get('confirmPassword')
    if (password !== confirmPassword) {
      setError('Passwords do not match')
      return
    }
    setSaving(true)
    try {
      await apiRequest('/users/reset-password', { method: 'POST', body: JSON.stringify({ token, password, confirmPassword }) })
      setComplete(true)
    } catch (resetError) {
      setError(errorMessage(resetError, 'Could not reset password'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <AuthLayout eyebrow="ACCOUNT RECOVERY" headline={<>A fresh start<br />for your account.</>} lede="Choose a new password to get back to your care workspace." step="02 / 04">
      <span className="eyebrow">PASSWORD RESET</span>
      <h2>{complete ? 'Password updated' : 'Choose a new password'}</h2>
      <p className="auth-subtitle">{complete ? 'Your password has been changed and you have been signed out on every device. Sign in with your new password.' : 'This reset link is valid for 15 minutes and can only be used once.'}</p>
      {!complete && token && <form className="auth-form" onSubmit={submit}><label>New password<input type="password" name="password" autoComplete="new-password" minLength={10} maxLength={256} placeholder="Use at least 10 characters" required /></label><label>Confirm new password<input type="password" name="confirmPassword" autoComplete="new-password" minLength={10} maxLength={256} placeholder="Enter the same password again" required /></label>{error && <p className="form-error" role="alert">{error}</p>}<button className="button button-primary auth-submit" type="submit" disabled={saving}>{saving ? 'Updating…' : 'Update password'} <ArrowUpRight size={16} /></button></form>}
      {!token && <p className="form-error">This reset link is missing its token. Request a new one.</p>}
      {complete ? <a className="button button-primary auth-submit reset-login-link" href="/">Return to sign in <ArrowUpRight size={16} /></a> : <a className="auth-return-link" href="/">Back to sign in</a>}
    </AuthLayout>
  )
}

/**
 * Confirms the email address. Confirmation needs a click (not on page load)
 * so link scanners in mail systems cannot use up the single-use link.
 */
export function VerifyEmailPage() {
  const [params] = useSearchParams()
  const token = params.get('token') ?? ''
  const [state, setState] = useState<'idle' | 'working' | 'done' | 'error'>('idle')
  const [error, setError] = useState('')

  async function confirm() {
    setState('working')
    setError('')
    try {
      await apiRequest('/users/verify-email', { method: 'POST', body: JSON.stringify({ token }) })
      setState('done')
    } catch (verifyError) {
      setError(errorMessage(verifyError, 'Could not confirm your email'))
      setState('error')
    }
  }

  return (
    <AuthLayout eyebrow="CONFIRM EMAIL" headline="One last step." lede="Confirm your email address to activate your account." step="02 / 04">
      <span className="eyebrow">EMAIL CONFIRMATION</span>
      <h2>{state === 'done' ? 'Email confirmed' : 'Confirm your email'}</h2>
      <p className="auth-subtitle">{state === 'done' ? 'Your account is active and you are signed in.' : 'This link is valid for 24 hours and can only be used once.'}</p>
      {!token && <p className="form-error">This link is missing its token. Sign up again to get a new one.</p>}
      {token && state !== 'done' && <button className="button button-primary auth-submit" type="button" onClick={() => void confirm()} disabled={state === 'working'}>{state === 'working' ? 'Confirming…' : 'Confirm email'} <ArrowUpRight size={16} /></button>}
      {error && <p className="form-error" role="alert">{error}</p>}
      {state === 'done' ? <a className="button button-primary auth-submit reset-login-link" href="/">Continue to Careledger <ArrowUpRight size={16} /></a> : <a className="auth-return-link" href="/">Back to sign in</a>}
    </AuthLayout>
  )
}

export function AccessPendingPage({ email, onAccepted, onSignOut }: { email: string; onAccepted: () => Promise<void>; onSignOut: () => void }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function accept(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const token = String(new FormData(event.currentTarget).get('token') ?? '').trim()
    setBusy(true)
    setError('')
    try {
      await apiRequest<AccountProfile>('/users/accept-invitation', { method: 'POST', body: JSON.stringify({ token }) })
      if (inviteFromUrl()) window.history.replaceState(null, '', '/')
      await onAccepted()
    } catch (acceptError) {
      setError(errorMessage(acceptError, 'Could not accept invitation'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthLayout eyebrow="ACCESS PENDING" headline="Almost there." lede="Patient records are only visible to staff your organization has invited." step="03 / 04">
      <span className="eyebrow">SIGNED IN AS {email}</span>
      <h2>Waiting for access</h2>
      <p className="auth-subtitle">Ask your organization administrator for an invitation, then paste the code here.</p>
      <form className="auth-form" onSubmit={accept}>
        <label>Invitation code<input type="text" name="token" defaultValue={inviteFromUrl()} autoComplete="off" spellCheck={false} minLength={64} maxLength={64} required /></label>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="button button-primary auth-submit" type="submit" disabled={busy}>{busy ? 'Please wait…' : 'Join organization'} <ArrowUpRight size={16} /></button>
      </form>
      <p className="auth-switch"><button type="button" onClick={onSignOut}>Sign out</button></p>
    </AuthLayout>
  )
}
