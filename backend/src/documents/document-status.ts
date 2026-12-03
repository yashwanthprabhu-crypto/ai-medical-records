/** Intake workflow: uploaded → matched to a patient → reviewed and saved to records. */
export const DOCUMENT_STATUSES = ['patient_match', 'needs_review', 'saved'] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];
