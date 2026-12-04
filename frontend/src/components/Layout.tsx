import { CalendarDays, CircleUserRound, FileText, Inbox, LayoutDashboard, LogOut, Settings, Stethoscope, Users, type LucideIcon } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { NavLink, Outlet } from 'react-router'
import { errorMessage, initials } from '../lib/format'
import { roleLabel } from '../lib/records'
import { useSession } from '../session/session'
import { AccountSettings } from './AccountSettings'
import { Brand, ErrorNotice } from './common'

const NAVIGATION: { to: string; label: string; icon: LucideIcon; end?: boolean }[] = [
  { to: '/', label: 'Today', icon: LayoutDashboard, end: true },
  { to: '/intake', label: 'Intake inbox', icon: Inbox },
  { to: '/patients', label: 'Patients', icon: Users },
  { to: '/visits', label: 'Visits', icon: CalendarDays },
  { to: '/documents', label: 'Documents', icon: FileText },
  { to: '/doctors', label: 'Doctors', icon: Stethoscope },
]

/** Page header bar: breadcrumb/context on the left, page actions on the right. */
export function Topbar({ context, actions }: { context: ReactNode; actions?: ReactNode }) {
  return (
    <header className="topbar">
      <div className="topbar-context">{context}</div>
      <div className="topbar-actions">{actions}<AccountMenu /></div>
    </header>
  )
}

function AccountMenu() {
  const { profile, signOut } = useSession()
  const [open, setOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [error, setError] = useState('')
  const wrapper = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    function closeOnOutsideClick(event: PointerEvent) {
      if (event.target instanceof Node && !wrapper.current?.contains(event.target)) setOpen(false)
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', closeOnOutsideClick)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [open])

  async function logOut() {
    try {
      await signOut()
    } catch (signOutError) {
      setError(errorMessage(signOutError, 'Could not sign out'))
    }
  }

  return (
    <>
      <span className="topbar-email">{profile.email}</span>
      <div className="account-menu-wrap" ref={wrapper}>
        <button type="button" className="top-avatar" aria-label="Account menu" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((current) => !current)}>{initials(profile.email.slice(0, 1), profile.email.slice(1, 2))}</button>
        {open && <div className="account-dropdown" role="menu" aria-label="Account menu">
          <div className="account-dropdown-heading"><strong>{profile.organizationName ?? 'Care team'}</strong><span>{profile.email}</span></div>
          <button type="button" role="menuitem" onClick={() => { setOpen(false); setSettingsOpen(true) }}><Settings size={16} /> Settings</button>
          <div className="account-dropdown-divider" />
          <button type="button" className="logout-menu-item" role="menuitem" onClick={() => void logOut()}><LogOut size={16} /> Log out</button>
        </div>}
      </div>
      {error && <ErrorNotice message={error} />}
      {settingsOpen && <AccountSettings onClose={() => setSettingsOpen(false)} />}
    </>
  )
}

export function Layout() {
  const { profile } = useSession()
  return (
    <div className="workspace">
      <aside className="sidebar">
        <Brand />
        <div className="workspace-label">WORKSPACE</div>
        <nav className="main-nav" aria-label="Main navigation">
          {NAVIGATION.map(({ to, label, icon: Icon, end }) => <NavLink key={to} to={to} end={end} className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}><Icon size={18} strokeWidth={1.8} /><span>{label}</span></NavLink>)}
        </nav>
        <div className="sidebar-spacer" />
        <div className="sidebar-workspace-note"><span>CareLedger workspace</span><span>Protected patient records</span></div>
        <div className="profile-summary"><span className="profile-avatar"><CircleUserRound size={20} /></span><span className="profile-info"><strong>{profile.email}</strong><small>{profile.organizationName ? `${roleLabel(profile.role)} · ${profile.organizationName}` : roleLabel(profile.role)}</small></span></div>
      </aside>
      <main className="main-panel"><Outlet /></main>
    </div>
  )
}
