# Careledger — Architecture & Implementation Guide

How the current code works, and where to go to change it. Read this before you change a feature.
Related: [VISION.md](VISION.md) (end goal) · [ROADMAP.md](ROADMAP.md) (status and next steps)

---

## 1. System overview

```
┌──────────────────────────┐   /api/*  (Vite proxy strips /api)   ┌──────────────────────────────┐
│  frontend/ (React + Vite) │ ───────────────────────────────────▶ │  backend/ (NestJS, port 3000) │
│  port 5173                │   cookie: careledger_session (JWT)   │                               │
└──────────────────────────┘                                       │  TypeORM ──▶ medical-records.db│
                                                                   │  Multer  ──▶ uploads/intake/   │
                                                                   │  Nodemailer ──▶ SMTP (optional)│
                                                                   └──────────────────────────────┘
```

| Concern | Choice | Location |
|---|---|---|
| API framework | NestJS 12, ESM (`"type": "module"`, imports end in `.js`) | `backend/src` |
| Database | SQLite (`better-sqlite3`) locally, PostgreSQL (`pg`) when `DATABASE_URL` is set; TypeORM, migrations (`synchronize` off) | [data-source.ts](../backend/src/database/data-source.ts), [database-kind.ts](../backend/src/database/database-kind.ts) |
| Auth | Custom JWT guard, PBKDF2 password hashing | [auth/](../backend/src/auth/), [users/](../backend/src/users/) |
| File storage | Local disk, Multer `diskStorage` | `backend/uploads/intake/` |
| Email | Nodemailer (SMTP), optional | [users.service.ts](../backend/src/users/users.service.ts) |
| Frontend | React 19, TypeScript, `react-router`, `lucide-react` icons, plain CSS | [frontend/src/](../frontend/src/) (see §3), [Careledger.css](../frontend/src/Careledger.css) |
| Lint / test | oxlint, Vitest | `package.json` in each project |

---

## 2. Backend

### 2.1 Module layout

```
backend/src/
├── main.ts                 bootstrap: global pipe, guard, interceptors, filter
├── app.module.ts           TypeORM config + registers every feature module
├── auth/                   JWT module, AuthGuard, @Public() decorator
├── users/                  register / login / logout / me / forgot / reset password
├── patients/               Patient entity + CRUD
├── doctors/                Doctor entity + CRUD
├── visits/                 Visit entity + CRUD (patient + doctor required)
├── documents/              Document entity + CRUD + intake upload + file download
└── common/                 request id + request logger middleware, ResponseTransformInterceptor,
                            HttpExceptionFilter (catches everything), list query DTOs + paging helpers
```

Each feature module follows the standard Nest layout: `*.entity.ts` → `dto/create-*.dto.ts` + `dto/update-*.dto.ts` (`PartialType`) → `*.service.ts` (repository logic) → `*.controller.ts` (routes) → `*.module.ts`.

### 2.2 Request pipeline

Every request passes through these steps in order:

1. **`RequestIdMiddleware` → `RequestLoggerMiddleware`** ([common/](../backend/src/common/)): tags the request with an id and logs `METHOD path status ms` once it finishes. The query string is not logged, because search terms can contain patient names.
2. **`RateLimitGuard` → `AuthGuard`** (global, [auth.guard.ts](../backend/src/auth/auth.guard.ts)): skips `@Public()` handlers. Otherwise it verifies the JWT (Bearer header or `careledger_session` cookie), reloads the user, checks the session version and email verification, sets `request.actor`, and enforces `@RequirePermission` / `@AuthenticatedOnly`. Any other route is denied.
3. **`ValidationPipe`** (global): `whitelist` + `forbidNonWhitelisted` rejects fields not on the DTO, and `transform` turns the request body into the DTO class.
4. **`ClinicalFieldsInterceptor`** (global `APP_INTERCEPTOR`, [clinical-fields.ts](../backend/src/auth/clinical-fields.ts)): rejects clinical fields in the body for roles without `clinical:write`, and sets them to `null` in the response for roles without `clinical:read`.
5. **Controller → Service → TypeORM repository.**
6. **`ResponseTransformInterceptor`**: wraps the result as `{ success: true, data }`.
7. **`HttpExceptionFilter`** (`@Catch()`, every error): converts errors to `{ statusCode, timestamp, path, message }`. Validation messages are joined with `; `. Unknown errors become a generic `500` and only the error name and stack are logged.

> Guards are global `APP_GUARD`s (rate limit, then auth/authorization), so clinical controllers no longer register them again. Responses are wrapped once. See §5 for the security model.

**To make a route public**, add `@Public()` from [public.decorator.ts](../backend/src/auth/public.decorator.ts).
**To protect a route**, add `@RequirePermission('patient:read')` (see `auth/roles.ts`). **To read the caller**, use `@CurrentActor() actor: Actor` and pass it to the service, which scopes every query by `requireOrganization(actor)`.

### 2.3 Data model

```
Organization 1───* User, Patient, Doctor, Visit, Document   (organizationId on each)

User
  id, email (unique), password ("salt:hash"), role (see auth/roles.ts, default 'pending'),
  organizationId (nullable), emailVerifiedAt, emailVerificationTokenHash/ExpiresAt,
  sessionVersion, passwordResetTokenHash, passwordResetExpiresAt

Patient 1───* Visit *───1 Doctor
   │            │
   │ 1          │ 1
   └──* Document *┘     (Document.patientId nullable; Document.visitId nullable)
```

| Entity | Key fields | Delete behaviour |
|---|---|---|
| **Patient** | `patientId` (string MRN, unique), names, `dateOfBirth`, `gender`, `email`, `phone`, `allergies`, `chronicConditions` | Deletes its visits (CASCADE). Documents are kept with `patientId = NULL` |
| **Doctor** | `doctorCode` (unique), names, `specialization`, `hospitalName`, contact | Fails while visits still reference the doctor |
| **Visit** | `visitDate`, `reasonForVisit`, `diagnosis`, `notes`, `followUpPlan`, `patientId`*, `doctorId`* | Documents are kept with `visitId = NULL` |
| **Document** | `title`, `type`, `status`, `fileUrl` (stored filename), `mimeType`, `assignee`, `doctorName`, `hospitalName`, `documentDate`, `summary`, `extractedText` | The file is deleted through the `file_deletion` outbox (§5.3) |

Notes:
- `Patient.id` (a number) is the database key. `Patient.patientId` (a string such as `PT-1048`) is the human-facing MRN. Every foreign key named `patientId` points to the **numeric** `Patient.id`.
- `Document.summary` and `Document.extractedText` are placeholders for the AI pipeline (ROADMAP Phase 2).
- Schema changes go through **migrations** in `backend/src/database/migrations/`, registered in `data-source.ts`. To add a column, edit the entity and DTO, write a migration, and confirm there's no drift (the entities should generate zero schema-builder queries after migrating).

### 2.4 Authentication & passwords

Implemented in [users.service.ts](../backend/src/users/users.service.ts) and [users.controller.ts](../backend/src/users/users.controller.ts).

- **Register:** the email is trimmed and lowercased. The password must be at least 10 characters and match `confirmPassword`. It's hashed as `pbkdf2(sha512, 100k iterations, 16-byte random salt)` and stored as `salt:hash`. Without an invitation the response is always `202` and the account must be verified by email (§5.6). With a valid invitation the account is created verified and a session cookie is set (`201`).
- **Verify email:** `POST /users/verify-email {token}` checks the SHA-256 token hash and its 24-hour expiry, marks the email verified, clears the token, and sets a session cookie.
- **Login:** compares hashes with `timingSafeEqual` and returns the same error whether the email or the password is wrong. A correct password on an unverified account returns `403` ("confirm your email").
- **Session:** a JWT `{ sub, email, sv }` signed with `JWT_SECRET` that expires after 1 hour. `sv` is the user's `sessionVersion`; the guard rejects tokens whose `sv` doesn't match, so incrementing it (done on password reset) revokes every older session. The cookie is `httpOnly`, `sameSite=lax`, `secure` in production, with a 1-hour `maxAge`. Logout only clears the cookie.
- **Forgot password:** creates 32 random bytes (64 hex characters) and stores only their **SHA-256 hash** with a 15-minute expiry. If `SMTP_HOST` and `SMTP_FROM`/`SMTP_USER` are set, the link is emailed. Outside production the response also includes `developmentResetUrl`. In production, a missing SMTP configuration returns a 503.
- **Reset password:** looks up the user by token hash, checks expiry, sets the new hash, clears the token (one use only), increments `sessionVersion` (signing out everywhere), and marks the email verified (the link was delivered there).
- **`GET /users/me`:** used by the frontend on load to check whether a session already exists.

### 2.5 Records CRUD (patients, doctors, visits, documents)

All four use the same simple pattern:

- `findAll()` accepts `?search=&limit=&offset=&sort=newest|oldest|name` (plus `status` for documents and `date=YYYY-MM-DD` for visits), validated by the DTOs in [list-query.ts](../backend/src/common/list-query.ts); unknown parameters return `400`. The body is still an array; the total is in the `X-Total-Count` header. Search uses `LIKE … ESCAPE '!'` so `%` and `_` match literally. Visit search includes the diagnosis only for roles with `clinical:read`.
- `findById()` returns `404` if the record doesn't exist.
- `create()`: visits and documents check that the referenced patient, doctor, or visit exists first (otherwise `404`).
- `update()` loads the record, re-resolves any relation whose id changed, then applies the DTO with `Object.assign` and saves.
- `remove()` loads the record, deletes it, and returns it.

Extra routes: `GET /visits/patient/:patientId` (newest first) and `GET /documents/patient/:patientId` (by `documentDate`, newest first).

### 2.6 Intake inbox (documents)

Implemented in [documents.controller.ts](../backend/src/documents/documents.controller.ts) and [documents.service.ts](../backend/src/documents/documents.service.ts).

```
Upload (POST /documents/intake, multipart "files")
  │  Multer: ≤10 files, ≤15 MB each, extension must map to the declared MIME
  │  saved as uploads/intake/<uuid>.<ext>
  ▼
Document{ title = original name without extension, type = 'PDF document' | 'Image upload',
          status = 'patient_match', patientId = null }
  │
  │  PATCH /documents/:id { patientId, status: 'needs_review' }   ← UI does this when a patient is chosen
  ▼
status = 'needs_review'
  │
  │  PATCH /documents/:id { status: 'saved' }   ← "Save" button
  │  server: rejects if no patient assigned; sets assignee = current user's email
  ▼
status = 'saved'  (shown under the patient's documents)
```

- **Download:** `GET /documents/:id/file` resolves `basename(fileUrl)` inside `uploads/intake` (which prevents path traversal), returns `404` if the file is missing, sets `X-Content-Type-Options: nosniff`, and downloads as `<title><ext>`.
- Allowed statuses are `DOCUMENT_STATUSES` in [document-status.ts](../backend/src/documents/document-status.ts), stored as an enum column with a `CHECK` constraint. **To add a new status** (such as `processing`), add it there, write a migration that rebuilds the `CHECK` (see `1764800000003-ArchitectureCleanup.ts`), then update `IntakeStatus` in `frontend/src/types.ts`, the filter chips and labels in `IntakePage.tsx`, `STATUS_LABELS` in `RecordDetailPage.tsx`, and the `.intake-status-<name>` CSS.
- **Where AI plugs in:** at the end of `createIntakeDocument()`, start an asynchronous job that fills `extractedText`/`summary`/the extracted fields and moves the status forward. See ROADMAP Phase 2.

---

## 3. Frontend

### 3.1 Structure

[main.tsx](../frontend/src/main.tsx) wraps [App.tsx](../frontend/src/App.tsx) in a `BrowserRouter`.

| Path | Purpose |
|---|---|
| `App.tsx` | Routes: `/reset-password`, `/verify-email`, and the signed-in area (`/`, `/intake`, `/:type`, `/:type/:id`). Checks `GET /users/me` on load and signs out locally on any `401` |
| `types.ts` | `Patient`, `Visit`, `MedicalDocument`, `Doctor`, `IntakeStatus`, `UserProfile`, … |
| `api/client.ts` | `apiRequest()` (JSON, `credentials: 'include'`, `ApiError` with status), `apiList()` (reads `X-Total-Count`), `listPath()`, `downloadUrl()` |
| `session/session.tsx` | `SessionContext`: the signed-in user, `can(permission)`, `clinicalAccess` |
| `lib/records.ts` | **One config per record type**: form fields, list row, clinical fields, `buildPayload()` (create sends non-empty values; edit sends only changed fields, `null` to clear) |
| `lib/hooks.ts` | `useDebouncedValue`, `usePagedList` (server paging, ignores stale responses) |
| `lib/format.ts`, `lib/invite.ts` | Date/size/name formatting; reading an invitation from the URL |
| `components/Layout.tsx` | Sidebar, top bar, account menu |
| `components/RecordForm.tsx` | Create/edit modal, server-searched patient picker, doctor select, confirm dialog |
| `components/SearchBox.tsx` | Search input; `⌘ K` / `Ctrl K` focuses it, `Escape` clears it |
| `components/AccountSettings.tsx` | Settings: change password, team administration for admins |
| `pages/` | `TodayPage`, `IntakePage`, `RecordListPage`, `RecordDetailPage`, `AuthPages` (sign-in/up, reset, verify, access pending) |
| `test/` | Vitest + Testing Library tests, with a `fetch` mock in `helpers.tsx` |

Styling is plain CSS in [Careledger.css](../frontend/src/Careledger.css), with no CSS framework.

### 3.2 Key flows

- **On startup:** call `GET /users/me`. If it succeeds, the user is authenticated and records are fetched. If it fails, the auth screen is shown. The paths `/reset-password` and `/verify-email` skip this check and show their own screens.
- **Clinical fields:** `/users/me` returns the caller's `permissions`. Without `clinical:read` the UI drops clinical fields from the "Add" forms and shows "Clinical details restricted". The server enforces this regardless (§5.1).
- **Navigation:** `react-router`. List pages are `/<type>`, detail pages `/<type>/<id>`. Buttons for actions the role can't take are hidden; the server enforces permissions regardless.
- **Search and lists:** debounced server-side search, sort, and filters, 50 rows at a time with "Load more".
- **Creating and editing:** `RecordFormModal` builds the payload with `buildPayload()` and sends `POST /<type>` or `PATCH /<type>/<id>`. Delete asks for confirmation first.
- **Intake:** `uploadIntakeFiles` (capped at 10 files on the client too) → `POST /documents/intake`. Choosing a patient sends `PATCH {patientId, status:'needs_review'}`, and Save sends `PATCH {status:'saved'}`.
- **Today dashboard:** small server queries (`/visits?date=<today>`, newest patients and documents). It refreshes at midnight.

### 3.3 Configuration

- `VITE_API_BASE_URL` (optional) overrides the API base URL. The default is `/api` through the Vite proxy ([vite.config.ts](../frontend/vite.config.ts)).
- In production, serve the built `frontend/dist` behind the same domain as the API, or set `VITE_API_BASE_URL` and configure CORS and cookies. The SPA needs a fallback route so `/reset-password` and `/verify-email` serve `index.html`.

---

## 4. Change recipes

| I want to… | Touch these |
|---|---|
| Add a field to Patient, Doctor, Visit, or Document | `*.entity.ts` → `dto/create-*.dto.ts` (with a validator) → a migration → frontend `types.ts` + the `fields` list in `lib/records.ts` (+ its `row()` if it should show in lists) |
| Add a new record type | New Nest module (entity/dto/service/controller/module) → register it in `app.module.ts` and the entity list in `data-source.ts` → a migration → permissions in `auth/roles.ts` → frontend: type, a `RECORDS` entry in `lib/records.ts`, a nav link in `Layout.tsx` |
| Add a public endpoint | `@Public()` on the handler |
| Add an intake status | `DOCUMENT_STATUSES` in `document-status.ts` → a migration for the `CHECK` → `IntakeStatus` type, `IntakePage.tsx`, `STATUS_LABELS` in `RecordDetailPage.tsx` → `.intake-status-<name>` CSS |
| Change upload limits or types | `FilesInterceptor` options in `documents.controller.ts` + the `accept` attribute and `MAX_FILES` in `IntakePage.tsx` + README |
| Change session length | `expiresIn` in `auth.module.ts` **and** `maxAge` in `users.controller.ts` (keep them equal) |
| Hide another field from roles without clinical access | Add its name to `CLINICAL_FIELDS` in `auth/clinical-fields.ts` and in `frontend/src/lib/records.ts` |
| Change who sees clinical data | `clinical:read` / `clinical:write` in `ROLE_PERMISSIONS` (`auth/roles.ts`) |
| Change reset-link expiry | `15 * 60 * 1000` in `users.service.ts` + the email text + `ResetPasswordScreen` text |
| Run on PostgreSQL | Set `DATABASE_URL` (and `DATABASE_SSL=true` if needed). Migrations in `migrations/postgres/` run on startup |
| Change the schema | Write **two** migrations: SQLite in `migrations/` (table rebuilds) and PostgreSQL in `migrations/postgres/`, and register both in `data-source.ts`. Check both have zero drift. Millisecond timestamps use `epochMsColumn()`; raw SQL with `?` goes through `sql()` |
| Plug in AI extraction | `DocumentsService.createIntakeDocument()` → start a job → write the results to new extraction entities → add a review UI. See ROADMAP Phases 2–3 |

---

## 5. Security model

Implemented 2026-12-03. The tests in `backend/test/security/` show each of these properties holds.

### 5.1 Tenancy and roles
- **Organization = tenant.** `Patient`, `Doctor`, `Visit`, and `Document` each have a required `organizationId`. `User.organizationId` is nullable: users without an organization have no access. MRNs and doctor codes are unique **per organization**.
- **Guard chain** (`APP_GUARD`s in [app.module.ts](../backend/src/app.module.ts)): `RateLimitGuard` runs first, then [AuthGuard](../backend/src/auth/auth.guard.ts). AuthGuard reloads the user from the database on every request, so role changes take effect immediately. Routes are `@Public()`, `@AuthenticatedOnly()`, or `@RequirePermission(p)`. **Any other route is denied.**
- **Permission matrix:** [roles.ts](../backend/src/auth/roles.ts). Unknown roles (including the legacy `user` role) get nothing.
- **Data layer:** every service method takes the `Actor` and calls `requireOrganization(actor)`. Every query filters by `organizationId`, including the related patient, doctor, and visit lookups. Records in other organizations return `404`.
- **Field-level permissions:** `clinical:read` / `clinical:write` (admin, doctor, nurse). `records` has `clinical:read` only; `receptionist` and `intake` have neither. The global `ClinicalFieldsInterceptor` matches fields by name at any depth: `allergies`, `chronicConditions`, `diagnosis`, `notes`, `followUpPlan`, `summary`, `extractedText`. Writes containing them are refused with `403` and audited as `access.denied` with the field names; responses get them as `null`. Receptionists can still download uploaded files, because matching intake documents requires looking at them.
- **Onboarding:** public registration creates `pending`, unverified users. Access comes only from an invitation: SHA-256-hashed token, bound to an email, single use (claimed with a conditional UPDATE), expiring. The first admin is created with `npm run cli -- create-organization`.
- **Server-only fields:** `fileUrl`, `mimeType`, `scanStatus`, `assignee`, and `organizationId` are not in any DTO, so clients can't set them.

### 5.2 Audit log
- `audit_log` table ([audit-log.entity.ts](../backend/src/audit/audit-log.entity.ts)): actor, organization, action, resource type and ID, outcome, request ID (`X-Request-Id`), IP, and metadata.
- **Append-only:** database triggers abort UPDATE and DELETE (and TRUNCATE on PostgreSQL), and there are no write routes. `GET /audit-logs` (admin) is read-only and scoped to the admin's organization.
- **Fail-closed:** writes record their audit entry in the same transaction, so a failed audit write rolls the change back and returns 503. Reads write the audit entry before returning data. Only denied-access entries are best-effort.
- **No PHI:** metadata passes through an allowlist (`sanitizeAuditMetadata`). Updates log changed *field names*, never values. Passwords, tokens, emails, names, clinical text, and filenames are never logged.
- **Events:** `patient.*`, `visit.*`, `document.{list,view,create,update,delete,upload,download}`, `doctor.{create,update,delete}`, `auth.login` (success and failure), `auth.password_reset*`, `user.register`, `user.role_change`, `invitation.{create,accept}`, `access.denied`, `audit.list`.

### 5.3 Upload pipeline and file lifecycle
```
multer → uploads/quarantine/<uuid>   (no extension, size/count limits, cheap allowlist check)
  → detectFileType(head+tail bytes) must equal extension AND declared MIME   (file-signature.ts)
  → MalwareScannerService.scanFile (clamd INSTREAM; error/timeout → 503)      (malware-scanner.service.ts)
  → rename into uploads/intake/<new uuid>.<detected ext>, insert documents + audit in one transaction
  → finally: delete every quarantine file; on DB failure delete promoted files
```
- `FileStorageService.resolveStoredFile` only accepts `<uuid>.<ext>` names, uses `lstat` (no symlinks, regular files only), and checks `realpath` so the file must be directly inside `intake/`.
- **Delete:** one transaction removes the document row, inserts a `file_deletion` outbox row, and writes the audit entry. The file is unlinked after commit. On failure the outbox row stays `pending` for the sweeper (`FILE_CLEANUP_INTERVAL_MS`). Unsafe or still-referenced names become `blocked` and are never deleted automatically. Quarantine leftovers older than `QUARANTINE_MAX_AGE_MS` are purged.

### 5.4 Rate limiting
- [rate-limit.service.ts](../backend/src/rate-limit/rate-limit.service.ts): fixed windows stored in `rate_limit_bucket` with one atomic UPSERT. Keys are HMACs, so no raw IPs or emails are stored. Defaults:
  - login: 100 per IP and 10 per IP + account, per 15 minutes
  - register: 10 per IP per hour
  - forgot-password: 20 per IP per hour, plus a silent 3 per account per hour
  - register: plus a silent 3 sign-up emails per address per hour
  - reset-password, accept-invitation and verify-email: 20 per IP per 15 minutes
- There's no account-wide lockout, so an attacker on another IP can't lock out a real user. Over the limit returns `429` with `Retry-After`.

### 5.5 Password reset
- `requestPasswordReset` validates configuration (the same result for every email), creates the token, and responds immediately. The account lookup, token storage, quota check, and SMTP delivery run in a background task (`waitForBackgroundTasks()` for tests and shutdown). SMTP errors are logged with user ID and error code only, and the token is cleared.
- Login compares against a dummy hash for unknown emails, so response time doesn't reveal whether an account exists.
- A successful reset increments `sessionVersion`, so every existing session for the account stops working.

### 5.6 Sign-up without enumeration
- Without an invitation, `register` hashes the password, creates the verification token, and responds `202` with the same body for every address. A background task then applies the per-address quota and:
  - **verified account exists:** leaves it untouched, audits `user.register` (failure, `email_in_use`), and emails "you already have an account";
  - **unverified account exists:** replaces its password and token (only the inbox owner can activate it) and emails a new link;
  - **no account:** creates a `pending`, unverified user and emails the link.
- With an invitation, the invitation is validated **before** the email is looked up, so a `409` is only visible to someone holding a valid invitation for that exact address.
- The migration marks accounts that existed before verification as verified.

### 5.7 Backups
- `cli backup` uses better-sqlite3's online backup API (consistent while the app runs) and copies `uploads/intake/`. Output is unencrypted. Encrypting disks and backups, scheduling and testing restores, log shipping, and running ClamAV are deployment tasks outside this codebase.

## 6. Environment variables (backend)

| Variable | Used in | Effect |
|---|---|---|
| `JWT_SECRET` | `auth.module.ts` | **Required**, at least 32 characters, otherwise the app won't start |
| `NODE_ENV` | `users.controller.ts`, `users.service.ts` | `production`: secure cookie, SMTP required, no dev reset or confirmation links |
| `FRONTEND_URL` | `users.service.ts` | Base URL for reset links |
| `PORT` | `main.ts` | Default `3000` |
| `DATABASE_URL`, `DATABASE_SSL`, `DATABASE_SSL_REJECT_UNAUTHORIZED` | `database/data-source.ts` | PostgreSQL connection; when `DATABASE_URL` is unset, SQLite is used |
| `DATABASE_PATH`, `DB_MIGRATIONS_RUN` | `database/data-source.ts` | SQLite file; set `DB_MIGRATIONS_RUN=false` to run migrations manually |
| `UPLOAD_ROOT`, `FILE_CLEANUP_INTERVAL_MS`, `QUARANTINE_MAX_AGE_MS` | `documents/file-storage.service.ts` | Upload root and cleanup timing |
| `MALWARE_SCANNER`, `CLAMAV_HOST`, `CLAMAV_PORT`, `CLAMAV_TIMEOUT_MS` | `documents/malware-scanner.service.ts` | Upload scanning |
| `TRUST_PROXY` | `app.setup.ts` | Real client IPs behind a reverse proxy |
| `RATE_LIMIT_*` | `rate-limit/rate-limit.service.ts` | Rate-limit overrides (`count/seconds`) |
| `INVITATION_TTL_HOURS` | `organizations/organizations.service.ts` | Invitation lifetime |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | `users/mailer.service.ts` | Sign-up and reset email delivery (required in production) |

`.env` is loaded by `import 'dotenv/config'` at the top of `main.ts`.
