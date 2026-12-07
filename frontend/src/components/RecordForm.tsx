import { Plus, Save } from 'lucide-react'
import { useEffect, useId, useState, type FormEvent } from 'react'
import { apiList, apiRequest } from '../api/client'
import { useDepartments } from '../lib/departments'
import { errorMessage, fullName } from '../lib/format'
import { useDebouncedValue } from '../lib/hooks'
import { buildPayload, fieldValue, RECORDS, visibleFields } from '../lib/records'
import { useSession } from '../session/session'
import type { AnyRecord, Doctor, FormField, Patient, RecordType } from '../types'
import { Modal } from './common'

/**
 * Searchable patient chooser backed by GET /patients?search=. Submits the
 * patient's numeric id through a hidden input named after the field.
 */
export function PatientPicker({ name, required, initial, onChange }: { name: string; required?: boolean; initial?: Patient | null; onChange?: (patient: Patient | null) => void }) {
  const [selected, setSelected] = useState<Patient | null>(initial ?? null)
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [results, setResults] = useState<Patient[]>([])
  const debounced = useDebouncedValue(query)
  const listId = useId()

  useEffect(() => {
    if (!open) return
    let cancelled = false
    apiList<Patient>('/patients', { search: debounced, limit: 8, sort: 'name' })
      .then((result) => { if (!cancelled) setResults(result.items) })
      .catch(() => { if (!cancelled) setResults([]) })
    return () => { cancelled = true }
  }, [debounced, open])

  function choose(patient: Patient | null) {
    setSelected(patient)
    setOpen(false)
    setQuery('')
    onChange?.(patient)
  }

  return (
    <div className="picker">
      <input type="hidden" name={name} value={selected ? String(selected.id) : ''} />
      {selected && !open
        ? <div className="picker-selected"><span>{fullName(selected)} · {selected.patientId}</span><button type="button" className="text-button" onClick={() => setOpen(true)}>Change</button>{!required && <button type="button" className="text-button" onClick={() => choose(null)}>Clear</button>}</div>
        : <input
            type="search"
            role="combobox"
            aria-expanded={open}
            aria-controls={listId}
            aria-label="Search patients"
            placeholder="Search by name or MRN"
            value={query}
            required={required && !selected}
            onFocus={() => setOpen(true)}
            onChange={(event) => { setQuery(event.target.value); setOpen(true) }}
          />}
      {open && <ul className="picker-results" id={listId} role="listbox">
        {results.length ? results.map((patient) => <li key={patient.id} role="option" aria-selected={selected?.id === patient.id}><button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => choose(patient)}>{fullName(patient)} <small>{patient.patientId}</small></button></li>) : <li className="picker-empty">No matching patients</li>}
      </ul>}
    </div>
  )
}

export function DoctorSelect({ name, required, initialId }: { name: string; required?: boolean; initialId?: number }) {
  const [doctors, setDoctors] = useState<Doctor[]>([])
  useEffect(() => {
    let cancelled = false
    apiList<Doctor>('/doctors', { limit: 500, sort: 'name' }).then((result) => { if (!cancelled) setDoctors(result.items) }).catch(() => undefined)
    return () => { cancelled = true }
  }, [])
  return (
    <select name={name} required={required} defaultValue={initialId ? String(initialId) : ''} key={doctors.length}>
      <option value="" disabled={required}>Select doctor</option>
      {doctors.map((doctor) => <option value={doctor.id} key={doctor.id}>Dr. {fullName(doctor)}{doctor.specialization ? ` · ${doctor.specialization}` : ''}</option>)}
    </select>
  )
}

/** Department dropdown for the doctor form; the empty option means no department. */
export function DepartmentSelect({ name, initialId }: { name: string; initialId?: number }) {
  const { departments } = useDepartments()
  return (
    <select name={name} defaultValue={initialId ? String(initialId) : ''} key={departments.length}>
      <option value="">No department</option>
      {departments.map((department) => <option value={department.id} key={department.id}>{department.name}</option>)}
    </select>
  )
}

function FieldInput({ field, record, presetPatient }: { field: FormField; record?: AnyRecord; presetPatient?: Patient | null }) {
  const value = fieldValue(record, field.name)
  if (field.type === 'patient') {
    const initial = (record as { patient?: Patient | null } | undefined)?.patient ?? presetPatient ?? null
    return <PatientPicker name={field.name} required={field.required} initial={initial} />
  }
  if (field.type === 'department') {
    return <DepartmentSelect name={field.name} initialId={value ? Number(value) : undefined} />
  }
  if (field.type === 'doctor') {
    return <DoctorSelect name={field.name} required={field.required} initialId={value ? Number(value) : undefined} />
  }
  if (field.options) {
    return <select name={field.name} defaultValue={value}><option value="">Select {field.label.toLowerCase()}</option>{field.options.map((option) => <option key={option}>{option}</option>)}</select>
  }
  if (field.type === 'textarea') {
    return <textarea name={field.name} defaultValue={value} placeholder={field.placeholder} required={field.required} rows={3} />
  }
  return <input name={field.name} type={field.type ?? 'text'} defaultValue={value} placeholder={field.placeholder} required={field.required} />
}

/**
 * Create (no `record`) or edit (`record` given) form for any record type.
 * Clinical fields are left out for roles without clinical access; on edit
 * only changed fields are sent.
 */
export function RecordFormModal({ type, record, presetPatient, onClose, onSaved }: { type: RecordType; record?: AnyRecord; presetPatient?: Patient | null; onClose: () => void; onSaved: (saved: AnyRecord) => void }) {
  const { clinicalAccess } = useSession()
  const config = RECORDS[type]
  const fields = visibleFields(type, clinicalAccess)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const editing = Boolean(record)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const values = Object.fromEntries(Array.from(new FormData(event.currentTarget).entries()).map(([key, value]) => [key, String(value)]))
    const payload = buildPayload(values, fields, record)
    if (editing && Object.keys(payload).length === 0) {
      onClose()
      return
    }
    setSaving(true)
    setError('')
    try {
      const saved = await apiRequest<AnyRecord>(editing ? `/${type}/${record!.id}` : `/${type}`, {
        method: editing ? 'PATCH' : 'POST',
        body: JSON.stringify(payload),
      })
      onSaved(saved)
    } catch (saveError) {
      setError(errorMessage(saveError, 'Could not save record'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal eyebrow={editing ? 'EDIT RECORD' : 'NEW RECORD'} title={`${editing ? 'Edit' : 'Add'} ${config.singular}`} onClose={onClose} wide>
      <form onSubmit={submit}>
        <div className="modal-fields">
          {fields.map((field) => <label className={field.wide ? 'field-wide' : ''} key={field.name}>{field.label}{field.required && <span aria-hidden="true"> *</span>}<FieldInput field={field} record={record} presetPatient={presetPatient} /></label>)}
        </div>
        {!clinicalAccess && <p className="form-hint">Clinical fields are hidden for your role.</p>}
        {error && <p className="form-error" role="alert">{error}</p>}
        <footer className="modal-footer">
          <button className="button button-quiet" type="button" onClick={onClose}>Cancel</button>
          <button className="button button-primary" type="submit" disabled={saving}>{saving ? 'Saving…' : editing ? <><Save size={16} /> Save changes</> : <><Plus size={16} /> Add {config.singular}</>}</button>
        </footer>
      </form>
    </Modal>
  )
}

export function ConfirmDialog({ title, detail, confirmLabel, onConfirm, onClose }: { title: string; detail: string; confirmLabel: string; onConfirm: () => Promise<void>; onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function confirm() {
    setBusy(true)
    setError('')
    try {
      await onConfirm()
    } catch (confirmError) {
      setError(errorMessage(confirmError, 'Something went wrong'))
      setBusy(false)
    }
  }
  return (
    <Modal eyebrow="PLEASE CONFIRM" title={title} onClose={onClose}>
      <div className="settings-content">
        <p className="confirm-detail">{detail}</p>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="modal-footer settings-footer">
          <button className="button button-quiet" type="button" onClick={onClose}>Cancel</button>
          <button className="button button-danger" type="button" disabled={busy} onClick={() => void confirm()}>{busy ? 'Working…' : confirmLabel}</button>
        </div>
      </div>
    </Modal>
  )
}
