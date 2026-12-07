export type RecordType = 'patients' | 'visits' | 'documents' | 'doctors'
export type IntakeStatus = 'patient_match' | 'needs_review' | 'saved'
export type ListSort = 'newest' | 'oldest' | 'name'

export type RecordBase = { id: number }

export type Patient = RecordBase & {
  firstName: string
  lastName: string
  patientId: string
  email?: string | null
  phone?: string | null
  dateOfBirth?: string | null
  gender?: string | null
  allergies?: string | null
  chronicConditions?: string | null
  createdAt?: string
  visits?: Visit[]
  documents?: MedicalDocument[]
}

export type Doctor = RecordBase & {
  firstName: string
  lastName: string
  doctorCode: string
  departmentId?: number | null
  department?: { id: number; name: string } | null
  specialization?: string | null
  hospitalName?: string | null
  phone?: string | null
  email?: string | null
  createdAt?: string
  visits?: Visit[]
}

export type Visit = RecordBase & {
  visitDate: string
  reasonForVisit?: string | null
  diagnosis?: string | null
  notes?: string | null
  followUpPlan?: string | null
  patientId: number
  doctorId: number
  patient?: Patient
  doctor?: Doctor
  documents?: MedicalDocument[]
  createdAt?: string
}

export type MedicalDocument = RecordBase & {
  title: string
  type: string
  patientId?: number | null
  visitId?: number | null
  documentDate?: string | null
  doctorName?: string | null
  hospitalName?: string | null
  summary?: string | null
  patient?: Patient | null
  visit?: Visit | null
  createdAt?: string
  fileUrl?: string | null
  mimeType?: string | null
  fileSizeBytes?: number | null
  status?: IntakeStatus
  assignee?: string | null
  scanStatus?: string
}

export type AnyRecord = Patient | Doctor | Visit | MedicalDocument

export type AccountProfile = {
  id?: number
  email: string
  role: string
  organizationId: number | null
  organizationName?: string | null
  permissions?: string[]
}

export type Member = { id: number; email: string; role: string }

export type FormField = {
  name: string
  label: string
  type?: 'text' | 'email' | 'tel' | 'date' | 'textarea' | 'patient' | 'doctor' | 'department'
  required?: boolean
  placeholder?: string
  options?: string[]
  wide?: boolean
}

/** A department with organization-wide counts (GET /departments). */
export type DepartmentSummary = { id: number; name: string; doctorCount: number; patientCount: number }
