import { ArrowLeft, Download, Pencil, Plus, Trash2 } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router'
import { ApiError, apiRequest, downloadUrl } from '../api/client'
import { ErrorNotice } from '../components/common'
import { Topbar } from '../components/Layout'
import { ConfirmDialog, RecordFormModal } from '../components/RecordForm'
import { dateLabel, errorMessage, fileSizeLabel, fullName } from '../lib/format'
import { isRecordType, RECORDS, visibleFields } from '../lib/records'
import { useSession } from '../session/session'
import type { AnyRecord, Doctor, MedicalDocument, Patient, RecordType, Visit } from '../types'

const STATUS_LABELS: Record<string, string> = { patient_match: 'Needs patient match', needs_review: 'Needs review', saved: 'Saved to record' }

export function RecordDetailPage() {
  const { type, id } = useParams()
  const numericId = Number(id)
  if (!isRecordType(type) || !Number.isInteger(numericId) || numericId <= 0) return <Navigate to="/" replace />
  return <RecordDetail key={`${type}-${numericId}`} type={type} id={numericId} />
}

function RecordDetail({ type, id }: { type: RecordType; id: number }) {
  const config = RECORDS[type]
  const { can, clinicalAccess } = useSession()
  const navigate = useNavigate()
  const [record, setRecord] = useState<AnyRecord | null>(null)
  const [error, setError] = useState('')
  const [notFound, setNotFound] = useState(false)
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [version, setVersion] = useState(0)

  useEffect(() => {
    let cancelled = false
    apiRequest<AnyRecord>(`/${type}/${id}`)
      .then((result) => { if (cancelled) return; setRecord(result); setError('') })
      .catch((loadError: unknown) => {
        if (cancelled) return
        if (loadError instanceof ApiError && loadError.status === 404) setNotFound(true)
        else setError(errorMessage(loadError, 'Could not load record'))
      })
    return () => { cancelled = true }
  }, [type, id, version])

  const title = record ? config.row(record, clinicalAccess).title : `${config.singular} #${id}`
  const deleteDetail = type === 'patients'
    ? 'This permanently deletes the patient and all of their visits. Their documents are kept but unlinked.'
    : type === 'documents'
      ? 'This permanently deletes the document and its stored file.'
      : type === 'doctors'
        ? 'This permanently deletes the doctor. Doctors with recorded visits cannot be deleted.'
        : 'This permanently deletes the visit. Linked documents are kept but unlinked.'

  return (
    <>
      <Topbar context={<div className="breadcrumb"><Link to={`/${type}`}>{config.plural}</Link><span className="breadcrumb-slash">/</span><strong>{title}</strong></div>} />
      <div className="page-content">
        <Link className="back-link" to={`/${type}`}><ArrowLeft size={14} /> All {config.plural.toLowerCase()}</Link>
        {notFound && <ErrorNotice message={`This ${config.singular} does not exist or you do not have access to it.`} />}
        {error && <ErrorNotice message={error} onRetry={() => { setError(''); setVersion((current) => current + 1) }} />}
        {!record && !notFound && !error && <div className="empty-inline large">Loading…</div>}
        {record && <>
          <section className="list-heading detail-heading">
            <div><span className="eyebrow">{config.singular.toUpperCase()}</span><h1>{title}</h1><p>{config.row(record, clinicalAccess).subtitle}</p></div>
            <div className="detail-actions">
              {can(`${config.singular}:write`) && <button type="button" className="button button-quiet" onClick={() => setEditing(true)}><Pencil size={15} /> Edit</button>}
              {can(`${config.singular}:delete`) && <button type="button" className="button button-danger-quiet" onClick={() => setDeleting(true)}><Trash2 size={15} /> Delete</button>}
            </div>
          </section>
          <section className="panel detail-panel">
            <dl className="detail-grid">
              {visibleFields(type, clinicalAccess).map((field) => <div key={field.name} className={field.wide ? 'detail-wide' : ''}><dt>{field.label}</dt><dd>{renderValue(record, field.name, field.type)}</dd></div>)}
              {type === 'documents' && <DocumentFacts document={record as MedicalDocument} />}
            </dl>
            {!clinicalAccess && type !== 'doctors' && <p className="form-hint detail-hint">Clinical fields are hidden for your role.</p>}
          </section>
          {type === 'patients' && <PatientRelated patient={record as Patient} />}
          {type === 'visits' && <RelatedDocuments documents={(record as Visit).documents ?? []} />}
          {type === 'doctors' && <DoctorVisits doctor={record as Doctor} />}
        </>}
      </div>
      {editing && record && <RecordFormModal type={type} record={record} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); setVersion((current) => current + 1) }} />}
      {deleting && <ConfirmDialog title={`Delete this ${config.singular}?`} detail={deleteDetail} confirmLabel="Delete" onClose={() => setDeleting(false)} onConfirm={async () => { await apiRequest(`/${type}/${id}`, { method: 'DELETE' }); navigate(`/${type}`) }} />}
    </>
  )
}

function renderValue(record: AnyRecord, name: string, kind?: string): ReactNode {
  if (name === 'patientId' && kind === 'patient') {
    const item = record as Visit | MedicalDocument
    if (!item.patientId) return 'Not matched yet'
    return <Link to={`/patients/${item.patientId}`}>{item.patient ? `${fullName(item.patient)} · ${item.patient.patientId}` : `Patient #${item.patientId}`}</Link>
  }
  if (name === 'doctorId') {
    const visit = record as Visit
    return <Link to={`/doctors/${visit.doctorId}`}>{visit.doctor ? `Dr. ${fullName(visit.doctor)}` : `Doctor #${visit.doctorId}`}</Link>
  }
  if (kind === 'department') {
    const department = (record as Doctor).department
    return department ? department.name : <span className="muted">No department</span>
  }
  const value = (record as Record<string, unknown>)[name]
  if (value === null || value === undefined || value === '') return <span className="muted">Not recorded</span>
  if (kind === 'date') return dateLabel(String(value))
  return String(value)
}

function DocumentFacts({ document }: { document: MedicalDocument }) {
  return <>
    <div><dt>Status</dt><dd>{STATUS_LABELS[document.status ?? 'saved']}</dd></div>
    <div><dt>Visit</dt><dd>{document.visitId ? <Link to={`/visits/${document.visitId}`}>Visit #{document.visitId}</Link> : <span className="muted">Not linked</span>}</dd></div>
    <div><dt>File</dt><dd>{document.fileUrl ? <a href={downloadUrl(document.id)}><Download size={13} /> Download {document.mimeType ?? ''} {fileSizeLabel(document.fileSizeBytes)}</a> : <span className="muted">No file attached</span>}{document.fileUrl && document.scanStatus === 'not_scanned' && <small className="muted"> · not malware-scanned</small>}</dd></div>
    <div><dt>Received</dt><dd>{dateLabel(document.createdAt)}</dd></div>
  </>
}

function PatientRelated({ patient }: { patient: Patient }) {
  const { can, clinicalAccess } = useSession()
  const navigate = useNavigate()
  const [addingVisit, setAddingVisit] = useState(false)
  const visits = [...(patient.visits ?? [])].sort((a, b) => b.visitDate.localeCompare(a.visitDate))
  return <>
    <section className="panel detail-panel">
      <div className="detail-section-heading"><h2>Visits <span className="muted">({visits.length})</span></h2>{can('visit:write') && <button type="button" className="text-button" onClick={() => setAddingVisit(true)}><Plus size={14} /> Add visit</button>}</div>
      {visits.length ? <ul className="related-list">{visits.map((visit) => <li key={visit.id}><Link to={`/visits/${visit.id}`}><strong>{visit.reasonForVisit || 'Visit'}</strong><small>{dateLabel(visit.visitDate)}{clinicalAccess && visit.diagnosis ? ` · ${visit.diagnosis}` : ''}</small></Link></li>)}</ul> : <p className="empty-inline">No visits recorded.</p>}
    </section>
    <RelatedDocuments documents={patient.documents ?? []} />
    {addingVisit && <RecordFormModal type="visits" presetPatient={patient} onClose={() => setAddingVisit(false)} onSaved={(saved) => navigate(`/visits/${saved.id}`)} />}
  </>
}

function RelatedDocuments({ documents }: { documents: MedicalDocument[] }) {
  return <section className="panel detail-panel">
    <div className="detail-section-heading"><h2>Documents <span className="muted">({documents.length})</span></h2></div>
    {documents.length ? <ul className="related-list">{documents.map((document) => <li key={document.id}><Link to={`/documents/${document.id}`}><strong>{document.title}</strong><small>{document.type}{document.documentDate ? ` · ${dateLabel(document.documentDate)}` : ''}</small></Link>{document.fileUrl && <a className="text-button" href={downloadUrl(document.id)}><Download size={13} /> File</a>}</li>)}</ul> : <p className="empty-inline">No documents linked.</p>}
  </section>
}

function DoctorVisits({ doctor }: { doctor: Doctor }) {
  const visits = [...(doctor.visits ?? [])].sort((a, b) => b.visitDate.localeCompare(a.visitDate))
  return <section className="panel detail-panel">
    <div className="detail-section-heading"><h2>Visits <span className="muted">({visits.length})</span></h2></div>
    {visits.length ? <ul className="related-list">{visits.map((visit) => <li key={visit.id}><Link to={`/visits/${visit.id}`}><strong>{visit.reasonForVisit || 'Visit'}</strong><small>{dateLabel(visit.visitDate)} · Patient #{visit.patientId}</small></Link></li>)}</ul> : <p className="empty-inline">No visits recorded.</p>}
  </section>
}
