import { useEffect, useState, type FormEvent } from 'react'
import { apiRequest } from '../api/client'
import { errorMessage } from '../lib/format'
import { roleLabel, STAFF_ROLES } from '../lib/records'
import { useSession } from '../session/session'
import type { Member } from '../types'
import { Modal } from './common'
import { DepartmentAdmin } from './DepartmentAdmin'

export function ChangePasswordForm() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const formElement = event.currentTarget
    const form = new FormData(formElement)
    const password = String(form.get('password') ?? '')
    if (password !== form.get('confirmPassword')) {
      setError('New passwords do not match')
      return
    }
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const result = await apiRequest<{ message: string }>('/users/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword: form.get('currentPassword'), password, confirmPassword: form.get('confirmPassword') }),
      })
      setNotice(result.message)
      formElement.reset()
    } catch (changeError) {
      setError(errorMessage(changeError, 'Could not change password'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="settings-section" onSubmit={submit} aria-labelledby="change-password-title">
      <h3 id="change-password-title">Change password</h3>
      <label>Current password<input type="password" name="currentPassword" autoComplete="current-password" required maxLength={256} /></label>
      <label>New password<input type="password" name="password" autoComplete="new-password" minLength={10} maxLength={256} required placeholder="At least 10 characters" /></label>
      <label>Confirm new password<input type="password" name="confirmPassword" autoComplete="new-password" minLength={10} maxLength={256} required /></label>
      {error && <p className="form-error" role="alert">{error}</p>}
      {notice && <p className="auth-notice" role="status">{notice}</p>}
      <button className="button button-primary" type="submit" disabled={busy}>{busy ? 'Updating…' : 'Change password'}</button>
    </form>
  )
}

export function TeamAdmin({ currentEmail }: { currentEmail: string }) {
  const [members, setMembers] = useState<Member[]>([])
  const [error, setError] = useState('')
  const [inviteLink, setInviteLink] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    apiRequest<Member[]>('/organization/members')
      .then((result) => { if (!cancelled) setMembers(result) })
      .catch((loadError: unknown) => { if (!cancelled) setError(errorMessage(loadError, 'Could not load team')) })
    return () => { cancelled = true }
  }, [])

  async function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setBusy(true)
    setError('')
    setInviteLink('')
    try {
      const result = await apiRequest<{ inviteUrl: string }>('/organization/invitations', { method: 'POST', body: JSON.stringify({ email: form.get('email'), role: form.get('role') }) })
      setInviteLink(result.inviteUrl)
    } catch (inviteError) {
      setError(errorMessage(inviteError, 'Could not create invitation'))
    } finally {
      setBusy(false)
    }
  }

  async function changeRole(member: Member, role: string) {
    setError('')
    try {
      const updated = await apiRequest<Member>(`/organization/members/${member.id}/role`, { method: 'PATCH', body: JSON.stringify({ role }) })
      setMembers((current) => current.map((entry) => entry.id === updated.id ? updated : entry))
    } catch (roleError) {
      setError(errorMessage(roleError, 'Could not change role'))
    }
  }

  return <div className="team-admin settings-section">
    <h3>Team</h3>
    <form className="team-invite" onSubmit={invite}>
      <input type="email" name="email" placeholder="colleague@clinic.com" required aria-label="Invitee email" />
      <select name="role" defaultValue="nurse" aria-label="Role">{STAFF_ROLES.map((role) => <option key={role} value={role}>{roleLabel(role)}</option>)}</select>
      <button className="button button-primary" type="submit" disabled={busy}>{busy ? 'Inviting…' : 'Invite'}</button>
    </form>
    {inviteLink && <p className="auth-notice">Share this single-use link privately with the invitee (it expires): <input readOnly value={inviteLink} onFocus={(event) => event.currentTarget.select()} aria-label="Invitation link" /></p>}
    {error && <p className="form-error" role="alert">{error}</p>}
    <ul className="team-list">{members.map((member) => <li key={member.id}><span>{member.email}</span>{member.email === currentEmail ? <strong>{roleLabel(member.role)} (you)</strong> : <select value={member.role} aria-label={`Role for ${member.email}`} onChange={(event) => void changeRole(member, event.currentTarget.value)}>{[...STAFF_ROLES, 'pending'].map((role) => <option key={role} value={role}>{roleLabel(role)}</option>)}</select>}</li>)}</ul>
  </div>
}

export function AccountSettings({ onClose }: { onClose: () => void }) {
  const { profile, can } = useSession()
  return (
    <Modal eyebrow="ACCOUNT" title="Settings" onClose={onClose}>
      <div className="settings-content">
        <div className="settings-row"><span>Email address</span><strong>{profile.email}</strong></div>
        <div className="settings-row"><span>Organization</span><strong>{profile.organizationName || 'None'}</strong></div>
        <div className="settings-row"><span>Role</span><strong>{roleLabel(profile.role)}</strong></div>
        <ChangePasswordForm />
        {can('organization:manage') && <TeamAdmin currentEmail={profile.email} />}
        {can('organization:manage') && <DepartmentAdmin />}
        <div className="modal-footer settings-footer"><button className="button button-primary" type="button" onClick={onClose}>Done</button></div>
      </div>
    </Modal>
  )
}
