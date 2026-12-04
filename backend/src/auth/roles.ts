/**
 * Role-based permissions for Careledger.
 *
 * Deny by default: a role only has the permissions listed here, unknown roles
 * (including the legacy `user` role) have none, and a route that does not
 * declare a permission is refused by the AuthGuard unless it is explicitly
 * marked @Public() or @AuthenticatedOnly().
 */
export const ROLES = ['admin', 'doctor', 'nurse', 'receptionist', 'records', 'intake', 'pending'] as const;
export type Role = (typeof ROLES)[number];

/** Roles an admin may assign. `pending` revokes all access but keeps membership. */
export const ASSIGNABLE_ROLES = ['admin', 'doctor', 'nurse', 'receptionist', 'records', 'intake', 'pending'] as const;
/** Roles an invitation may grant. */
export const INVITABLE_ROLES = ['admin', 'doctor', 'nurse', 'receptionist', 'records', 'intake'] as const;

export const PERMISSIONS = [
  'patient:read',
  'patient:write',
  'patient:delete',
  'visit:read',
  'visit:write',
  'visit:delete',
  'document:read',
  'document:write',
  'document:upload',
  'document:download',
  'document:delete',
  'doctor:read',
  'doctor:write',
  'doctor:delete',
  'organization:manage',
  'audit:read',
  /** See CLINICAL_FIELDS in clinical-fields.ts: diagnoses, notes, allergies, document summaries... */
  'clinical:read',
  'clinical:write',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

/**
 * Front-desk access: demographics, contact details, scheduling (visit date,
 * doctor, reason for visit), and document intake. Clinical fields are hidden.
 * Receptionists can still open uploaded files, because matching an incoming
 * document to a patient requires looking at it.
 */
const FRONT_DESK: readonly Permission[] = [
  'patient:read',
  'patient:write',
  'visit:read',
  'visit:write',
  'document:read',
  'document:write',
  'document:upload',
  'document:download',
  'doctor:read',
];

/**
 * Intake inbox only: upload incoming documents, open them, and match them to
 * an existing patient (or visit). Patients, visits and doctors are read-only,
 * so new patients are registered by the front desk, and clinical fields are
 * hidden.
 */
const INTAKE: readonly Permission[] = [
  'patient:read',
  'visit:read',
  'doctor:read',
  'document:read',
  'document:write',
  'document:upload',
  'document:download',
];

/**
 * Medical records (health information) staff: file, correct and remove
 * documents, and correct patient demographics. They can read clinical fields,
 * because filing a document correctly means reading it, but cannot write them:
 * diagnoses, notes and allergies stay with clinicians.
 */
const RECORDS: readonly Permission[] = [
  ...INTAKE,
  'patient:write',
  'document:delete',
  'clinical:read',
];

const CLINICAL_BASE: readonly Permission[] = [...FRONT_DESK, 'clinical:read', 'clinical:write'];

export const ROLE_PERMISSIONS: Readonly<Record<Role, readonly Permission[]>> = {
  admin: PERMISSIONS,
  doctor: [...CLINICAL_BASE, 'visit:delete', 'document:delete'],
  nurse: CLINICAL_BASE,
  receptionist: FRONT_DESK,
  records: RECORDS,
  intake: INTAKE,
  pending: [],
};

/** Permissions granted to a role (empty for unknown roles). Exposed to the UI via GET /users/me. */
export function permissionsForRole(role: string): readonly Permission[] {
  return Object.prototype.hasOwnProperty.call(ROLE_PERMISSIONS, role) ? ROLE_PERMISSIONS[role as Role] : [];
}

export function roleHasPermission(role: string, permission: Permission): boolean {
  if (!Object.prototype.hasOwnProperty.call(ROLE_PERMISSIONS, role)) {
    return false;
  }
  return ROLE_PERMISSIONS[role as Role].includes(permission);
}
