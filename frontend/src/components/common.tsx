import { HeartPulse, ShieldCheck, X, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

export function EmptyState({ icon: Icon, title, detail }: { icon: LucideIcon; title: string; detail: string }) {
  return <div className="empty-state"><span className="empty-icon"><Icon size={21} /></span><strong>{title}</strong><p>{detail}</p></div>
}

export function ErrorNotice({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return <div className="notice-error" role="alert"><span>{message}</span>{onRetry && <button type="button" onClick={onRetry}>Retry</button>}</div>
}

export function Brand({ light = false }: { light?: boolean }) {
  return <a className={`brand ${light ? 'brand-light' : ''}`} href="/"><span className="brand-mark"><HeartPulse size={21} /></span><span>care<span className="brand-accent">ledger</span></span></a>
}

/** The two-column screen used by sign-in, recovery and confirmation pages. */
export function AuthLayout({ eyebrow, headline, lede, step, children }: { eyebrow: string; headline: ReactNode; lede: string; step: string; children: ReactNode }) {
  return (
    <main className="auth-screen">
      <section className="auth-intro">
        <Brand light />
        <div className="intro-copy"><span className="eyebrow"><ShieldCheck size={14} /> {eyebrow}</span><h1>{headline}</h1><p>{lede}</p></div>
        <div className="intro-foot"><span>Clinical records workspace</span><span>{step}</span></div>
      </section>
      <section className="auth-panel">
        <div className="auth-mobile-brand"><span className="brand-mark"><HeartPulse size={20} /></span> careledger</div>
        <div className="auth-form-wrap">{children}</div>
        <p className="privacy-note"><ShieldCheck size={15} /> Your records stay within your workspace.</p>
      </section>
    </main>
  )
}

export function Modal({ eyebrow, title, onClose, children, wide = false }: { eyebrow: string; title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }} onKeyDown={(event) => { if (event.key === 'Escape') onClose() }}>
      <section className={`modal ${wide ? '' : 'settings-modal'}`} role="dialog" aria-modal="true" aria-labelledby="modal-title">
        <header className="modal-header"><div><span className="eyebrow">{eyebrow}</span><h2 id="modal-title">{title}</h2></div><button type="button" className="icon-button" onClick={onClose} aria-label="Close"><X size={19} /></button></header>
        {children}
      </section>
    </div>
  )
}
