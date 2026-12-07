import { CalendarDays, FileText, Stethoscope, Users, type LucideIcon } from 'lucide-react'
import type { AnyRecord, Doctor, FormField, MedicalDocument, Patient, RecordType, Visit } from '../types'
import { dateLabel, fullName, initials } from './format'

export const STAFF_ROLES = ['admin', 'doctor', 'nurse', 'receptionist', 'records', 'intake'] as const

/** How roles are shown to admins. The permission matrix itself lives on the server (auth/roles.ts). */
export const ROLE_LABELS: Record<string, string> = {
  admin: 'Admin',
  doctor: 'Doctor',
  nurse: 'Nurse',
  receptionist: 'Receptionist',
  records: 'Medical records',
  intake: 'Intake only',
  pending: 'No access',
}

export function roleLabel(role: string): string {
  return ROLE_LABELS[role] ?? role
}

/** Hidden from roles without clinical access (the server also redacts and blocks them). */
export const CLINICAL_FIELDS: ReadonlySet<string> = new Set(['allergies', 'chronicConditions', 'diagnosis', 'notes', 'followUpPlan', 'summary', 'extractedText'])

/**
 * Field types whose values are record IDs and must be sent as numbers. Decided by
 * type, not name: on the patient form `patientId` is the text MRN.
 */
const ID_FIELD_TYPES: ReadonlySet<string> = new Set(['patient', 'doctor', 'department'])

export function hasAccess(profile: { role?: string; organizationId?: number | null }): boolean {
  return Boolean(profile.organizationId) && STAFF_ROLES.includes(profile.role as (typeof STAFF_ROLES)[number])
}

export type RecordConfig = {
  type: RecordType
  singular: string
  plural: string
  icon: LucideIcon
  fields: FormField[]
  /** Column headers for the list table. */
  columns: [string, string]
  row: (record: AnyRecord, clinicalAccess: boolean) => { title: string; subtitle: string; meta: string; date?: string | null; badge: string }
}

export const RECORDS: Record<RecordType, RecordConfig> = {
  patients: {
    type: 'patients',
    singular: 'patient',
    plural: 'Patients',
    icon: Users,
    columns: ['Patient', 'MRN'],
    fields: [
      { name: 'firstName', label: 'First name', required: true },
      { name: 'lastName', label: 'Last name', required: true },
      { name: 'patientId', label: 'Patient ID (MRN)', required: true, placeholder: 'e.g. PT-1048' },
      { name: 'dateOfBirth', label: 'Date of birth', type: 'date' },
      { name: 'gender', label: 'Gender', options: ['Female', 'Male', 'Non-binary', 'Prefer not to say'] },
      { name: 'email', label: 'Email', type: 'email' },
      { name: 'phone', label: 'Phone', type: 'tel' },
      { name: 'allergies', label: 'Allergies', placeholder: 'None recorded', type: 'textarea', wide: true },
      { name: 'chronicConditions', label: 'Chronic conditions', type: 'textarea', wide: true },
    ],
    row: (record) => {
      const item = record as Patient
      return { title: fullName(item), subtitle: item.email || item.phone || 'Patient', meta: item.patientId, date: item.createdAt, badge: initials(item.firstName, item.lastName) }
    },
  },
  visits: {
    type: 'visits',
    singular: 'visit',
    plural: 'Visits',
    icon: CalendarDays,
    columns: ['Visit', 'Patient'],
    fields: [
      { name: 'visitDate', label: 'Visit date', type: 'date', required: true },
      { name: 'patientId', label: 'Patient', type: 'patient', required: true },
      { name: 'doctorId', label: 'Doctor', type: 'doctor', required: true },
      { name: 'reasonForVisit', label: 'Reason for visit', required: true, wide: true },
      { name: 'diagnosis', label: 'Diagnosis', type: 'textarea', wide: true },
      { name: 'notes', label: 'Notes', type: 'textarea', wide: true },
      { name: 'followUpPlan', label: 'Follow-up plan', type: 'textarea', wide: true },
    ],
    row: (record, clinicalAccess) => {
      const item = record as Visit
      return {
        title: item.reasonForVisit || 'Patient visit',
        subtitle: clinicalAccess ? item.diagnosis || 'Diagnosis not recorded' : 'Clinical details restricted',
        meta: item.patient ? fullName(item.patient) : `Patient #${item.patientId}`,
        date: item.visitDate,
        badge: 'VIS',
      }
    },
  },
  documents: {
    type: 'documents',
    singular: 'document',
    plural: 'Documents',
    icon: FileText,
    columns: ['Document', 'Patient'],
    fields: [
      { name: 'title', label: 'Document title', required: true },
      { name: 'type', label: 'Document type', required: true, placeholder: 'Lab result, imaging, prescription…' },
      { name: 'patientId', label: 'Patient', type: 'patient' },
      { name: 'documentDate', label: 'Document date', type: 'date' },
      { name: 'doctorName', label: 'Clinician' },
      { name: 'hospitalName', label: 'Facility' },
      { name: 'summary', label: 'Summary', type: 'textarea', wide: true },
    ],
    row: (record) => {
      const item = record as MedicalDocument
      return {
        title: item.title,
        subtitle: `${item.type} · ${item.doctorName || 'Clinician not listed'}`,
        meta: item.patient ? fullName(item.patient) : item.patientId ? `Patient #${item.patientId}` : 'Needs patient match',
        date: item.documentDate ?? item.createdAt,
        badge: 'DOC',
      }
    },
  },
  doctors: {
    type: 'doctors',
    singular: 'doctor',
    plural: 'Doctors',
    icon: Stethoscope,
    columns: ['Provider', 'Provider ID'],
    fields: [
      { name: 'firstName', label: 'First name', required: true },
      { name: 'lastName', label: 'Last name', required: true },
      { name: 'doctorCode', label: 'Provider ID', required: true },
      { name: 'departmentId', label: 'Department', type: 'department' },
      { name: 'specialization', label: 'Sub-specialty', placeholder: 'e.g. Interventional cardiology' },
      { name: 'email', label: 'Email', type: 'email' },
      { name: 'phone', label: 'Phone', type: 'tel' },
      { name: 'hospitalName', label: 'Facility' },
    ],
    row: (record) => {
      const item = record as Doctor
      return { title: `Dr. ${fullName(item)}`, subtitle: item.department?.name || item.specialization || 'Care team', meta: item.doctorCode, date: item.createdAt, badge: initials(item.firstName, item.lastName) }
    },
  },
}

export function isRecordType(value: string | undefined): value is RecordType {
  return value === 'patients' || value === 'visits' || value === 'documents' || value === 'doctors'
}

/** Form fields the current user may see and edit. */
export function visibleFields(type: RecordType, clinicalAccess: boolean): FormField[] {
  return RECORDS[type].fields.filter((field) => clinicalAccess || !CLINICAL_FIELDS.has(field.name))
}

/** The record's current value for a form field, as the string an input shows. */
export function fieldValue(record: AnyRecord | undefined, name: string): string {
  if (!record) return ''
  const value = (record as Record<string, unknown>)[name]
  if (value === null || value === undefined) return ''
  return String(value)
}

/**
 * Builds the JSON body for create or update from form values.
 * - create: empty values are left out.
 * - update: only changed fields are sent; clearing a field sends null.
 */
export function buildPayload(values: Record<string, string>, fields: FormField[], original?: AnyRecord): Record<string, unknown> {
  const payload: Record<string, unknown> = {}
  for (const field of fields) {
    const raw = (values[field.name] ?? '').trim()
    const value: unknown = raw === '' ? null : field.type && ID_FIELD_TYPES.has(field.type) ? Number(raw) : raw
    if (!original) {
      if (value !== null) payload[field.name] = value
      continue
    }
    if (raw !== fieldValue(original, field.name)) payload[field.name] = value
  }
  return payload
}

export { dateLabel }
