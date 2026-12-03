import { FileText, Filter, Inbox, Upload } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { apiList, apiRequest, downloadUrl } from '../api/client'
import { ErrorNotice } from '../components/common'
import { Topbar } from '../components/Layout'
import { PatientPicker } from '../components/RecordForm'
import { SearchBox } from '../components/SearchBox'
import { errorMessage, timeLabel } from '../lib/format'
import { useDebouncedValue, usePagedList } from '../lib/hooks'
import { useSession } from '../session/session'
import type { IntakeStatus, MedicalDocument, Patient } from '../types'

type StatusFilter = 'all' | IntakeStatus
const FILTERS: [StatusFilter, string][] = [['all', 'All'], ['needs_review', 'Needs review'], ['patient_match', 'Needs patient match'], ['saved', 'Saved']]
const MAX_FILES = 10

export function IntakePage() {
  const { profile, can } = useSession()
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<StatusFilter>('all')
  const [sort, setSort] = useState<'newest' | 'oldest'>('newest')
  const [counts, setCounts] = useState<Record<StatusFilter, number | null>>({ all: null, needs_review: null, patient_match: null, saved: null })
  const [uploading, setUploading] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  const fileInput = useRef<HTMLInputElement>(null)
  const debouncedSearch = useDebouncedValue(search.trim())
  const list = usePagedList<MedicalDocument>('/documents', { search: debouncedSearch, sort, status: filter === 'all' ? undefined : filter })
  const canUpload = can('document:upload')
  const canEdit = can('document:write')

  useEffect(() => {
    let cancelled = false
    Promise.all(FILTERS.map(([status]) => apiList('/documents', { limit: 1, status: status === 'all' ? undefined : status })))
      .then((results) => {
        if (cancelled) return
        setCounts(Object.fromEntries(FILTERS.map(([status], index) => [status, results[index].total])) as Record<StatusFilter, number>)
      })
      .catch(() => undefined)
    return () => { cancelled = true }
  }, [version])

  function refresh() {
    setVersion((current) => current + 1)
    list.reload()
  }

  async function upload(files: File[]) {
    if (!files.length) return
    setError('')
    if (files.length > MAX_FILES) {
      setError(`Upload a maximum of ${MAX_FILES} documents at a time.`)
    } else {
      setUploading(true)
      const body = new FormData()
      files.forEach((file) => body.append('files', file))
      try {
        await apiRequest('/documents/intake', { method: 'POST', body })
        refresh()
      } catch (uploadError) {
        setError(errorMessage(uploadError, 'Could not upload documents'))
      } finally {
        setUploading(false)
      }
    }
    if (fileInput.current) fileInput.current.value = ''
  }

  async function update(id: number, patch: { patientId?: number | null; status?: IntakeStatus }) {
    setError('')
    try {
      await apiRequest(`/documents/${id}`, { method: 'PATCH', body: JSON.stringify(patch) })
      refresh()
    } catch (updateError) {
      setError(errorMessage(updateError, 'Could not update document'))
    }
  }

  return (
    <>
      <Topbar
        context={<SearchBox className="intake-global-search" value={search} onChange={setSearch} placeholder="Search documents, patients…" label="Search intake documents" />}
        actions={canUpload && <>
          <input ref={fileInput} className="visually-hidden" type="file" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" multiple onChange={(event) => void upload(Array.from(event.currentTarget.files ?? []))} aria-label="Choose documents to upload" />
          <button className="button button-primary intake-upload-button" type="button" disabled={uploading} onClick={() => fileInput.current?.click()}><Upload size={14} /> {uploading ? 'Uploading…' : 'Upload documents'}</button>
        </>}
      />
      <div className="page-content">
        <section className="intake-page-heading"><div><span className="eyebrow">STEP 1 · INFORMATION ARRIVES</span><h1>Intake inbox</h1><p>Receive and review documents before saving them to a patient record.</p></div></section>
        {(error || list.error) && <ErrorNotice message={error || list.error} onRetry={error ? undefined : list.reload} />}
        {canUpload && <div className={`intake-dropzone ${dragging ? 'dragging' : ''} ${uploading ? 'uploading' : ''}`} role="button" tabIndex={0} aria-label="Choose or drop documents to upload" onClick={() => fileInput.current?.click()} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); fileInput.current?.click() } }} onDragOver={(event) => { event.preventDefault(); setDragging(true) }} onDragLeave={() => setDragging(false)} onDrop={(event) => { event.preventDefault(); setDragging(false); void upload(Array.from(event.dataTransfer.files)) }}>
          <strong>{uploading ? 'Uploading documents…' : 'Drop PDFs or images here'}</strong>
          <span>or click to choose files · PDF, JPG, PNG · up to 15 MB each, {MAX_FILES} at a time</span>
        </div>}
        <div className="intake-toolbar">
          <div className="intake-filters" role="group" aria-label="Filter intake documents">
            {FILTERS.map(([status, label]) => <button key={status} type="button" className={`intake-filter-chip ${filter === status ? 'active' : ''}`} aria-pressed={filter === status} onClick={() => setFilter(status)}>{label} <span>{counts[status] ?? '…'}</span></button>)}
          </div>
          <label className="intake-source-label"><Filter size={12} /><span>Sort</span><select aria-label="Sort intake documents" value={sort} onChange={(event) => setSort(event.currentTarget.value as 'newest' | 'oldest')}><option value="newest">Latest received</option><option value="oldest">Oldest received</option></select></label>
        </div>
        <section className="intake-table-panel">
          {list.loading ? <div className="empty-inline">Loading intake inbox…</div> : list.items.length ? <div className="intake-table-scroll"><table className="intake-table"><thead><tr><th>Document</th><th>Patient</th><th>Status</th><th>Assignee</th><th>Received</th><th>Action</th></tr></thead><tbody>
            {list.items.map((document) => {
              const status = document.status ?? 'saved'
              return <tr key={document.id}>
                <td><div className="intake-document-cell"><span className="intake-file-icon"><FileText size={14} /></span><span><Link to={`/documents/${document.id}`} className="intake-document-link">{document.title}</Link><small>{document.type}{document.mimeType ? ` · ${document.mimeType}` : ''}{document.scanStatus === 'not_scanned' ? ' · not malware-scanned' : ''}{document.fileUrl && <> · <a href={downloadUrl(document.id)}>file</a></>}</small></span></div></td>
                <td>{status === 'saved' || !canEdit
                  ? <span>{document.patient ? `${document.patient.firstName} ${document.patient.lastName}` : 'Not matched'}</span>
                  : <PatientPicker key={`${document.id}-${document.patientId ?? 'none'}`} name={`patient-${document.id}`} initial={document.patient ?? null} onChange={(patient: Patient | null) => void update(document.id, { patientId: patient?.id ?? null, status: patient ? 'needs_review' : 'patient_match' })} />}</td>
                <td><span className={`intake-status intake-status-${status}`}>{status === 'patient_match' ? 'Needs match' : status === 'needs_review' ? 'Needs review' : 'Saved to record'}</span></td>
                <td>{document.assignee === profile.email ? 'You' : document.assignee || 'Unassigned'}</td>
                <td>{timeLabel(document.createdAt)}</td>
                <td>{status === 'saved' ? <span className="intake-done-label">Done</span> : canEdit && <button className="intake-save-button" type="button" disabled={!document.patientId} onClick={() => void update(document.id, { status: 'saved' })}>Save</button>}</td>
              </tr>
            })}
          </tbody></table></div> : <div className="intake-empty"><Inbox size={20} /><strong>{debouncedSearch || filter !== 'all' ? 'No matching documents' : 'Your intake inbox is empty'}</strong><span>{debouncedSearch || filter !== 'all' ? 'Try another search or filter.' : 'Upload a PDF or image to start reviewing documents.'}</span></div>}
          {list.hasMore && !list.loading && <div className="load-more"><button type="button" className="button button-quiet" disabled={list.loadingMore} onClick={list.loadMore}>{list.loadingMore ? 'Loading…' : `Load more (${list.total - list.items.length} left)`}</button></div>}
        </section>
      </div>
    </>
  )
}
