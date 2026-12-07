# Careledger — Status & Roadmap

What's built, what's missing, and a suggested order for the rest. Each item is checked against the [product vision](VISION.md).
For details on how the built parts work, see [ARCHITECTURE.md](ARCHITECTURE.md).

_Last reviewed: 2026-12-03, from a full read of `backend/src` and `frontend/src`._

Legend: ✅ done · `[~]` partly done or placeholder · ❌ not started

---

## 1. Progress against the six-step vision workflow

| # | Vision step | Status | What exists today |
|---|---|---|---|
| 1 | **Information arrives** | 🟡 Partial | Manual upload in the Intake inbox (PDF/JPG/PNG, up to 10 files of 15 MB each). No email, fax, or integration channels yet. |
| 2 | **AI reads and sorts** | 🔴 Not started | `Document.extractedText` and `Document.summary` columns exist but are never filled. Document type is just "PDF document" or "Image upload". |
| 3 | **Patient match check** | 🟡 Manual only | Staff choose the patient from a dropdown. No suggested match, confidence score, or duplicate detection. |
| 4 | **Staff review a draft** | 🔴 Not started | A `needs_review` status exists, but there's nothing to review: no extracted fields, no source highlighting, no side-by-side view. |
| 5 | **Approved info is routed** | 🟡 Minimal | "Save" sets status to `saved` and records who saved it (`assignee`). Nothing is written into the patient record's fields, and there are no team queues. |
| 6 | **Audit trail** | 🔴 Not started | Only `createdAt`/`updatedAt` timestamps and the saver's email. Nothing records what the AI proposed, what changed, or who viewed what. |

**Summary:** the app is a working **records CRUD app plus a manual intake inbox**. The AI pipeline, review UI, and audit trail, which are the core of the vision, still need to be built.

---

## 2. Implemented ✅

### Platform foundation
- ✅ NestJS 12 API with TypeORM: SQLite (`better-sqlite3`) for local development, PostgreSQL via `DATABASE_URL` for staging and production; schema managed by migrations that run on startup (`synchronize` off)
- ✅ React 19 + Vite single-page frontend with a dev proxy from `/api` to `:3000`
- ✅ Global `ValidationPipe` (whitelist, rejects unknown fields, transform)
- ✅ Consistent `{ success, data }` response wrapper and HTTP error filter
- ✅ Request logging (middleware and interceptor)

### Authentication & accounts
- ✅ Register / login / logout with email and password (minimum 10 characters)
- ✅ Email verification for public sign-up (24-hour single-use link); invited sign-ups are verified by the invitation
- ✅ PBKDF2-SHA512 password hashing (100k iterations, per-user salt, timing-safe compare)
- ✅ JWT sessions (1 hour) in an HTTP-only, SameSite=Lax `careledger_session` cookie; Bearer header also accepted
- ✅ Password reset signs the account out everywhere (session version in every token)
- ✅ Global auth guard, deny by default: routes must be `@Public()`, `@AuthenticatedOnly()`, or declare `@RequirePermission(...)`; the user and role are reloaded on every request
- ✅ Server refuses to start without a `JWT_SECRET` of at least 32 characters
- ✅ Forgot / reset password: SHA-256-hashed one-time token, 15-minute expiry, SMTP delivery, link shown in the UI in dev mode
- ✅ "Remember email" on the login screen (localStorage)

### Records
- ✅ **Patients**: CRUD API (name, unique patient ID/MRN, DOB, gender, contact, allergies, chronic conditions)
- ✅ **Doctors**: CRUD API (name, unique provider code, department, sub-specialty, facility, contact)
- ✅ **Departments**: each organization manages its own list (Settings → Departments, admins only); doctors are assigned one; the Doctors and Patients lists filter by department (patients by the departments of the doctors they visited)
- ✅ **Visits**: CRUD API linked to patient and doctor (date, reason, diagnosis, notes, follow-up)
- ✅ **Documents**: CRUD API linked to patient and optionally a visit
- ✅ UI: list and search for each record type, plus "Add" modals

### Intake inbox
- ✅ Drag-and-drop or click upload, multiple files at once
- ✅ Server-side checks: extension must match MIME type, size limit, file count limit, files saved under random UUID names
- ✅ Status flow `patient_match → needs_review → saved`, and saving is blocked until a patient is matched
- ✅ Filter by status, sort by date received, search
- ✅ Authenticated file download (`GET /documents/:id/file`, `nosniff`)

### Dashboard ("Today")
- ✅ Today's visit queue, counts, recent documents, recent changes

---

## 3. Known issues & tech debt (fix before building on top) ⚠️

These are real problems found in the current code, listed by priority.

### High: security and data correctness
_Items 1–6 fixed 2026-12-03. Tests are in `backend/test/security/`; design notes are in [ARCHITECTURE.md §5](ARCHITECTURE.md#5-security-model)._
- ✅ **Data isolation and roles.** Organizations (tenants), the roles `admin`/`doctor`/`nurse`/`receptionist`/`records`/`intake`/`pending`, deny by default, org-scoped queries in every service, and invitation-only staff access.
- ✅ **Audit log.** Append-only (enforced by database triggers), written in the same transaction as each change, fails closed, metadata on an allowlist.
- ✅ **Document deletion leaves files.** Fixed with a transactional deletion outbox, a retry sweeper, and safe path resolution.
- ✅ **Upload validation.** File signatures checked, extension, declared MIME type, and contents must all match, quarantine first, ClamAV scanning that fails closed.
- ✅ **Rate limiting.** Stored in the database, per IP and per IP + account, configurable.
- ✅ **Forgot-password enumeration.** Identical responses; account-dependent work happens after the response is sent.
- ✅ **Registration enumeration.** Public sign-up always returns the same `202` ("check your email"). New or unverified addresses get a verification link; existing accounts get a "you already have an account" email and are never changed. Sign-in requires a verified email. Only someone holding a valid invitation for that exact email can see `409`.
- ✅ **Sessions revoked on password reset.** Every token carries the account's session version; a reset increments it, so all older sessions stop working immediately.
- ✅ **Field-level permissions.** New `clinical:read`/`clinical:write` permissions. Receptionists get allergies, chronic conditions, diagnosis, notes, follow-up plan, document summary and extracted text as `null` in every response, and are refused (and audited) if they try to write them. They keep front-desk access, including opening uploaded files for intake. The field list is in `auth/clinical-fields.ts`; review it and the matrix in `auth/roles.ts` with clinical staff.
- [~] **Operations.** ✅ `npm run cli -- backup` takes a consistent database snapshot plus uploads. ❌ Still deployment work, not code: encryption at rest (encrypted disk/volume, encrypted backup storage), scheduled and tested restores, log shipping, and running and updating ClamAV.

### Medium: architecture
- ✅ **Guard, interceptors, and filter are registered once**, globally. Responses are wrapped exactly once (`{ success, data }`) and each request is logged once, by `RequestLoggerMiddleware` (method, path without the query string, status, duration, request id).
- ✅ The exception filter catches every error. Validation errors keep their message; unexpected errors (such as a database failure) return a generic `500` and are logged without request data.
- ✅ `synchronize` is off. The schema is managed by migrations in `backend/src/database/migrations/`.
- ✅ Taskflow leftovers removed: `src/tasks/*`, the `User.tasks` relation, `ormconfig.ts`, the old logger middleware. Migration `ArchitectureCleanup` drops the unused `task` table (only if it is empty). The package is now `careledger-api`.
- ✅ Unused dependencies removed: `mysql2`, `pg`, `sqlite`, `sqlite3`, `"3"`, `passport`, `passport-jwt`, `@nestjs/observe`, `@nestjs/mau`.
- ✅ Visit and document DTOs validate `patientId`/`doctorId`/`visitId` as positive integers.
- ✅ Document `status` is a typed enum (`documents/document-status.ts`) with a database `CHECK` constraint.

### Medium: frontend
- ✅ `Workspace.tsx` is split into pages, components, an API client, and hooks, with `react-router` routes (`/`, `/intake`, `/:type`, `/:type/:id`, `/reset-password`, `/verify-email`).
- ✅ Record rows are clickable and open a detail page (patients show their visits and documents). Edit and delete are in the UI, shown only when the role allows them; delete asks for confirmation.
- ✅ The "All records" button is replaced by a working sort menu, and `⌘ K` / `Ctrl K` focuses search.
- ✅ Search, sorting, and filters run on the server. Lists are paged (`limit`/`offset`, total in the `X-Total-Count` header) with "Load more".
- ✅ Settings has a change-password form. Changing the password signs out every other session.

### Low: testing and tooling
- ✅ The e2e and app-controller tests are fixed.
- ✅ Security integration tests cover tenant isolation, roles, audit, files, uploads, rate limits, and password reset. Unit tests cover the auth guard, permission matrix, clinical-field filtering, audit sanitizing, list helpers, file-type detection, and the error filter. API tests cover search, paging, and change-password.
- ✅ Frontend tests (Vitest + Testing Library) cover the API client, form payloads, permissions in the UI, search, detail pages, and delete.
- ✅ CI (GitHub Actions) runs lint, type checks, tests, and builds for both projects on every push to `master` and every pull request.

---

## 4. Roadmap: what to build next 🗺️

The order follows the vision's advice: **start with one workflow, make it safe, measure it, then expand.**

### Phase 0: Clean foundation (do first, small)
- ✅ Remove the duplicate guard, interceptor, and filter registrations
- ✅ Delete the Taskflow leftovers and unused dependencies, and rename the package
- ✅ Turn off `synchronize` and add a first migration
- ✅ Fix or replace the e2e test, add basic service tests, and set up CI (build, lint, test)
- ✅ Delete the uploaded file when its document is deleted
- ✅ Split `Workspace.tsx` into components and add `react-router`

### Phase 1: Access control & audit (needed before any real data)
- ✅ Organization/facility model, with every record scoped to an organization
- ✅ Roles: `admin`, `doctor`, `nurse`, `receptionist`, `records`, `intake` (+ `pending`), enforced by the global `AuthGuard` + `@RequirePermission`
- ✅ Invite-only staff onboarding (public sign-up gets no access)
- ✅ `audit_log` covering reads and writes of patient data (records field names only, not before/after values)
- ✅ Rate limiting, magic-byte checks, ClamAV integration
- ✅ A `records` role (files and removes documents, corrects demographics, reads but can't write clinical fields) and an `intake` role (intake inbox only, read-only patients, no clinical fields), separate from `receptionist`. Review both with the pilot clinic
- ✅ PostgreSQL for staging and production via `DATABASE_URL` (SQLite stays for local development). Its own migrations, append-only audit triggers, and CI runs the full backend suite on PostgreSQL 17. Still deployment work: a managed, encrypted PostgreSQL instance, backups with `pg_dump` or snapshots, and shared storage for uploads

### Phase 2: AI intake pipeline (vision steps 2–3)
- ❌ Background job queue (such as BullMQ with Redis) so uploads return immediately and processing happens asynchronously
- ❌ Text extraction: PDF text layer first, OCR for scans and images
- ❌ LLM classification (referral / lab report / imaging / discharge summary / …) and structured extraction into a typed schema (patient identifiers, dates, medications, results, referring provider), with **a source span or page reference for each field**
- ❌ New `Extraction` / `ExtractedField` entities storing value, confidence, source location, model version, and raw AI output (the AI's proposal is kept separately from the saved record)
- ❌ Patient matching service that scores candidates by name, DOB, and MRN, shows the top matches with confidence, and **flags uncertainty and possible duplicates** without auto-picking
- ❌ New statuses such as `processing` and `extraction_failed`

### Phase 3: Review & approval UI (vision steps 4–5)
- ❌ Side-by-side review screen with the document viewer on the left and extracted fields on the right, each linked to its source location
- ❌ Field-level actions (accept, edit, reject) and approval of the whole document
- ❌ On approval, write the accepted fields into the patient record and create a visit or document link
- ❌ Work queues by team or role, with assignment and hand-off to the next queue
- ❌ Each correction is stored as a reviewer action in the audit log (this data also measures AI accuracy)

### Phase 4: Pilot metrics (the vision's success criteria)
- ❌ Track the time from upload to approval for each document
- ❌ AI correction rate per field and per document type
- ❌ Missing or mismatched patient-information rate
- ❌ Time from receipt until the document is available to the care team
- ❌ Admin metrics dashboard and a staff feedback prompt

### Phase 5: Expand only after the pilot proves it's safe and useful
- ❌ More intake channels: email inbox, fax gateway, and HL7/FHIR integration with an existing EHR
- ❌ Registration help, nurse handoff summaries, visit preparation, clinical documentation drafts
- ❌ Multi-facility subscriptions and billing based on usage (document volume)

### Compliance track (runs alongside every phase)
- ❌ Data-protection review for the target market (HIPAA / GDPR / local health-data law)
- ❌ Encryption at rest for the database and uploads, TLS everywhere
- ❌ Data processing agreement with any AI provider, and a decision on where patient data may be sent
- ❌ Backup, retention, and deletion policies

---

## 5. How to use this file

- When you finish an item, tick it here and update the matching section in [ARCHITECTURE.md](ARCHITECTURE.md).
- When priorities change, reorder the phases here. Leave [VISION.md](VISION.md) as written unless the product goal itself changes.
