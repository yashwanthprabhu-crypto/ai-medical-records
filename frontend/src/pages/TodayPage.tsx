import { Activity, ArrowUpRight, CalendarDays } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { apiList } from '../api/client'
import { ErrorNotice } from '../components/common'
import { Topbar } from '../components/Layout'
import { RecordFormModal } from '../components/RecordForm'
import { dateKey, errorMessage, fullName, timeLabel } from '../lib/format'
import { useSession } from '../session/session'
import type { Doctor, MedicalDocument, Patient, Visit } from '../types'

type Activity = { id: string; to: string; title: string; detail: string; createdAt?: string; kind: string }

type TodayData = {
  todayVisits: Visit[]
  documentCount: number
  doctorCount: number
  recentDocuments: MedicalDocument[]
  activity: Activity[]
}

/** Loads only what the dashboard shows, using server-side filters and limits. */
async function loadToday(day: string): Promise<TodayData> {
  const [todayVisits, documents, doctors, patients, recentVisits] = await Promise.all([
    apiList<Visit>('/visits', { date: day, limit: 200, sort: 'oldest' }),
    apiList<MedicalDocument>('/documents', { limit: 6 }),
    apiList<Doctor>('/doctors', { limit: 1 }),
    apiList<Patient>('/patients', { limit: 6 }),
    apiList<Visit>('/visits', { limit: 6 }),
  ])
  const activity: Activity[] = [
    ...patients.items.map((patient) => ({ id: `p${patient.id}`, to: `/patients/${patient.id}`, title: fullName(patient), detail: `Patient record · ${patient.patientId}`, createdAt: patient.createdAt, kind: 'Patient record' })),
    ...recentVisits.items.map((visit) => ({ id: `v${visit.id}`, to: `/visits/${visit.id}`, title: visit.reasonForVisit || 'Visit record', detail: `${visit.patient ? fullName(visit.patient) : `Patient #${visit.patientId}`} · ${visit.doctor ? `Dr. ${fullName(visit.doctor)}` : 'Care team'}`, createdAt: visit.createdAt, kind: 'Visit record' })),
    ...documents.items.map((document) => ({ id: `d${document.id}`, to: `/documents/${document.id}`, title: document.title, detail: `${document.type} · ${document.patient ? fullName(document.patient) : 'Needs patient match'}`, createdAt: document.createdAt, kind: 'Document record' })),
  ].sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? '')).slice(0, 6)
  return { todayVisits: todayVisits.items, documentCount: documents.total, doctorCount: doctors.total, recentDocuments: documents.items, activity }
}

export function TodayPage() {
  const { can } = useSession()
  const navigate = useNavigate()
  const [currentDate, setCurrentDate] = useState(() => new Date())
  const [data, setData] = useState<TodayData | null>(null)
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  const [addingVisit, setAddingVisit] = useState(false)
  const today = dateKey(currentDate)

  useEffect(() => {
    const now = new Date()
    const nextMidnight = new Date(now)
    nextMidnight.setHours(24, 0, 0, 0)
    const timer = window.setTimeout(() => setCurrentDate(new Date()), nextMidnight.getTime() - now.getTime())
    return () => window.clearTimeout(timer)
  }, [currentDate])

  useEffect(() => {
    let cancelled = false
    loadToday(today)
      .then((result) => { if (cancelled) return; setData(result); setError('') })
      .catch((loadError: unknown) => { if (!cancelled) setError(errorMessage(loadError, 'Could not load today')) })
    return () => { cancelled = true }
  }, [today, version])

  const loading = !data && !error
  const uniquePatients = new Set(data?.todayVisits.map((visit) => visit.patientId)).size

  return (
    <>
      <Topbar context="CareLedger · Patient records" />
      <div className="page-content">
        <section className="today-heading"><div><span className="eyebrow">CARELEDGER</span><h1>Today</h1></div><div className="today-date"><span>{new Intl.DateTimeFormat('en', { weekday: 'long', day: 'numeric', month: 'short' }).format(currentDate)}</span><span>Care team workspace</span></div></section>
        {error && <ErrorNotice message={error} onRetry={() => { setError(''); setVersion((current) => current + 1) }} />}
        <section className="today-stat-grid">
          <article className="today-stat-card"><strong>{data ? uniquePatients : '–'}</strong><span>Patients today</span></article>
          <article className="today-stat-card"><strong>{data ? data.todayVisits.length : '–'}</strong><span>Visits today</span></article>
          <article className="today-stat-card"><strong>{data ? data.documentCount : '–'}</strong><span>Documents on file</span></article>
          <article className="today-stat-card"><strong>{data ? data.doctorCount : '–'}</strong><span>Care team</span></article>
        </section>
        <section className="today-queue-section">
          <div className="today-section-heading"><h2>Patient queue</h2><Link className="text-button" to="/visits">All visits <ArrowUpRight size={14} /></Link></div>
          <div className="today-table-wrap">
            {loading ? <div className="empty-inline">Loading today’s visits…</div> : data?.todayVisits.length
              ? <table className="today-table"><thead><tr><th>Patient</th><th>Reason for visit</th><th>Doctor</th><th>Visit date</th></tr></thead><tbody>{data.todayVisits.map((visit) => <tr key={visit.id} onClick={() => navigate(`/visits/${visit.id}`)}><td><strong>{visit.patient ? fullName(visit.patient) : `Patient #${visit.patientId}`}</strong><small>{visit.patient?.patientId ?? `Patient record #${visit.patientId}`}</small></td><td>{visit.reasonForVisit || 'Visit record'}</td><td>{visit.doctor ? `Dr. ${fullName(visit.doctor)}` : 'Not specified'}</td><td><span className="today-date-pill">Today</span></td></tr>)}</tbody></table>
              : <div className="today-empty"><CalendarDays size={18} /><span>No visits recorded for today.</span>{can('visit:write') && <button type="button" className="text-button" onClick={() => setAddingVisit(true)}>Add a visit <ArrowUpRight size={14} /></button>}</div>}
          </div>
        </section>
        <div className="today-lower-grid">
          <section className="today-list-panel"><div className="today-section-heading"><h2>Recent documents</h2><Link className="text-button" to="/documents">View all <ArrowUpRight size={14} /></Link></div><div className="today-record-list">{loading ? <div className="empty-inline">Loading documents…</div> : data?.recentDocuments.length ? data.recentDocuments.map((document) => <Link className="today-record-row" to={`/documents/${document.id}`} key={document.id}><span className="today-record-copy"><strong>{document.title}</strong><small>{document.type} · {document.patient ? fullName(document.patient) : 'Needs patient match'}</small>{document.doctorName && <small>By {document.doctorName}</small>}</span><time>{timeLabel(document.createdAt)}</time></Link>) : <div className="today-empty">No documents on file.</div>}</div></section>
          <section className="today-list-panel"><div className="today-section-heading"><h2>Recent changes</h2><Activity size={15} className="heading-icon" /></div><div className="today-record-list">{loading ? <div className="empty-inline">Loading activity…</div> : data?.activity.length ? data.activity.map((item) => <Link className="today-record-row" to={item.to} key={item.id}><span className="today-record-copy"><strong>{item.title}</strong><small>{item.detail}</small><small>{item.kind}</small></span><time>{timeLabel(item.createdAt)}</time></Link>) : <div className="today-empty">New patient, visit, and document records will appear here.</div>}</div></section>
        </div>
      </div>
      {addingVisit && <RecordFormModal type="visits" onClose={() => setAddingVisit(false)} onSaved={(saved) => navigate(`/visits/${saved.id}`)} />}
    </>
  )
}
