import { useState, type FormEvent } from 'react'
import { apiRequest } from '../api/client'
import { useDepartments } from '../lib/departments'
import { errorMessage } from '../lib/format'
import type { DepartmentSummary } from '../types'

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

/** Admin section in Settings: add, rename and delete the organization's departments. */
export function DepartmentAdmin() {
  const { departments, update: setDepartments } = useDepartments()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [renaming, setRenaming] = useState<number | null>(null)
  const [confirming, setConfirming] = useState<number | null>(null)

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const name = String(new FormData(form).get('name') ?? '').trim()
    if (!name) return
    setBusy(true)
    setError('')
    try {
      const created = await apiRequest<{ id: number; name: string }>('/departments', { method: 'POST', body: JSON.stringify({ name }) })
      setDepartments((current) => [...current, { ...created, doctorCount: 0, patientCount: 0 }].sort((a, b) => a.name.localeCompare(b.name)))
      form.reset()
    } catch (addError) {
      setError(errorMessage(addError, 'Could not add department'))
    } finally {
      setBusy(false)
    }
  }

  async function rename(event: FormEvent<HTMLFormElement>, department: DepartmentSummary) {
    event.preventDefault()
    const name = String(new FormData(event.currentTarget).get('name') ?? '').trim()
    if (!name) return
    setError('')
    try {
      const updated = await apiRequest<{ id: number; name: string }>(`/departments/${department.id}`, { method: 'PATCH', body: JSON.stringify({ name }) })
      setDepartments((current) => current.map((entry) => entry.id === department.id ? { ...entry, name: updated.name } : entry))
      setRenaming(null)
    } catch (renameError) {
      setError(errorMessage(renameError, 'Could not rename department'))
    }
  }

  async function remove(department: DepartmentSummary) {
    setError('')
    setConfirming(null)
    try {
      await apiRequest(`/departments/${department.id}`, { method: 'DELETE' })
      setDepartments((current) => current.filter((entry) => entry.id !== department.id))
    } catch (deleteError) {
      setError(errorMessage(deleteError, 'Could not delete department'))
    }
  }

  return <div className="team-admin settings-section">
    <h3>Departments</h3>
    <form className="team-invite" onSubmit={add}>
      <input name="name" placeholder="e.g. Cardiology" maxLength={100} required aria-label="New department name" />
      <button className="button button-primary" type="submit" disabled={busy}>{busy ? 'Adding…' : 'Add department'}</button>
    </form>
    {error && <p className="form-error" role="alert">{error}</p>}
    <ul className="team-list">
      {departments.map((department) => <li key={department.id}>
        {renaming === department.id
          ? <form className="team-invite" onSubmit={(event) => void rename(event, department)}>
              <input name="name" defaultValue={department.name} maxLength={100} required aria-label={`Name for ${department.name}`} autoFocus />
              <button className="button button-primary" type="submit">Save</button>
              <button className="button button-quiet" type="button" onClick={() => setRenaming(null)}>Cancel</button>
            </form>
          : <>
              <span>{department.name} <small className="muted">{plural(department.doctorCount, 'doctor')} · {plural(department.patientCount, 'patient')}</small></span>
              <span>
                {confirming === department.id
                  ? <>
                      <button className="button button-danger" type="button" onClick={() => void remove(department)}>Confirm delete</button>
                      <button className="button button-quiet" type="button" onClick={() => setConfirming(null)}>Cancel</button>
                    </>
                  : <>
                      <button className="text-button" type="button" aria-label={`Rename ${department.name}`} onClick={() => setRenaming(department.id)}>Rename</button>
                      <button className="text-button" type="button" aria-label={`Delete ${department.name}`} onClick={() => setConfirming(department.id)}>Delete</button>
                    </>}
              </span>
            </>}
      </li>)}
    </ul>
  </div>
}
